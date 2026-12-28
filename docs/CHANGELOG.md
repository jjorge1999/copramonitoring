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

- **Amounts never wrap; layout for iPad and computer** (branch `fit-and-wide`). Why: Jomz saw ₱130,000 wrap with its last zero on a new line, and asked for desktop support with phone and iPad first. Dashboard cards: two a row on a phone (`repeat(2, minmax(0,1fr))`), `auto-fit minmax(11rem)` from 760px; a card whose amount would drop under 22px takes a wider slot (`.fit-wide`: full row on a phone, two columns wider). Reading screens (`.page.wide`: home, This week, farmers, workers, loaders, lists, pay, tablet) widen to 720px from 760px and 960px from 1100px via `body:has(.page.wide)`; forms keep 560px. Top bar aligns with the page column. List amounts (`.row-main strong`) don't wrap.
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
