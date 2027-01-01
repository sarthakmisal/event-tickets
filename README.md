# Event Tickets

Multi-organiser event ticketing: the **platform owner** appoints **organisers**, organisers run **events**, customers **book and pay**, and **gate staff** scan a per-person QR for **entry and exit**. Ticket confirmations go out on WhatsApp.

Design, diagrams and decisions: [`docs/DESIGN.md`](docs/DESIGN.md).

## Layout

| Path              | What                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared` | Business rules used by both API and UI: commission split, gate state machine, capacity, validation schemas, DTO types      |
| `apps/api`        | Express + Kysely + PostgreSQL. Tests run against a real database                                                           |
| `apps/web`        | Public site at `/` (catalogue, show pages, seat map, checkout, tickets) and the panel at `/admin` (owner, organiser, gate) |

## Run it

Needs Node 20+ and PostgreSQL 14+.

```bash
npm install
cp .env.example .env            # set DATABASE_URL and APP_SECRET (32+ random chars)
npm run db:migrate
npm run db:seed                 # prints the sign-in details once
npm run dev:api                 # http://localhost:3000
npm run dev:web                 # http://localhost:5173 (proxies /api to :3000)
```

Sign in with the phone numbers the seed prints (owner `7498605559`, organiser `9000000001`, gate staff `9000000002`). Customers book at `/e`.

`PAYMENT_PROVIDER=mock` (default outside production) shows a test checkout, so everything works without a Razorpay account. `WHATSAPP_PROVIDER=console` prints messages to the API log.

## Demo without a database

```bash
npm run build:demo        # -> apps/web/dist-demo/index.html, one self-contained file
```

Open it in any browser. It runs the same UI on an in-memory API that reuses the real business rules (same validation, commission split, seat limits, gate state machine and error messages). A control dock lets you switch role, jump the clock to expire seat holds, and make WhatsApp fail to see retries. Data resets on refresh.

## Scripts

| Command                                                 |                                                                              |
| ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `npm test`                                              | Shared unit tests + API integration tests (needs PostgreSQL, see below)      |
| `npm run typecheck` / `npm run lint` / `npm run format` |                                                                              |
| `npm start`                                             | Dev: API + web together. With `NODE_ENV=production`: migrate + run built app |
| `npm run build`                                         | API bundle (`apps/api/dist`) + web (`apps/web/dist`)                         |
| `npm run start:prod`                                    | Production mode locally (after `npm run build`)                              |

API tests use `TEST_DATABASE_URL` (default `postgres://evt:evt@localhost:5432/event_tickets_test`). **They drop and recreate the `public` schema of that database**, so never point it at real data.

## Going live (one project, one process)

The API serves the built web panel too, so the whole product is a single Node service on one URL.

1. Host settings: **Build** `npm install --include=dev && npm run build` · **Start** `npm start` · **Health check** `/healthz`.
2. Environment: `NODE_ENV=production`, `DATABASE_URL` (Neon), strong `APP_SECRET` (32+ chars), `PUBLIC_WEB_URL=https://<your-domain>`, `TRUST_PROXY=1`, `PAYMENT_PROVIDER=razorpay` with `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (the app refuses to start in production with the mock provider), optional `SEED_PASSWORD`.
3. `npm start` in production applies pending DB migrations, then starts the server. The first time, run `npm run db:seed` once (or create your owner row) to get a login.
4. In the Razorpay dashboard add a webhook to `https://<your-domain>/api/webhooks/razorpay` with the same secret, for `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.processed` and `refund.failed`. Keep **Payment capture** on _Automatic_ (manual capture works too: the app captures authorized payments itself).
5. Run a single instance (it also runs the background jobs: hold expiry, payment reconciliation, refunds, WhatsApp), or set `ENABLE_JOBS=false` on extra ones. `npm start` restarts the API if it crashes.
6. Never point a local copy at the production database: its jobs would process real payments and messages too.

Try it locally first: `npm run build` then `npm run start:prod` (reads `.env`, serves everything on `http://localhost:3000`).

## Public site, ticket types and seat maps

