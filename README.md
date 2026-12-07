# Tablio – restaurant table-ordering SaaS

One deployment serves many restaurants ("tenants"). Guests order from a tablet or phone at
their table; orders reach the kitchen in real time. Peshku i Pitë (Prishtina) is tenant #1.

Monorepo: **FastAPI** + async SQLAlchemy + Alembic + Postgres backend, **React 18 + TypeScript**
(Vite, Tailwind, Zustand) frontend.

## Quick start (Docker)

```bash
docker compose up --build          # the backend runs `alembic upgrade head` before starting
docker compose exec backend python -m app.seed   # tenant #1 – Peshku i Pitë – menu, tables, staff
```

- **API / Swagger:** http://localhost:8000/docs
- **Frontend:** http://localhost:5173
- **Sales demo:** http://localhost:5173/demo – the backend creates "Tablio Demo Restaurant" on
  its first start (about 30 s for 30 days of history); see [Sales demo](#sales-demo-phase-8)

## Development (local)

Backend needs Python 3.12+.

```bash
cd backend
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head               # schema is managed by Alembic only
python -m app.seed
uvicorn app.main:app --reload
```

```bash
cd frontend
npm install
npm run dev
```

### Tests

```bash
cd backend && pytest                                   # SQLite in memory
TEST_DATABASE_URL=postgresql+asyncpg://…/scratch pytest  # whole suite on Postgres (wipes that DB)
TEST_POSTGRES_URL=postgresql+asyncpg://…/scratch pytest app/tests/test_migrations.py  # migrations
cd frontend && npm test
```

End-to-end smoke test against a running server (guest orders → kitchen receives → status
updates; also an idempotent resend and a kitchen reconnect with `last_seq`). It places a real
order on that table:

```bash
python backend/scripts/smoke_e2e.py --base http://localhost:8000 --slug peshku-i-pite --table 7 --key <device key>
```

Load test – a busy evening with misbehaving devices. It creates a scratch database
`tablio_load` (dropped and re-created; it refuses any other name), starts a real server and runs
tablets that double-tap, lose answers and retry, against kitchen displays that keep losing
their connection. It fails unless every order exists exactly once and every display saw every
event exactly once, in order:

```bash
cd backend && python scripts/load_test.py --pg postgresql+asyncpg://postgres:postgres@localhost:55432
python scripts/load_test.py --tables 80 --orders 25 --kitchens 5   # 2,000 orders
```

## Environment variables (backend)

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | `postgresql+asyncpg://postgres:postgres@localhost:5432/ordering` | |
| `SECRET_KEY` | `change-me-in-production` | JWT signing key – **set in production** |
| `CORS_ORIGINS` | `["http://localhost:5173"]` | |
| `LEGACY_TENANT_SLUG` | `peshku-i-pite` | Restaurant that pre-tenancy URLs belong to |
| `DEMO_MODE` | `false` | Landing page hands out table links – never in production |
| `SEED_STAFF_PASSWORD` | `ndrysho-kete` | Password for seeded dev staff |
| `PUBLIC_APP_URL` | `http://localhost:5173` | Base of invite links |
| `DEVICE_TOKEN_EXPIRE_DAYS` | `365` | How long a paired kitchen display stays signed in (revocable any time) |
| `EVENT_RETENTION_HOURS` | `48` | How long live events are kept for replay |
| `EVENT_REPLAY_LIMIT` | `500` | A screen that missed more reloads instead of replaying |
| `LOG_FORMAT` | `json` | `json` (one object per line) or `text` |
| `LOG_LEVEL` | `INFO` | |
| `MEDIA_ROOT` | `media` | Folder for uploaded images (one subfolder per restaurant id) – mount a volume or shared disk in production |
| `MEDIA_URL` | `/media` | Where those files are served (nginx proxies it to the backend) |
| `MEDIA_MAX_BYTES` | `10485760` | Largest upload accepted (10 MB; nginx allows 12 MB) |
| `TRIAL_DAYS` | `14` | Free trial of a restaurant that signs up at `/signup` |
| `SUPPORT_MAX_MINUTES` | `240` | Longest support access a super-admin can open |
| `BILLING_PROVIDER` | `none` | Billing hooks (`app/services/billing.py`); `none` charges nothing |
| `EMAIL_BACKEND` | `log` | `log` writes emails to the log only; `smtp` sends them |
| `EMAIL_FROM` | `Tablio <no-reply@tablio.app>` | Sender of every email |
| `SMTP_HOST` / `SMTP_PORT` | `localhost` / `587` | With `EMAIL_BACKEND=smtp` |
| `SMTP_USER` / `SMTP_PASSWORD` | – | Optional SMTP login |
| `SMTP_STARTTLS` | `true` | |
| `DEMO_ENABLED` | `true` | Keep the sales demo (`/tablio-demo`): create it when missing, rebuild it nightly. `false` leaves it alone |
| `DEMO_RESET_HOUR` | `4` | Hour (demo's local time, Europe/Tirane) after which the nightly rebuild runs |
| `DEMO_HISTORY_DAYS` | `30` | Days of order history the demo is rebuilt with |

Frontend: `VITE_LEGACY_TENANT_SLUG` (default `peshku-i-pite`).

## Multi-tenancy

- Every restaurant-owned row carries `restaurant_id` (and `branch_id` where it belongs to a branch).
- **Isolation is central, never per controller**: a per-request tenant context
  (`app/core/tenant.py`) feeds ORM hooks (`app/db/tenancy.py`) that filter every query and refuse
  any write to another restaurant's row; queries with no restaurant in context fail. Foreign keys
  between tenant tables are composite `(restaurant_id, x_id)`, so the database itself refuses a
  cross-restaurant reference.
- Guests: `/{slug}/t/{table}` in the app, `/api/guest/{slug}/…` in the API.
- Staff: the JWT carries the restaurant (`rid`, `rs`); a request naming another restaurant
  (`X-Restaurant` header or URL) gets 403. Screens live at `/{slug}/kitchen`, `/{slug}/waiter`,
  `/{slug}/manager`, `/{slug}/menu-manager`.
- Users are global; their role per restaurant is a `Membership`. Reach staff through
  `app/services/staff.py`, never `select(User)`.
- `app/tests/unit/test_isolation.py` checks that restaurant A can't read, list, change or delete
  anything of restaurant B through any endpoint, and fails when a new endpoint has no case.

**Pre-tenancy URLs keep working**: `/t/7?key=…`, `/kitchen`, `/waiter`, `/manager`,
`/menu-manager` redirect to `/peshku-i-pite/…`; the old `/api/guest/…` and slug-less sockets
resolve to `LEGACY_TENANT_SLUG`; tablets keep their stored key.

## Roles and permissions

Roles per restaurant: **owner, manager, waiter, kitchen**; platform operators are super-admins
(`User.is_superadmin`). Who may do what lives in one place, `app/core/permissions.py` (the
matrix is at the top of that file); endpoints declare `Depends(require(Perm.X))` and never check
role names. `app/tests/unit/test_permissions.py` has one test per matrix row and fails if a route
under `/api` has no policy.

- **Landing after sign-in:** owner/manager → `/{slug}/manager`, waiter → `/{slug}/waiter`,
  kitchen → `/{slug}/kitchen`, super-admin → `/admin`.
- **Managers** add and manage waiters and kitchen staff only; the last owner can't be demoted.
- **Branches:** a membership can be limited to some branches (`Membership.branch_ids`, empty =
  all). The tenant context then filters every branch-owned row – owners see all branches, a
  manager only theirs. The branch switcher sends `X-Branch` to narrow a request to one branch.
- **Pause ordering** per table or per branch: guests get `409 ordering_paused`, the tablet keeps
  the basket.
- **Invites:** `POST /api/invites` returns a 7-day, single-use link (no email is sent yet);
  someone who already works at another restaurant accepts with their existing password.
- **Devices:** Manager board → Pajisjet → a one-time 8-character code (10 minutes). On the tablet
  open `/{slug}/pair`. A kitchen display gets a long-lived device token and never logs out
  mid-shift; a table tablet gets its table's key. Unpairing signs the display out / rotates the key.
- **Super-admin:** `python scripts/create_superadmin.py ops@example.com`, then sign in at
  `/login` → `/admin`. Platform tokens open no restaurant; restaurant tokens open no platform.

### Adding a restaurant

Owners sign up themselves at **`/signup`** (see [Onboarding](#onboarding-and-super-admin-phase-7)).
The restaurant starts on a free trial and can't take guest orders until the owner presses
"Hap restorantin" (go live) at the end of the wizard.

Scripts and seeds can still create one directly (it is live from the start):

```python
from app.core.tenant import TenantContext, system_scope, tenant_scope
# 1. with system_scope(): add Restaurant(name=…, slug=…, status="active") and flush
# 2. with tenant_scope(TenantContext(restaurant_id=r.id, slug=r.slug)): add Branch, tables,
#    menu, then User + Membership(user_id=…, role="owner")
```

A super-admin can also start one from the demo's menu: **`/admin` → Create restaurant from demo**
(name, address, owner email). It copies the demo's 7 categories and ~40 dishes (prices,
descriptions, allergens, options) into a new restaurant on trial – no orders, tables or staff.
The owner gets an invite link (emailed, and shown in the console to share by hand), sets a
password and lands in the set-up wizard at step 3 to rename dishes, set prices and add tables.

## Real-time and reliability

The rule: during a busy evening no order is lost or created twice, and every screen sees
every change it may see exactly once, in order – also after its connection drops.

**Event log.** Every live update is written to `events` in the same transaction as the change
(`app/services/events.py`), numbered per restaurant (`restaurants.event_seq`, bumped under the
row lock right before commit, so numbers follow commit order with no gaps). A failed request
leaves no event. After the commit the request publishes the log in order; a poller (every 2 s)
picks up anything a crashed request did not send. Events are pruned after
`EVENT_RETENTION_HOURS`.

**Groups.** A socket joins `staff[restaurant][role][branch]` or `tablets[restaurant][table]`
(`app/api/ws.py`). `ROUTES` says which roles and tablets get each event type – e.g. kitchens
don't get service requests, a tablet only gets its own table. Each socket has its own queue and
writer, so a slow or dead screen is disconnected (it replays on reconnect) instead of holding up
the others.

**Protocol** (`/ws/orders`):

| | |
|---|---|
| connect | staff `?token=…`, tablet `?slug=…&table=…&key=…`; add `&last_seq=<n>` when reconnecting |
| ← `{"event":"hello","seq":<latest>}` | always first |
| ← replay | every event after `last_seq` this screen may see, then live ones (never twice) |
| ← `{"event":"resync_required"}` | missed more than `EVENT_REPLAY_LIMIT`, or pruned: reload from the API |
| → any text | ← `{"event":"pong"}` (heartbeat) |

The browser side is `frontend/src/lib/realtime.ts`, used by the kitchen, waiter, manager and
tablet screens: exponential backoff with jitter (0.5 s → 30 s), ping every 20 s and reconnect
after 45 s of silence, reconnect at once when the browser comes back online, dedupe by `seq`.
Staff headers show **Live / Po rilidhet… / Pa internet**; the tablet shows a banner.

**Idempotent orders.** `POST …/orders` accepts an `Idempotency-Key` header (8–64 of
`A-Z a-z 0-9 _ - : .`). The same key always returns the same order – `200` with
`Idempotent-Replayed: true` instead of `201` – even when two copies arrive at once
(`UNIQUE (restaurant_id, client_request_id)` settles the race). A key reused for another table
is refused (`409`). Repeating a status change or closing an order twice is a no-op.

**Tablet outbox.** The tablet writes every order to localStorage (`tablio.outbox.{slug}.{table}`)
with its key *before* sending. No answer (offline, timeout after 10 s, 5xx) → the cart is emptied,
the order shows as "Në pritje të lidhjes" on the status screen and is sent again with the same
key: with backoff, when the browser is back online, when the live connection returns, and after a
reload. Refused at once (sold out, ordering paused) → the review screen says why and the cart is
kept; refused later → the lines go back into the cart with a message.

**Stock.** Inventory is deducted with one conditional `UPDATE` (never below zero), so two orders
can't both take the last portion.

**Logs.** One JSON line per request (`tablio.http`: method, path, status, duration) and per
event, each with `request_id` (also the `X-Request-ID` response header), `restaurant_id`,
`restaurant` and `branch_id`.

Limits: the publisher is per process. With several server processes each still delivers its own
commits at once and the others' within the 2 s poll; nothing is lost.

## Guest app (tablet landscape, phone portrait)

One app at `/{slug}/t/{table}` for the restaurant's own tablets and for guests' phones via the
QR code. Screens: welcome (logo, name, intro, table number) → menu (category pills, cards with
photo, price and allergen tags, sold-out updated live) → dish (sizes = required choice, add-ons =
optional, quantity, kitchen notes such as "pa qepë") → review (note for the whole order) → order
tracker (Pranuar → Në përgatitje → Gati, live) → bill (receipt, split preview, rating).
"Thirr kamarierin" (one tap, tap again to cancel) and "Kërko llogarinë" are on every screen;
SQ/EN switch; "Powered by tablio" footer.

States: loading skeleton, empty menu / category, offline banner with orders queued on the device
(sent automatically, or "Dërgo tani"), refused order with the reason and "Provo sërish", and
"Momentalisht jo në dispozicion" when the restaurant is suspended (every guest endpoint answers
`403 restaurant_unavailable`). Only screens at least 900 px wide go back to the welcome screen
after 2 idle minutes – a guest's phone stays where it is.

**Restaurant texts and theme** come from `Restaurant.branding`, served by
`GET /api/guest/{slug}/restaurant` (without settings). The same response carries `theme`, ready
to apply as CSS variables: `accent`, `accent_ink`, `accent_tint`, `contrast`, `font`,
`font_family`, `logo_url` and `cover_url`. All branding keys are optional:

| Key | Example | Used on |
|---|---|---|
| `logo_url`, `cover_url` | `/brand/logo-disc.png` | welcome, header, bill, about (initials tile when no logo) |
| `accent` | `#E9963F` | main buttons, selected options, tracker; default lime `#C8F135` (see the contrast rule below) |
| `font` | `fraunces` | headings: `outfit` (default), `sora`, `inter`, `fraunces`, `lora`, `dm-serif-display` |
| `display_name` | `"Te Peshku"` | the name guests see (else the account name) |
| `tagline`, `instagram`, `address` | `"peshkuipite"` | about, rating |
| `intro`, `about`, `hours`, `highlights` | `{"sq": "…", "en": "…"}` | welcome, about |

Status colours (blue new, amber preparing, green ready, violet bill, red waiter/late) are fixed
and not themeable.

**Contrast (WCAG AA).** Text on the accent is picked automatically: the platform ink `#16181A` or
white, whichever contrasts more. Some accents are too mid-tone for either; when the button text
would fall below 4.5:1, `PUT /api/restaurant/branding` answers `422` and names the nearest darker
and lighter shades that pass. The branding page runs the same check live and offers those shades.

**Fonts** are self-hosted from `@fontsource` (OFL licence); no font CDN is used. Every screen loads
Outfit (headings) and DM Sans (text). A guest screen loads only its restaurant's heading font
(a separate chunk). Body text always stays DM Sans.

**Image uploads.** `POST /api/media/{kind}` (multipart field `file`):
- **Permissions:** `logo` and `cover` need the branding permission (owners); `item` (dish photo)
  needs the menu permission.
- **Checks:** the server decodes the file, so only real JPEG, PNG or WebP images are accepted, at
  most 40 MP and 10 MB.
- **Processing:** it turns the image upright and strips metadata (EXIF/GPS). It then resizes it:
  logo 512 px, cover 2000 px, dish 1200 px plus a 480 px copy that menu cards use via `srcset`.
  The result is saved as WebP.
- **Storage:** files go to `MEDIA_ROOT/<restaurant_id>/<kind>/<random>.webp` and are served with
  a one-year immutable cache.
- **Allowed image links:** a logo, cover or dish photo may point to the restaurant's own uploads,
  the app's own files (e.g. `/brand/…`) or an `http(s)` address. Another restaurant's
  `/media/<id>/…` and other schemes get `422`.
- **Replaced images** stay on disk; clearing unused files is a separate, deliberate clean-up.

**Allergens.** `menu_items.allergens` holds codes from a fixed list (API `422` for anything else):
the EU 14 – `gluten crustaceans eggs fish peanuts soy dairy nuts celery mustard sesame sulphites
lupin molluscs` – and diet tags `gluten_free lactose_free vegetarian vegan spicy`. An empty list
means *not recorded*, and the guest app then shows nothing – never "allergen-free". Owners set
them in Admin → Menyja (the item editor).

## Role dashboards (Phase 5)

Staff screens are in Albanian only for now (English for staff is a known gap).

**Kitchen** – `/{slug}/kitchen`, built for a large tablet or TV in landscape:
- Columns Të reja / Në përgatitje / Gati për servirje. One tap moves a ticket forward; holding the
  button for about 0.7 s takes it one step back (`POST /api/orders/{id}/undo`).
- Ticket timers turn amber and red after the restaurant's own thresholds (default 8 / 15 min,
  `GET/PUT /api/restaurant/settings`).
- Station filter: stations are per restaurant, and each menu item is assigned to one.
- Each line has a done checkbox (`PUT /api/orders/{id}/items/{item}/done`).
- "Gjithë ditën" panel: counts of what is still to cook, with "Mbaroi?" to mark an item sold out
  (the guest menu updates live) and "Mbaroi sot" to bring it back.
- "Rikthe" lists the last 20 completed tickets (`GET /api/orders/completed`) and can step any of
  them back.
- New tickets chime and are highlighted; an amber bar shows while reconnecting.

**Waiter** – `/{slug}/waiter`:
- Phone layout: tabs Tavolinat / Njoftimet / Turni im. Tablet layout: feed, map and table detail
  side by side.
- Live table map by zone, from `GET /api/waiter/floor`. Each table is in one state, in this order of
  precedence: calling > bill > ready > waiting > ordering (guest has items in the basket) >
  seated > free.
- My tables / all tables filter.
- Feed: food ready, waiter called, bill asked. "E mora" (`/requests/{id}/ack`, `/orders/{id}/pickup`)
  shows every other waiter who took it, then "U krye" / "U shërbye".
- New items on my tables chime, vibrate and show a badge (also in the tab title).
- Table detail: orders, time seated and total. Actions:
  - order on behalf of the guest (with an Idempotency-Key, so a retry never doubles the order)
  - mark served
  - move / merge tables (`/tables/{id}/move`)
  - seat guests
  - close the table with cash/card (`/tables/{id}/close` records a `TabClosure`)
  - managers can also void, split and reassign
- Shift summary from `GET /api/waiter/me/summary`.

**Owner / manager admin** – `/{slug}/admin/…` (`/manager` and `/menu-manager` redirect here).
Sections are shown by permission:

| Section | What | API |
|---|---|---|
| Salla live | today vs the same weekday last week (up to the same time), tables now, staff on shift, longest waiting, kitchen per station, hourly bars; quick actions: sold out, reassign tables, pause ordering (branch or table) | `GET /api/manager/live` |
| Menyja | categories, items (photo URL, SQ/EN, sizes, station, allergens, option groups, availability), kitchen timers and stations | `/api/menu/…`, `/api/restaurant/settings` |
| Tavolinat & QR | zones, tables, QR preview, printable QR (A6 or 6 per A4 PDF), link copy, key rotation, waiter assignment, devices | `/api/tables/…` |
| Porositë | order history with date / status / table / waiter filters | `GET /api/orders/` |
| Stafi | accounts, invites, roles, guest reviews | `/api/manager/staff`, `/api/invites/` |
| Raportet | day / week / month revenue, best and worst sellers, peak-hours heatmap, by waiter and station, CSV and PDF export | `GET /api/manager/reports`, `/reports/export` |
| Pamja e markës | name, texts SQ/EN, colours, logo / cover URLs with a live tablet preview (owner) | `PUT /api/restaurant/branding` |
| Abonimi | plan and trial status (owner; no payment provider yet) | `GET /api/restaurant/billing` |

Every admin screen has loading, empty, offline/error and no-access states.

**Option groups (modifiers).** `menu_items.option_groups` holds groups such as
`{"id": "side", "name": "Garnitura", "required": true, "max": 1, "options": [{"id": "fries", "name": "Patate", "price": 0}]}`
(`max` 0 means no limit). Guests and waiters send `option_ids`; the server checks required groups
and the maximum, and stores each choice with its group on the order line.

PDFs (reports, QR sheets) are generated on the server with **reportlab** (BSD licence, no external
service).

## Onboarding and super-admin (Phase 7)

### Onboarding wizard (owners, Albanian)

| Step | Where | What it calls |
|---|---|---|
| 1 Llogaria · 2 Restoranti | `/signup` | `GET /api/onboarding/slug` (live check, suggestion) · `POST /api/onboarding/signup` |
| 3 Pamja | `/:slug/onboarding` | `PUT /api/restaurant/branding` (logo, accent with the AA check, font) |
| 4 Menyja | 〃 | `POST /api/menu/categories`, `POST /api/menu/items` |
| 5 Tavolinat | 〃 | `POST /api/tables/zones`, `POST /api/tables/bulk` (all or nothing) |
| 6 Kodet QR | 〃 | `GET /api/tables/qr.pdf` (A6 cards or A4 sheets) |
| 7 Live | 〃 | `POST /api/onboarding/go-live` (needs ≥ 1 dish and ≥ 1 table) |

* Sign-up creates the person, the restaurant (`trial`, Starter, `TRIAL_DAYS`), its first branch
  and the owner membership in one transaction, and signs the owner in. Someone who already works
  at another restaurant adds a new one with their existing password.
* Slugs: 3–50 lowercase letters, digits and dashes; app routes are reserved
  (`RESERVED_SLUGS`); a taken slug gets a free suggestion. At most 10 sign-ups an hour per address.
* The wizard remembers the step (`PUT /api/onboarding/step`); owners who leave land back in it
  from `/admin` until the restaurant is live. Before go-live guests can open the menu but orders
  are answered `ordering_paused` (the tablet keeps the cart).
* `restaurants.live_at` (migration 0011) – existing restaurants were filled with their
  `created_at`, so nothing changed for them.

### Super-admin console (`/admin`, English)

Create an account with `docker compose exec backend python scripts/create_superadmin.py ops@example.com`,
then sign in at `/login` without naming a restaurant.

* **Restaurants:** plan, status, orders this month, last activity (latest order, staff request
  or audit entry), owner, MRR; search and status filters.
* **Metrics:** active restaurants (trial + paying, not suspended, demo excluded), paying, on
  trial, new this month, orders this month / all time, **MRR** = sum of the plan price of every
  *paying* (`active`) restaurant. Plans and prices live in `app/services/plans.py`
  (Starter €29, Pro €59, Business €119 – placeholders, change them there).
* **Restaurant detail:** change plan (and mark as paying / back on trial), extend the trial
  (1–90 days from its current end), suspend with a reason / reactivate (restores the previous
  status). Suspended: guests get `restaurant_unavailable`, staff land on `/:slug/suspended`;
  nothing is deleted.
* Every change goes through `billing.apply_change`, which updates the row, writes the
  restaurant's audit log and calls the billing provider hook.

### Support access

* A super-admin opens it from the restaurant's page with a **reason** (≥ 10 characters) and a
  **duration** (15 min – `SUPPORT_MAX_MINUTES`). The owners are **emailed** (who, why, until when).
* They get an owner's view of that restaurant only, with a token that has no refresh and dies
  with the session. Every request is re-checked against `support_sessions` (ended or expired =
  401). Deleting the restaurant is never allowed on support access.
* **Audited:** start and end, plus every changing request (`support_request` with method and
  path), in the restaurant's own audit log. A banner shows the access and "Exit support"
  returns to the console with the admin's own sign-in.
* Owners see every session under **Abonimi** and can end an active one at once.

### Billing hooks (no provider yet)

`app/services/billing.py`: implement `BillingProvider.on_change(restaurant, change)`, register it
in `_PROVIDERS`, set `BILLING_PROVIDER`, and add a webhook route that verifies the provider's
signature and calls `apply_change` – the same path the console uses. Demo restaurants never
reach the provider.

### Email

`app/services/mailer.py` – `EMAIL_BACKEND=log` (default) writes messages to the log and keeps the
last 100 in memory; `smtp` sends through any SMTP server. Sending never fails the action that
triggered it, and demo restaurants never send. Emails: welcome after sign-up, "you're live",
support access started.

## Sales demo (Phase 8)

**"Tablio Demo Restaurant"** at `/tablio-demo` (`Restaurant.is_demo = true`): a modern
Mediterranean grill in Prishtina with an Albanian menu (Mëngjes, Sallata, Pica, Zgara, Peshk,
Ëmbëlsira, Pije), € prices, descriptions in sq/en and allergens; 14 tables in two zones;
30 days of orders (lunch and dinner peaks, busier weekends, a few voided orders, bills, ratings)
so reports and charts look alive; and right now a few busy tables, one asking for the bill,
and table 7 free for the tour. Everything is generated from `app/services/demo.py`.

| | |
|---|---|
| Start the tour | **`/demo`** – step 1 is table 7's guest tablet |
| Demo bar | On every screen of the demo restaurant only: step n/19, a tab per role, back / next |
| Roles | Mysafiri (guest tablet), Kuzhina, Kamarieri, Menaxheri, Pronari – one click, no password (`POST /api/demo/login`) |
| "Bëje tëndin" | Owner admin, demo only: try a name, colour and font on the tablet preview, then `/signup` |

The demo accounts (`owner@`, `manager@`, `waiter@`, `kitchen@demo.tablio.app`) have unusable
passwords: the only way in is the role switcher, and only into the demo restaurant. Visitors can
take orders, change the menu, tables and branding – all rebuilt tonight – but in the demo the
API refuses (403 `demo_read_only`) inviting or editing staff, billing, branches and deleting the
restaurant. A demo restaurant is never billed (`app/services/billing.py`) and never sends email
(`app/services/mailer.py`); the platform sends no SMS at all.

### Resetting the demo

A reset deletes **only the demo restaurant's** data (it refuses any restaurant that isn't
`is_demo`) and rebuilds it with the same ids, so open screens and sign-ins keep working.

- **Nightly:** the backend checks every 10 minutes and rebuilds once a night after
  `DEMO_RESET_HOUR` (04:00 Europe/Tirane). With several workers the restaurant row is locked, so
  it still runs once.
- **Now:** super-admin console `/admin` → **Reset demo now** (`POST /api/platform/demo/reset`).
- **From a shell:**
  ```bash
  docker compose exec backend python -m app.services.demo reset   # or: seed (create if missing)
  ```

## Peshku i Pitë (tenant #1)

| Who | URL | Login |
|---|---|---|
| Table tablet | `/peshku-i-pite/t/7?key=…` (open the printed link once – the key is remembered) | none |
| Kitchen display | `/peshku-i-pite/kitchen` | `kuzhina@example.com` |
| Waiter floor view | `/peshku-i-pite/waiter` | `kamarieri@example.com` |
| Owner / manager admin | `/peshku-i-pite/admin` (old `/manager`, `/menu-manager` redirect) | `admin@example.com` (owner) |
| Pair a tablet | `/peshku-i-pite/pair` | code from Admin → Tavolinat & QR → Pajisjet |

Owners and managers can list or rotate tablet links via `GET /api/tables/tablets` and
`POST /api/tables/{id}/rotate-key`, or pair tablets with a code.

Items seeded with price `0` show "Çmimi së shpejti" and can't be ordered until a price is set.
"Today" on the admin screens and reports uses the restaurant's own time zone (`Restaurant.timezone`).

### Upgrading a database from before multi-tenancy

Databases created by the old app (tables made at startup, no Alembic history) need a one-time step.
**Back up first** (`pg_dump`), then:

```bash
alembic stamp 0004     # the old schema
alembic upgrade head   # 0005 adds tables the old migrations lacked; 0006 moves all data into peshku-i-pite
```

`0006` compares row counts of every table before and after and aborts on any difference. Its
downgrade is lossless while Peshku i Pitë is the only restaurant, and refuses otherwise.
`0007` renames the role `admin` to `owner` and adds devices, invites, pause flags and
`is_superadmin`; its downgrade turns owner/manager back into `admin`.
`0008` adds the event log, `restaurants.event_seq` and `orders.client_request_id`; it changes no
existing row.
`0009` adds `menu_items.allergens` (empty) and copies Peshku i Pitë's guest texts (intro, about,
hours, address, highlights) into its `branding`, adding only keys that are missing.
`0010` (role dashboards) only adds things:
- step times on orders (`preparing_at`, `ready_at`, `served_at`, pick-up)
- `order_items.done_at`
- request acknowledgements
- `menu_items.option_groups` / `sold_out_at`
- `memberships.last_seen_at`
- `tables.guest_active_at`
- the `tab_closures` table

