# What is left for later, and why

These parts of the plan need something only the owners or Jomz can decide:
a paid service, a device to test with, or a change to how the business runs.
Nothing here is built yet. Each section says what it needs and where it
would plug in.

## Text or chat alerts sent by the app itself

**Built instead (free):** the owners' weekly page has **Send to the family
chat**, which opens the phone's own share screen (Messenger, Viber, SMS) with
the week as plain text. Alerts still show on the home screen of each phone.

**Needs a yes and money before building:** the app sending texts on its own.

- SMS through a Philippine gateway (for example Semaphore) costs about ₱0.50
  to ₱1 a text and needs an account, a sender name approved by the telcos, and
  an API key stored as a Cloudflare secret.
- Messenger or Viber bots need a business page, an app review by Meta or
  Rakuten, and the person to message the page first.

**Where it plugs in:** a scheduled Worker (Cloudflare Cron Trigger) that reads
the state, runs `alerts()` from `@copra/core` for each owner, and sends only
new alerts. Add a `notify_log` table so the same alert is not sent twice.

## Bluetooth scale

**Needs a device:** scales that send weight over Bluetooth each use their own
format, so this needs the exact scale model in hand. The owners check the
scale themselves now, so this is low priority.

**Where it plugs in:** `apps/web/src/app/core/bt-printer.ts` shows how the app
talks to a Bluetooth device; a scale reader would fill the weight box on the
Buy screen, with the number still shown for the manager to confirm.

## Bluetooth receipt printer

**Built:** **Print on the Bluetooth printer** on a purchase ticket, for the
common 58 mm ESC/POS thermal printers, through Chrome on Android. It shows
only on phones that can do it. **Not yet tried on a real printer**: test it
with the printer you buy before relying on it. The normal Print button keeps
working.

## More than one bodega or buying site

**Default now: one bodega.** Every kilo is in one stock.

**Needs his answer first:** how many bodegas or buying sites there are, and
whether the manager moves copra between them.

**Where it plugs in, when needed:** add a `site` table and a `siteId` on
purchases, deliveries, drying batches and stock counts (nullable, so old rows
mean the main bodega), a `transfer` command that moves kilos and their cost
from one site to another, and run `stockSummary` per site. The totals on the
owners' dashboard stay the sum of all sites. This is a migration plus a
filter in each stock screen; about a phase on its own.

## Receipt photos (R2)

**Needs a Cloudflare resource:** an R2 bucket for photos of buyer slips and
receipts. R2 has a free tier, but making the bucket is a change to the
Cloudflare account, so it waits for Jomz.