- `/` is the customer site: a spotlight carousel (events the owner marks **Spotlight**), category shelves, `/explore` with filters, show pages, and the booking flow (confirm show → seats → details → payment → tickets). The panel moved to `/admin`.
- Every event has **ticket types** (Gold ₹1000, Balcony ₹400…). Under **Tickets & seating** on the event page an organiser chooses **Open seating** (a count per type) or **Seat map**: sections made of rows ("row F, 24 seats, Gold, aisle after 12, numbered right to left"). The preview is exactly what customers see; clicking a seat there takes it out of sale.
- Seats are held per seat while the customer pays; two people can never get the same seat. Anything sold is protected: its type cannot be removed or shrunk below what is sold, and its seat must stay in the layout with the same type. A late payment is honoured only if those exact seats are still free, otherwise refunded.
- Posters and wide banners are uploaded from the event form, resized in the browser (WebP) and stored in Postgres (no disk needed on the host), served with year-long caching.
- `npm run db:showcase` adds three sample shows (a seated auditorium, a three-type festival, a comedy night) to an existing database. A fresh `npm run db:seed` includes them.

## Payments: how money is kept straight

- **Tickets only for confirmed money.** After checkout the server asks Razorpay what actually happened before issuing anything; the browser's word alone never issues a ticket, and the customer never sees "paid" before that.
- **Every state is stored**: `CREATED → AUTHORIZED → CAPTURED → REFUNDED`, or `FAILED` with Razorpay's reason (the customer can retry on the same order). A payment never moves back from captured. Every observation (checkout, webhook, reconciliation, refund) is appended to `payment_events`, the audit trail.
- **Nothing is lost if a webhook or the browser goes missing**: open payments are re-checked against Razorpay every minute while the customer is paying, then less often, for three days.
- **Money without a booking goes back by itself**: a payment that lands after the seats were sold, after the customer pressed Back, for a cancelled event, or for a wrong amount is refunded automatically (one refund per payment, guaranteed by an idempotency key) and followed until Razorpay settles it. A refund Razorpay rejects shows as _Refund failed: refund manually_ on the event page.
- **Back** releases the seats at once, after checking with Razorpay that no money arrived.

## Who sees and does what

|                              | Buyer       | Gate staff | Organiser                                        | Owner                                         |
| ---------------------------- | ----------- | ---------- | ------------------------------------------------ | --------------------------------------------- |
| Commission and sales figures | No          | No         | Sees own, cannot change                          | Sees all, sets commission                     |
| Buyer phone numbers          | Own booking | No         | Own events                                       | All                                           |
| Cancel an event              | No          | No         | Alone before any sale; after that asks the owner | Yes (buyers are refunded)                     |
| WhatsApp number              | No          | No         | Links own                                        | Links the platform's, handles restricted ones |

Disabling an organiser signs them out, closes their sales and unlinks their WhatsApp. Tickets already sold still scan (by the owner or platform gate staff). Signing out ends the session on the server.

## Cash sales and printed tickets

On a live event the organiser presses **Sell for cash**, picks tickets or seats, takes the money and makes the tickets. They are ordinary tickets: same stock, same commission, same QR at the gate. Hand them over by **Print** (80 mm or 58 mm ticket printer, or A4) or send them on WhatsApp if the buyer gives a number. A cash sale made by mistake can be cancelled until one of its tickets is scanned or the event is over.

## Payouts

Online money reaches the owner; cash stays with the organiser. For each event:

```
left to settle = organiser's share of online sales
               - commission on cash sales
               - paid to the organiser + received from the organiser
```

This is calculated from bookings and the `payouts` table every time and never stored. The owner records each payment; a wrong entry is marked void, never deleted. Razorpay's own fee is not deducted from the organiser: the owner bears it.

## Protecting events

There is no way to delete an event. After the first sale an organiser cannot rename it; after it is over (and sold tickets) they cannot change it at all. Every change is written to `event_changes`, which only the owner can read.

## Email

Set `SMTP_USER` and `SMTP_PASSWORD` in `.env` (Gmail: turn on 2-Step Verification, then create an **app password**; the normal password does not work). Email is used for **Email my tickets** on the booking page (3 times per booking; the address is not stored) and **Forgot password** (link works once, for 30 minutes). Without these two values both are switched off. Gate staff without an email get a new password from their organiser under **Gate staff**.

## Policy pages

