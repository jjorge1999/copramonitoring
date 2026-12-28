# Copra monitoring

A simple app for a family copra business: what was bought, what is in the bodega, what was delivered and at what price, and where every peso went. Made for older owners and an older manager: big buttons, one question per screen, a plain read-back before saving, and labels in Filipino, Bisaya and English.

This is **phase 1 (copra and money)**, **phase 2 (advances and loaders)** and **phase 3 (drying, counts and margin)** from the plan doc *Copra monitoring app: research and plan*.

## What phase 1 does

- **Home**: four big numbers (owners: cash on hand, copra on hand, advances owed, profit this month; manager: their own cash, copra on hand, bought today, buying price) and four big buttons: **Buy, Deliver, Cash out, Advance**. Alerts sit between them (truckload reached, requests waiting, buyer's slip missing, advance past due, cash count off).
- **Buy**: pick the farmer, tap **Pickup** or **Delivered to the warehouse** (the farmer's usual way is pre-selected), type the kilos and the moisture. The app fills in that farmer's price, the PCA moisture deduction, net kilos, amount, any advance taken off, the cash to pay, and the hauler's pay; shows it all on the read-back; prints a ticket.
- **Prices per farmer**: each farmer has their own pickup price and delivered price. A delivered price falls back to the usual buying price; a pickup price is asked once and then remembered. The price can be changed on the read-back in one tap, and the new price is kept for that farmer. The manager sets farmer prices freely; every change is logged with who and when (**Prices by farmer** and **Farmer price changes** in More), with pickup against delivered cost per kilo.
- **Haulers paid per kilo**: workers who fetch copra on pickups are paid per weighed kilo (default ₱0.20/kg). Their pay builds up from the pickups they hauled, is part of the copra's cost, and is paid from the Workers screen with any advance taken off. Loaders are paid per day. Every worker accepts their rate with a finger signature before it counts.
- **Deliver**: load a truck (kilos leave the bodega), then enter the buyer's slip (their weight, moisture, price and money received). The app shows the weight difference, the part drying does not explain, what the buyer's own numbers say is due, and the margin. Deliveries can be scheduled ahead.
- **Cash out**: what for and how much; handing cash to someone else in the business is a cash out too, so everyone's cash on hand is known. Day-end cash count shows any difference to the owners.
- **Advance (bale)**: the manager asks, an owner approves, then the borrower and the owner both sign on the screen. The server keeps a SHA-256 fingerprint of what was signed. Repaid from copra sales, from pay, or in cash. No interest in phase 1.
- **Usual buying price**: owners set it; the manager's change to it goes to the owners first. Every purchase stores the price it used.
- **Numbers you can trust**: every total is worked out from entries; nothing is deleted (mistakes are marked with a reason and the change is logged); daily checks show on the home screen (kilos bought − delivered = on hand, money in − out = cash everyone holds, every purchase paid and recorded, every sale recorded, every signed advance paid out, no overpaid advances or haulers, cash counts, prices used, late syncs).
- **Works without signal**: entries are saved on the phone and sent when signal returns. Ticket numbers carry the phone's code (D2-000154) so they never clash.
- **Sign-in**: Jomz sets each phone up once with a one-time code; after that a 4-digit PIN or the phone's fingerprint/face opens the app. 5 wrong PINs lock it for 5 minutes. Lost phone: Jomz removes it on the setup screen.

## What phase 2 adds

- **Interest on advances (optional)**: on the signing screen the owner picks no interest, a rate per month, or a rate per year. Before anyone signs, the app shows the interest in pesos, the simple yearly rate and the total to pay back; rates above 24% a year get a caution. It is simple interest on the amount from the signing day to the due date, and it stops at the due date. The total is written into the signed terms (the server refuses terms that do not show it) and into the fingerprint. Repayments go to interest first; the agreement page shows a statement (amount lent, interest, paid toward each, still owed), and interest received counts in profit.
- **Site tablet** (`/tablet`): one shared tablet at the warehouse, set up by Jomz as **Add the site tablet** on `/setup`. It shows only the loader screens and gets only loader data from the server (no money, purchases or signatures). Loaders tap their name and type their own 4-digit PIN, then **Time in**, **Lunch**, **Short break**, **Back to work**, **Loading done** or **Time out**. Lunch and breaks are plain entries: no timer, no limits. Time in needs an accepted daily rate first; a new rate is offered and signed on the tablet. **My record** shows, read-only and in big text, days worked this pay week, pay earned so far, advance still owed and the daily rate, then closes by itself. Five wrong PINs lock that person for 5 minutes.
- **Manager on the tablet**: owners and the manager set a separate tablet PIN on their phone (Settings). On the tablet, **Manager** → their PIN → **Add a loader** (name, usual rate or a different one, which goes to the owners first) → the loader picks their own PIN, with the manager there, and accepts the rate; or **Reset a loader's PIN**. PINs leave a device only as PBKDF2 hashes.
- **Loading work**: every planned or loaded truck becomes a loading job on the tablet by itself; the manager can add other loading work. Loaders mark what they finished.
- **Loaders today** (More → Loaders today): who is in, lunch, breaks and time out; **Add a missed tap** with the reason, and **Mark a tap as a mistake**. Days without a time out show as an alert. Days already paid cannot be changed.
- **Weekly pay sheet** (More → Weekly pay sheet): loaders are paid days × the daily rate they had accepted before each time in; haulers ₱0.20 per kilo (or their accepted rate) on the pickups they hauled that week. Advances repaid from pay (with interest) are taken off. One tap and a read-back pays a person and records the cash out, the payslip and the advance repayment. A week can be paid in parts, and nothing is paid twice. The owners pick the first day of the pay week in Settings (Monday by default).

## What phase 3 adds

- **Bodega** (More → Bodega): copra on hand with its average moisture. **Start drying** asks only the kilos (the moisture going in is filled in from the bodega average); **Done drying** asks the kilos out and the moisture now (6% filled in). The weight that dried off leaves the stock and the cost stays, so each kilo left costs a little more. The app shows what drying explains (the dry part does not change weight) and the kilos it does not explain.
- **Count the copra**: one number. The app keeps what the records said at that moment and shows the difference; owners get an alert and can **Use this count**, which sets the stock to what was counted from that moment.
- **Margin per delivery** (tap a delivery in the list): our kilos against the buyer's, what moisture explains, money received, copra cost, trucking, and the loaders who loaded that truck. Each loader's day pay is shared across the trucks they marked done on the tablet that day. The health indicators use this margin too.
- **Farmers and statements** (More → Farmers): each farmer's kilos, amounts, cash paid, advances taken off and still owed (with interest), for this month, last month or all time, printable.

Not yet (per the plan): lots per bodega (waiting on how many bodegas there are), receipt photos (R2), loader photos on the tablet, push or text alerts.

## What phase 4 adds

- **This week** (owners, More → This week): the pay week on one page beside the week before: copra bought and its cost per kilo, trucks loaded and paid, what the settled trucks made, weight lost to drying and counts, loader days and pay, hauling, advances and interest, cash and stock at the end. Printable.
- **Cash each person holds**: what the entries say each person has, when they last counted it and by how much it was off. Owners are told when the manager holds cash and has not counted it for more than 2 days (Settings; 0 turns it off).
- **Large costs**: owners are told of any cost of ₱5,000 or more (Settings; 0 turns it off) made by someone else in the last 7 days.
- **Monthly report for PCA** (owners, More): purchases, kilos, average moisture and price, sales per buyer, stock at the start and end of the month. The registration number is written on the printout by hand. Check the figures against the form PCA actually gives you.

## What phase 5 adds

- **Send to the family chat** (This week): the week as plain text through the phone's own share screen, or copied where there is none. No paid service.
- **Print on the Bluetooth printer** (purchase ticket): for 58 mm ESC/POS thermal printers, Chrome on Android only, shown only where the phone can do it. Not yet tried on a real printer.
- Text alerts sent by the app, a Bluetooth scale, more than one bodega and receipt photos are not built: see [docs/later.md](docs/later.md) for what each needs.

## Look and feel, and managing people

- **Design system** (`apps/web/src/styles.scss`): a calm warm-white background, white cards, one green for the main action, a spacing scale, a large type scale on a 20px base, and every tap target at least 48px. Text colours pass WCAG AA. Screens that open another screen read as list rows with an arrow; **More** is grouped (Copra, Workers and pay, Records and reports, Checks and settings).
- **Edit a person** (`/setup`, admin key): change the name, or move someone between owner and manager. The site tablet keeps its role. The app never lets the last owner be moved or removed.
- **Remove a person** (`/setup`): a read-back first shows their role, working phones and how many past entries name them. Someone with entries is kept for the books (their name stays on past records, so totals and the audit log stay right) but taken off every list; they cannot sign in, their phones stop working and their unused setup codes stop working. Someone with no entries at all is deleted for good, with their phones and setup codes. **Bring back** under *Removed people* undoes a removal (they need a new setup code). Loaders and haulers are workers, not users; their rates still change only through the worker's own acceptance.

## Staying signed in

- **Phones (owners and manager)**: after the PIN or fingerprint, the app stays open across app opens until it has not been used for 12 hours, and asks again at least every 7 days. Each phone can pick in Settings: after 12 hours (the default), after 3 minutes away, or every time the app opens. **Lock the app** in More, or Jomz removing the phone on `/setup`, asks for the PIN again at once.
- **Setup screen**: the admin key is typed once and traded for a 30-day session on that device. Only a session token is kept (the server stores just its SHA-256), never the key. **Sign out** ends it; changing `ADMIN_KEY` signs every device out.
- **Site tablet**: unchanged. Each loader still types their own PIN.

## Updates reach every phone

The app works offline through Angular's service worker, which on its own keeps showing the old version until every tab is closed (on an iPhone home-screen app that can be days). `core/updates.service.ts` checks for a new version when the app opens and whenever it comes back to the front, and switches to it at once if the app has just opened, or else at the next safe moment: the home or More screen, the site tablet's start screen, or the next time the app comes to the front. It never switches while a phone is being set up or while someone is typing their PIN; it waits until the PIN has opened the app. Unsent entries are kept on the phone and survive the switch. `public/_headers` tells Cloudflare Pages not to cache `index.html`, `ngsw.json` and the worker scripts.

## Handing over an advance from the manager's phone

When an owner approves the manager's advance request, they choose the interest there (none, per month or per year). The manager's home screen then shows *Get Pedro's signature and give ₱2,000*. That screen shows the written terms, which name the owner who approved and the manager handing it over, with the owner's interest. It has one signature box, for the borrower. The owner's approval is the owner's side, the cash comes out of the manager's hands, and the agreement is sealed with the same fingerprint as one signed on an owner's phone. An owner can still sign with the borrower on their own phone as before, and can change the interest there.

## Signing the site tablet out

On the tablet, tap *Manager*, pick an owner or the manager and type their tablet PIN, then *Sign out of this tablet*. Loaders never see it. It sends any waiting taps first (and stays signed in if they can't be sent yet), then goes back to the setup-code screen. To use the tablet again, make a new setup code on the Setup page.

## Removing a farmer or a worker

An owner removes a farmer from the farmer's page (Remove, then one Yes). The owners or the manager remove a worker from the Workers page. A removed person drops off the lists, the buying and advance pickers, the hauler choices and the site tablet, and is listed under *Removed* with who removed them and when, with *Bring back*. Nothing is erased: their tickets, advances, time logs and pay stay in the books, and still count in statements, This week, the PCA report and every total. Each remove and bring-back is kept in the command log and the audit log (who, when, whom). The app says plainly why someone can't be removed yet: an advance not finished (asked, approved, or still owed), pay still owed, or a loader still on the site. An entry made on a phone before the remove (offline) is still accepted, and a removed loader who is still on the site can tap Time out.

## Big numbers

Dashboard cards always show the whole amount, to the centavo. A long amount shrinks to fit its card; when it would get too small to read on half a row (millions on a phone), that card takes the whole row. On This week, a phone puts each row's name above its two amounts, and the amounts shrink to fit. Nothing is cut off or scrolled sideways.

Weights you read (dashboard, This week, copra on hand, trucks) show in kilos under a tonne and in tonnes from 1,000 kg up (12.53 t; 1 t = 1,000 kg). Everything you type, and tickets, statements, receipts and the PCA report, stay in kilos.

## App icon

A half coconut, the copra, on the app's green. `docs/make-icons.py` draws it and writes every size: the icons in `apps/web/public/icons` (with maskable versions for Android), `apple-touch-icon.png` for an iPhone's home screen, and `favicon.ico`.

## Small behaviours that protect the books

- A second tap on Yes within a few seconds is the same entry, not a second one.
- An entry made while the phone is sending others goes out right after, not 30 seconds later.
- The phone's Back button (Android) on a screen with steps goes back one step, like the ‹ at the top, instead of leaving and losing what was typed.
- Declining a request asks once more, since it can't be undone.
- An entry the server refused shows which one it was (ticket, person, kilos, amount) and what to do.
- Leaving a setting box without changing it saves nothing.
- On an iPhone, the number keypad has no Enter key, so the question scrolls to the top when it opens and its Next button sits above the keypad.

## Layout

```
packages/core   Shared rules in TypeScript: moisture table, purchase sums, stock (moving average cost),
                money ledger, advances, worker pay, dashboard numbers, daily checks, and the command
                reducer that both the phone and the server run.
apps/api        Cloudflare Worker + D1. Device sign-in, /api/state, /api/commands, Jomz's admin routes.
                migrations/ holds the D1 schema.
apps/web        Angular (standalone components, signals) PWA.
```

Money is stored in centavos, weights in grams, moisture in tenths of a percent, so sums never drift.

## Run it locally

Needs Node 22.13 or newer.

```bash
npm install
# API on http://localhost:8787 with a local D1 database
echo 'ADMIN_KEY=a-long-local-admin-key' > apps/api/.dev.vars
npm run db:migrate:local -w @copra/api
npm run dev:api
# App on http://localhost:4200 (in another terminal)
npm run dev:web
```

Then open http://localhost:4200/setup, enter the admin key, add a person, make a setup code, and type it at http://localhost:4200/welcome. For the site tablet, use **Add the site tablet**, make its setup code and type it on the tablet; it opens on `/tablet`.

## Tests

```bash
npm test            # core rules, API (real migrations on Node's SQLite), and app screens
npm run typecheck
```

## Deploy

The app runs on the Cloudflare Pages project `copramonitoring`: **https://copramonitoring.pages.dev**. Pages serves the built Angular app, and the Pages Function in `apps/pages/functions/api/[[path]].ts` sends every `/api/*` request to the API in `apps/api`. Both use the D1 database `copramonitoring`, whose id is in `apps/pages/wrangler.toml` and `apps/api/wrangler.toml`. (`apps/api/wrangler.toml` is still used for `npm run dev:api` and the migration commands.)

To deploy by hand, from the repo root after `npx wrangler login`:

| Command (repo root) | What it does |
| --- | --- |
| `npm run deploy` | Typecheck and test, apply D1 migrations, build the app, upload to Pages |
| `npm run deploy:quick` | Same without typecheck and tests |
| `npm run db:migrate` | Apply D1 migrations only |
| `npm run deployments` | List Pages deployments |
| `npm run logs` | Stream live logs from the production deployment |

In `apps/pages` (or with `-w @copra/pages`): `build`, `upload` (upload an already built app), `deploy` (build + upload), `secret:admin-key` (set `ADMIN_KEY`), `secrets` (list secrets).

`.github/workflows/deploy.yml` does the same on every push to main, after typecheck and tests, and sets the `ADMIN_KEY` Pages secret from the GitHub secret of the same name if there is one. It deploys nothing until the repository has these GitHub Actions secrets:

| Secret | What it is |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | A Cloudflare API token with **Account → Cloudflare Pages: Edit** and **Account → D1: Edit** |
| `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account id (Workers & Pages overview, right side) |
| `ADMIN_KEY` | A long random key for Jomz's `/setup` screen (optional but needed to add people) |

To set the admin key by hand: `cd apps/pages && npx wrangler pages secret put ADMIN_KEY --project-name copramonitoring`. Then open `https://copramonitoring.pages.dev/setup` to add your parents and the manager and make their setup codes.

## Before real use

- **Moisture table**: `packages/core/src/moisture.ts` has only the rows of PCA AO 02-03 that were found online; between rows it interpolates and the app says so on the read-back. Replace `ANCHORS` with the full official table (one row per 0.1%).
- **Labels**: the Filipino and Bisaya wording in `apps/web/src/app/core/dict.ts` is a first draft; have someone who speaks the family's language correct it.
- **Advance agreement wording**: have a lawyer review it, as the plan doc says.
