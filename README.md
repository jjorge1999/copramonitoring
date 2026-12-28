# Copra monitoring

A simple app for a family copra business: what was bought, what is in the bodega, what was delivered and at what price, and where every peso went. Made for older owners and an older manager: big buttons, one question per screen, a plain read-back before saving, and labels in Filipino, Bisaya and English.

This is **phase 1 (copra and money)** from the plan doc *Copra monitoring app: research and plan*.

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

Not in phase 1 (per the plan): interest on advances, the site tablet for loaders' time, weekly pay sheet, lots and drying batches, stock counts, receipt photos (R2), push or text alerts.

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

Then open http://localhost:4200/setup, enter the admin key, add a person, make a setup code, and type it at http://localhost:4200/welcome.

## Tests

```bash
npm test            # core rules, API (real migration on Node's SQLite), and app screens
npm run typecheck
```

## Deploy (not done yet; waits for Jomz's yes)

1. `npx wrangler d1 create copra` and paste the `database_id` into `apps/api/wrangler.toml`.
2. `npx wrangler secret put ADMIN_KEY` (a long random key only Jomz keeps).
3. `npm run db:migrate:remote -w @copra/api` then `npm run deploy -w @copra/api`.
4. Put the Worker address in `apps/web/src/environments/environment.ts`, build with `npm run build:web`, and deploy `apps/web/dist/web/browser` to Cloudflare Pages.
5. Set `ALLOWED_ORIGIN` in `wrangler.toml` to the Pages address and deploy the Worker again.

## Before real use

- **Moisture table**: `packages/core/src/moisture.ts` has only the rows of PCA AO 02-03 that were found online; between rows it interpolates and the app says so on the read-back. Replace `ANCHORS` with the full official table (one row per 0.1%).
- **Labels**: the Filipino and Bisaya wording in `apps/web/src/app/core/dict.ts` is a first draft; have someone who speaks the family's language correct it.
- **Advance agreement wording**: have a lawyer review it, as the plan doc says.