`/terms`, `/privacy` and `/refunds` describe what the app really does, so change them when the behaviour changes (`apps/web/src/features/site/PolicyPages.tsx`). The contact details come from `BUSINESS_NAME`, `BUSINESS_PHONE`, `BUSINESS_EMAIL` and `BUSINESS_ADDRESS`.

## WhatsApp tickets

One message per booking: a single ticket carries its QR image, several are one text whose link shows them all. Nobody is messaged unasked:

- **Paid booking**: sent when the buyer ticked "Send my tickets to this number on WhatsApp".
- **Free booking, or no tick**: the booking page shows **Get tickets on WhatsApp**. It opens WhatsApp with a short code typed; the buyer presses send and the linked number answers in that chat. This proves the number is theirs. Every other incoming message is ignored and never stored. (Only with `WHATSAPP_PROVIDER=qr` and a connected number.)

A message can be resent by hand 3 times, 5 minutes apart. Event reminders are not built yet.

## WhatsApp by QR scan (unofficial)

Set `WHATSAPP_PROVIDER=qr`, run the API on an always-on server (not serverless), then open **WhatsApp** in the panel: the owner links the platform number, each organiser can link their own. An organiser's tickets go from their number when connected, otherwise from the platform number. Messages wait in the queue while no number is connected.

- **Pace**: a pause of `WHATSAPP_MIN_GAP_SECONDS` (10) plus up to 80% extra between messages, and `WHATSAPP_DAILY_LIMIT` (200) a day. A new number sends 20, 40, 80, 120 messages on its first four days. The count is kept in the database per number, so restarts and re-linking do not reset it.
- **Restricted number**: if WhatsApp restricts an organiser's number, its messages are held and both the organiser and the owner see it. They do not move to the platform number unless the owner chooses that.
- **Saved links are encrypted with a key from `APP_SECRET`.** If you change `APP_SECRET`, every number must be linked again.

Reliability: only one server process runs a number at a time (a lease in the database; a second copy waits and takes over when the first stops, e.g. during a redeploy). Dropped connections reconnect with backoff; a stuck connection is replaced by a watchdog; a send WhatsApp never confirms times out and is retried by the outbox; a number that is not on WhatsApp fails at once. If the panel says the number is "running on another server", stop the other copy (often a laptop pointed at the same database).

This uses the Baileys library, which WhatsApp does not endorse: numbers can get temporarily or permanently banned. Use a dedicated SIM, never a personal number. Move to `cloud-api` when volume grows.

## What is intentionally not built yet

- **Automatic payouts.** Payments to organisers are recorded, not sent.
- **Official-grade WhatsApp.** Providers: `console` (log), `qr` (link a number by scanning, below) and `cloud-api` (official Meta, plain text only; template messages are not built).
- **Partial refunds** and refunds requested by customers: full automatic refunds only, for the cases above.

## Money rules

- **Platform charges:** set per event by the organiser (₹ per ticket or %). The buyer pays them on top of the ticket and sees them on a separate line. The organiser keeps them; commission is taken from the ticket price only. A change applies to new bookings.
- **Payout requests:** an organiser can ask once the event is over: same day, next day, or the day after (free). The owner sets both charges under Payouts. If the money goes out later than asked, the lower charge applies by itself.

## Accounts

- **Gate staff** cannot reset a password alone. Their organiser (or the owner) taps "Reset code" and tells them the 6 digits. It works once, for 10 minutes, for 5 tries.
- **The owner** can set a new password for any organiser or gate staff member. Nobody can see a password: only a hash is stored.
- **Disabled accounts** cannot sign in or reset, whatever code or link they have.

## Gate scanner

The camera opens only on an `https://` address (or localhost). It reads QR codes on every current browser, iPhone included.

## Look and brand

- **Name:** change it in `apps/web/src/lib/brand.ts` and the `<title>` in `apps/web/index.html`.
- **Logo:** `Mark` in `apps/web/src/components/Theatre.tsx`, and the icon in `apps/web/index.html`.
- **Colours:** `apps/web/src/styles/theatre.css` (curtain and brass), `site.css` (public site), `app.css` (panel, light and dark).
- **Fonts:** in `apps/web/src/assets/fonts`, no outside font service. Devanagari files load only when a page has Marathi or Hindi text.
- **Speed:** the build writes compressed `.br` and `.gz` copies and the API serves them. Restart the API after each web build.