Its downgrade removes exactly these.

## Deployment notes

Nothing is deployed yet; this is what a production install needs.

- **Images:** `backend/Dockerfile` (uvicorn) and `frontend/Dockerfile` (static build behind nginx,
  which proxies `/api`, `/ws` and `/media` to the backend). Keep WebSocket upgrades enabled on any
  load balancer in front, with an idle timeout above 60 s.
- **Database:** Postgres 16. Run `alembic upgrade head` before starting the new version (the
  backend container does it on start). Back up with `pg_dump` before every migration.
- **Must set:** `SECRET_KEY` (long random), `DATABASE_URL`, `CORS_ORIGINS`, `PUBLIC_APP_URL`,
  `EMAIL_BACKEND=smtp` with `SMTP_*`. Leave `DEMO_MODE=false`.
- **Uploads:** `MEDIA_ROOT` must be a persistent volume (or shared disk when running several
  backend instances).
- **Demo:** on by default (`DEMO_ENABLED`); set it to `false` on installs that shouldn't have one.
- **Super-admin:** `python scripts/create_superadmin.py ops@yourcompany.com` once.
- **Billing:** `BILLING_PROVIDER=none` until a provider is chosen; plan prices in
  `app/services/plans.py` are placeholders.
- **Logs:** JSON lines on stdout (`LOG_FORMAT`). There is no dedicated health endpoint yet;
  `GET /docs` answers when the API is up.

## Pre-commit hooks
```bash
pip install pre-commit
pre-commit install
```
