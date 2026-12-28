# Changelog (technical)

Every change to the app, newest first: the pull request, why it was made, what
changed in the code and the database, and how it was tested. The plain-words
version for the people who use the app is [WHATS-NEW.md](WHATS-NEW.md).
Update both with every pull request, including fixes from the morning check.

## How things work (for whoever picks this up next)

- **Code:** `packages/core` (TypeScript rules: every entry is a command that a reducer turns into row changes), `apps/api` (Cloudflare Worker + D1, runs the same rules on the server), `apps/web` (Angular PWA, offline-first: entries go into an outbox and sync), `apps/pages` (Cloudflare Pages Function that serves the API at `/api/*`).
- **Live:** https://copramonitoring.pages.dev. Every merge to `main` runs `.github/workflows/deploy.yml`: tests, build, D1 migrations, deploy.
- **Test copy:** https://copramonitoring-test.pages.dev, its own Pages project and its own empty D1 (`copramonitoring-test`), deployed by `.github/workflows/test-site.yml` on a push to the `test-site` branch. See `/mnt/project-files/.notes/test-copy.md` for signing in there.
- **Checks:** `npm run check` (core, API and web tests) and `npm run build:web`. CI runs them on every PR.
- **Rules kept throughout:** easy mode for older owners and manager (big text, one question per screen, read-back before saving, three languages: English, Filipino, Bisaya); nothing is ever erased (voids and removals keep the record); money in centavos, weights in grams; Manila time for dates.

## Unreleased

- **Fix: a set-up phone was sent to "Pick a 4-number PIN" on opening.** Found on the test copy. The router's first navigation ran its guards before `SessionService.init()` had read the saved device and PIN, so the guard saw no device and redirected to `/welcome`, which then showed the PIN-picking step. Likely the real cause of "I have to put my PIN twice". Guards now `await session.whenReady`; `/welcome` sends a set-up phone into the app. Test: `app.routes.spec.ts`.

- **Amounts never wrap.** Why: Jomz saw ₱130,000 wrap with its last zero on a new line. Card numbers and list amounts (`.row-main strong`) are `white-space: nowrap` and shrink to fit (see Even dashboard).
- **A real layout for iPad sideways and computers.** Why: Jomz said the web app "felt like a centered phone screen", and iPad landscape didn't look right. From 1000px: `ui/rail.ts` side menu (Home; Buy, Deliver, Cash out, Advance, Requests; This week, Farmers, Loaders today, Weekly pay, More), shown by `App` only inside the app (not on intro, welcome, lock, setup, tablet or signing) and hidden when printing; the page sits beside it, wide pages up to 1240px, form screens 720px so one question still reads as one. From 760px (iPad upright) wide pages fill the width (960px). Home on iPad/computer adds This week (owners: bought, loaded, loader days, paid, received, margin; manager: the first three) and the latest 5 buying tickets, so no empty half-screen. Lists go two columns from 1100px. Four home actions sit in one row from 760px. No gaps: an odd last card in any two-a-row grid fills the row; intro features are 1, 2 or 3 columns (6 items). Checked at 820×992, 1024×768 and 1440×900 on the test copy.
- **Security review** (Jomz asked about SQL injection and guessing). Found safe: every value in every D1 query is a bound parameter; table and column names in built SQL come only from code (`COLUMNS`), never from a request (new test checks this); device and setup-screen tokens are 32 random bytes, stored only as SHA-256; tablet PINs are PBKDF2 with a salt, phone PIN lockout and tablet per-person lockout; setup codes 8 digits, one use, 24 hours, 10 tries/hour per network; tokens travel in headers, not cookies (no CSRF), CORS only for listed origins; every command is checked for role in `applyCommand` (owner-only actions refuse a manager or the tablet; the tablet may send only its own commands); Angular escapes names and notes, no `innerHTML`; `npm audit` 0 issues; no secrets in the repo or bundle. Fixed: (1) admin key and setup-screen session guessing had no limit; now 20 wrong tries an hour per network (counted in `enroll_attempt` as `admin:<ip>`), then 429 even with the right key; test added. (2) Added security headers in `_headers`: a Content-Security-Policy (scripts only from the app, connections only to the site, `frame-ancestors 'self'`), HSTS, `nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin`, `Permissions-Policy` (camera, mic, location, payment off); API answers carry `nosniff`. Critical-CSS inlining is off so `index.html` has no inline script. (3) Setup-code tries older than a day are deleted. Open, low risk: the site tablet's token can send `add_worker` and `set_pin` as a staff member who has a tablet PIN without the server seeing that PIN (the tablet checks it); needs the tablet's own sign-in.
- **Android app (APK).** `android/twa-manifest.json` and `.github/workflows/android.yml`: a Trusted Web Activity built with Bubblewrap (free) on JDK 17 and the runner's Android SDK. Signed with the `ANDROID_KEYSTORE_B64` / `ANDROID_KEYSTORE_PASSWORD` secrets (never in the repo); without them it builds with a throwaway key to prove the build and publishes nothing. With them it publishes `copra.apk` and `assetlinks.json` to the `android-latest` release and re-runs Deploy, which copies them to `/copra.apk` and `/.well-known/assetlinks.json`. The app shows "Download the Android app file" only when `/copra.apk` really serves an APK (`InstallService.checkApk`). Build verified on the test-site branch (1.2 MB APK). Steps for the key: `android/README.md`.
- **Even dashboard.** Why: Jomz found the cards uneven (some huge, empty space). Replaced the wide-card idea with an even grid: 2 cards a row on a phone, 4 from 760px; `ui/fit.ts` gives every number in a `data-fit-group` the same size (the size the longest needs); if that would be under 20px, the group gets `fit-stack` (one card a row on a phone, two on wider screens). Labels top, numbers bottom-aligned.
- **Feels like an installed app.** `core/app-feel.ts`: a quick second tap on empty space doesn't zoom (iOS ignores `touch-action` there), never on buttons/links/fields so fast PIN taps count; dblclick selects nothing. CSS: `overscroll-behavior: none`, `touch-action: pan-x pan-y` on html/body, no selection or long-press menu on buttons, cards and bars. Pinch zoom off on Jomz's word: viewport `maximum-scale=1, user-scalable=no`, plus `gesturestart`/`gesturechange` and two-finger `touchmove` blocked for iOS; one-finger scroll untouched.
- **What's new.** `docs/WHATS-NEW.md` is copied into the app at build (`prebuild`) and shown in More > What's new and once on the home screen after it changes (`core/whats-new.ts`, localStorage `copra-news-seen`).
- **Install the app, and an introduction page.** `InstallService` catches `beforeinstallprompt` (Android/Chrome) for an Install button; iPhone/iPad get Share → Add to Home Screen steps and the note that the home-screen app needs a new setup code once (iOS keeps its storage apart from Safari). Hidden in `display-mode: standalone`. New public route `/intro` (what the app is, features, how to start, install); the signed-in guard sends a device with no setup to `/intro` instead of `/welcome`.

