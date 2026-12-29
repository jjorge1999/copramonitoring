#!/usr/bin/env bash
# Fresh setup codes for the TEST copy (https://copramonitoring-test.pages.dev),
# for a session that has push access to this repo but no kept private key,
# such as the daily scheduled check. Nothing secret is stored anywhere:
#   1. make a throwaway RSA key pair in a private temp folder;
#   2. commit only the public half to the test-site branch as
#      .github/test-site/run-pub.pem and push (this redeploys the test copy
#      with its current code and makes new codes; it never touches live);
#   3. wait for the "Test site" run of that exact commit;
#   4. read SEALED_CODES_RUN from its log and decrypt it with the private half;
#   5. delete the private half.
# Prints the 9 one-time codes (owner/manager/site x3, valid 24 hours) to
# stdout and nowhere else. Never paste them into GitHub, a commit or a log.
#
# Usage, from inside any clone of the repo (main is fine):
#   git fetch -q origin +refs/heads/test-site:refs/remotes/origin/test-site && git show origin/test-site:.github/test-site/get-codes.sh > /tmp/get-codes.sh && bash /tmp/get-codes.sh
set -euo pipefail
REPO=jjorge1999/copramonitoring
src=$(git rev-parse --show-toplevel)   # the clone you run it from
umask 077
tmp=$(mktemp -d)
cleanup() { rm -rf "$tmp"; git -C "$src" worktree remove --force "$tmp-wt" >/dev/null 2>&1 || true; }
trap cleanup EXIT

openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$tmp/key.pem" 2>/dev/null
openssl pkey -in "$tmp/key.pem" -pubout -out "$tmp/pub.pem"

sha=""
for try in 1 2 3; do
  git -C "$src" fetch -q origin +refs/heads/test-site:refs/remotes/origin/test-site
  git -C "$src" worktree remove --force "$tmp-wt" >/dev/null 2>&1 || true
  git -C "$src" worktree add -q --detach "$tmp-wt" origin/test-site
  cp "$tmp/pub.pem" "$tmp-wt/.github/test-site/run-pub.pem"
  git -C "$tmp-wt" add .github/test-site/run-pub.pem
  git -C "$tmp-wt" -c user.name="${GIT_AUTHOR_NAME:-Claude}" -c user.email="${GIT_AUTHOR_EMAIL:-noreply@anthropic.com}" \
    commit -q -m "Test site: new setup codes for a check run (public key only)"
  if git -C "$tmp-wt" push -q origin HEAD:refs/heads/test-site 2>"$tmp/push.err"; then
    sha=$(git -C "$tmp-wt" rev-parse HEAD); break
  fi
  sleep 5
done
[ -n "$sha" ] || { echo "Could not push to test-site:" >&2; cat "$tmp/push.err" >&2; exit 1; }
echo "Pushed $sha to test-site; waiting for the Test site run..." >&2

run=""; status=""; conclusion=""
for i in $(seq 1 90); do   # up to ~15 minutes
  read -r run status conclusion < <(gh api "repos/$REPO/actions/runs?head_sha=$sha&event=push&per_page=20" \
    --jq '[.workflow_runs[] | select(.name=="Test site")][0] | "\(.id) \(.status) \(.conclusion)"' 2>/dev/null || echo "null x x")
  [ "$status" = "completed" ] && break
  sleep 10
done
[ "$status" = "completed" ] || { echo "The Test site run for $sha did not finish in time (run $run)." >&2; exit 1; }
[ "$conclusion" = "success" ] || { echo "The Test site run $run ended: $conclusion. See https://github.com/$REPO/actions/runs/$run" >&2; exit 1; }

job=$(gh api "repos/$REPO/actions/runs/$run/jobs" --jq '.jobs[0].id')
sealed=$(gh api "repos/$REPO/actions/jobs/$job/logs" | grep -o 'SEALED_CODES_RUN=[A-Za-z0-9+/=]*' | tail -1 | cut -d= -f2-)
[ -n "$sealed" ] || { echo "No SEALED_CODES_RUN line in run $run." >&2; exit 1; }
printf '%s' "$sealed" | base64 -d \
  | openssl pkeyutl -decrypt -inkey "$tmp/key.pem" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256
echo
echo "Codes from Test site run $run (commit $sha). Private key deleted." >&2