## #14 Show big weights in tonnes; add an app icon (Dec 28)
Why: Jomz asked for tons for big weights and a real app icon. `formatWeight` (core) shows kg under 1,000 kg, tonnes to 2 decimals from there; used on the dashboard, This week, copra on hand and truck lines (tickets, statements, receipts, PCA stay in kg). Icon drawn by `docs/make-icons.py` (Pillow): `icons/icon-*` (any), `icons/maskable-192/512`, `apple-touch-icon` 180, `favicon.ico`; iOS meta tags. Tests: core 75, API 25, web 68.

## #13 Behaviour fixes from a review of every screen (Dec 28)
Why: Jomz asked to find and fix behaviour issues. `BooksService.submit` treats the same entry within 3 s as one (double tap); `sync()` runs again for entries made mid-sync; `ui/back.ts` canDeactivate guard makes the phone's Back step back inside multi-step screens (router `canceledNavigationResolution: 'computed'`); decline asks once more; refused entries show ticket, person, kilos, amount; settings don't resave unchanged values; iPhone keypad scrolls the question up; `fix_time` for a removed loader judged by the fixed time; theme colour matches the light top bar. Tests: core 74, API 25, web 68.

## #12 One PIN after locking, remove farmers and workers, big amounts fit, tablet sign-out (Dec 28)
Why: the PIN had to be typed twice after locking; Jomz asked to delete farmers and workers but keep logs; amounts in the millions didn't fit; no way to switch accounts on the tablet. `/lock` never reloads for an update. Migration `0006_remove_people.sql` adds `removed_at/removed_by` to `farmer` and `worker`; commands `remove_farmer`/`restore_farmer` (owners) and `remove_worker`/`restore_worker` (owners and manager) only hide people from lists, pickers and the tablet; blocked while an advance is open, pay is owed, or a loader is on site; logged in `audit_log` and `command_log`. `ui/fit.ts` shrinks amounts to fit and widens the card. Tablet: Manager → PIN → Sign out of this tablet. Tests: core 73, API 25, web 61.

## #11 Manager takes the farmer's signature on an approved advance (Dec 28)
Why: the farmer couldn't sign a manager-requested advance. The owner sets the interest at Approve; `advance_sign` lets the manager sign with the borrower only, on the owner's stored terms.

## #10 No double-tap zoom, Sign out of this phone, coloured dashboard numbers (Dec 28)
`touch-action: manipulation`, 16px inputs; `POST /api/sign-out`; tones good/bad/warn with ▲ ▼ ! marks.

## #9 New deploys reach phones on their next open; plain phone names on Setup (Dec 28)
`UpdatesService` (SwUpdate) checks on open and when the app returns, reloads only at safe moments; `_headers` no-cache for `index.html`, `ngsw.json`, workers.

## #8 Stay signed in on phones and the setup screen (Dec 28)
Unlock lasts 12 h idle / 7 days max (stricter option in Settings); `/setup` admin session 30 days (migration `0005_admin_session.sql`).

## #7 Modern minimal look; edit or remove people on Setup (Dec 28)
New design tokens in `styles.scss` (WCAG AA); Setup edit, remove (soft when records exist), bring back.

## #6 Phase 5: share the week, Bluetooth ticket printing (Dec 28)
## #5 Phase 4: weekly summary, cash per person, large costs, PCA report (Dec 28)
## #4 Phase 3: drying, copra counts, margin per delivery, farmer statements (Dec 28)
## #3 Phase 2: interest on advances, site tablet for loaders, weekly pay sheet (Dec 28)
## #2 Deploy app and API with wrangler from GitHub Actions (Dec 28)
## #1 Phase 1: copra and money monitoring app (Dec 28)
Money ledger, purchases with moisture deduction, stock, deliveries with settlement, price log, alerts, owners' dashboard; offline outbox; setup codes, PIN and fingerprint.
