# Tablio – restaurant table-ordering SaaS

One deployment serves many restaurants ("tenants"). Each tenant is **one row of configuration**
in the `tenants` table – name, logo, colours, font, language, currency, time zone, feature
switches and settings – and every screen takes its look and behaviour from that row. Guests order
from a tablet or phone at their table; orders reach the kitchen in real time. Peshku i Pitë
(Prishtina) is tenant #1.

Monorepo: **FastAPI** + async SQLAlchemy + Alembic + Postgres backend, **React 18 + TypeScript**
(Vite, Tailwind, Zustand) frontend.

## Quick start (Docker)

```bash
docker compose up --build          # the backend runs `alembic upgrade head` before starting
docker compose exec backend python -m app.seed   # tenant #1 – Peshku i Pitë – menu, tables, staff
```

- **API / Swagger:** http://localhost:8000/docs
- **Frontend:** http://localhost:5173
- **Add a restaurant:** `docker compose exec backend python -m app.cli add-tenant …` – see
  [Adding a client](#adding-a-client)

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
| `LEGACY_TENANT_SLUG` | `peshku-i-pite` | Tenant that pre-tenancy URLs (`/t/7`, `/kitchen`, `/api/guest/…`) belong to |
| `APP_DOMAIN` | – | e.g. `tablio.app`: `kafe-terra.tablio.app` then resolves to the tenant whose `subdomain` is `kafe-terra`. Empty: only full host names in `tenants.subdomain` match |
| `TENANT_CACHE_SECONDS` | `300` | How long each server process keeps a tenant lookup in memory |
| `DEMO_MODE` | `false` | The landing page and `/api/guest/{slug}/demo/tables` hand out table links – never in production |
| `SEED_STAFF_PASSWORD` | `ndrysho-kete` | Password for seeded dev staff |
| `PUBLIC_APP_URL` | `http://localhost:5173` | Printed by `add-tenant` |
| `DEVICE_TOKEN_EXPIRE_DAYS` | `365` | How long a paired kitchen display stays signed in (revocable any time) |
| `EVENT_RETENTION_HOURS` | `48` | How long live events are kept for replay |
| `EVENT_REPLAY_LIMIT` | `500` | A screen that missed more reloads instead of replaying |
| `LOG_FORMAT` | `json` | `json` (one object per line) or `text` |
| `LOG_LEVEL` | `INFO` | |
| `MEDIA_ROOT` | `media` | Folder for uploaded images (one subfolder per tenant id) – mount a volume or shared disk in production |
| `MEDIA_URL` | `/media` | Where those files are served (nginx proxies it to the backend) |
| `MEDIA_MAX_BYTES` | `10485760` | Largest upload accepted (10 MB; nginx allows 12 MB) |

The frontend has no restaurant settings of its own: everything comes from `GET /api/tenant/config`.

## Multi-tenancy

### The `tenants` table

| Column | Example | |
|---|---|---|
| `id` | uuid | Same id as before the change (all data keeps pointing at it) |
| `slug` | `peshku-i-pite` | URL: `/{slug}/kitchen`, `/{slug}/t/7`; unique |
| `name` | `Peshku i Pitë` | Shown to guests and staff, page title |
| `subdomain` | `kafe-terra` or `menu.kafeterra.al` | Optional; unique (see `APP_DOMAIN`) |
| `is_active` | `true` | `false` locks guests and staff out (403 `tenant_inactive`); nothing is deleted |
| `logo_url`, `favicon_url`, `cover_image_url` | `/media/<id>/brand/logo.png` | Favicon falls back to the logo |
| `primary_color`, `secondary_color`, `accent_color` | `#183A3D`, `#2F8C83`, `#E9963F` | `#RRGGBB`; the accent must pass WCAG AA with ink or white text |
| `font_family` | `fraunces` | Heading font: `outfit`, `sora`, `inter`, `fraunces`, `lora`, `dm-serif-display`, `newsreader`, `cormorant-garamond` |
| `default_language`, `currency`, `time_zone` | `sq`, `EUR`, `Europe/Tirane` | |
| `features` | JSON, see below | On/off switches |
| `settings` | JSON, see below | Everything else |
| `created_at` | | |
| `event_seq` | | Internal: last live-event number (not configuration – don't edit) |

**`features`** – missing keys use the default; unknown keys are ignored:

| Key | Default | Off means |
|---|---|---|
| `call_waiter` | on | No "call waiter" / water on the tablet; the API refuses those requests (403 `feature_off`) |
| `request_bill` | on | Guests see their bill but can't request it from the tablet |
| `ratings` | on | No rating screen; `…/feedback` refused |
| `allergens` | on | Allergen labels hidden on the guest menu |
| `english_menu` | on | No SQ/EN switch; the tablet stays in Albanian |
| `tablet_pairing` | on | No device pairing (Pajisjet hidden; creating codes refused) |
| `analytics` | on | `/{slug}/analytics` and `/api/analytics/…` closed |
| `inventory` | **off** | `/{slug}/inventory` and `/api/inventory/…` closed |

**`settings`** – kitchen timers (`kitchen_warn_min` 8, `kitchen_late_min` 15,
`ticket_target_min` 15), `stations` (`[{"code": "kitchen", "name": "Kuzhina"}, …]`),
`ordering_paused` (whole restaurant), `guest` (tagline, address, instagram and the `{"sq", "en"}`
texts intro, about, hours, highlights), `palette` (extra named colours). Unreadable JSON falls back
to the defaults (and is logged), so a typo never takes a restaurant down;
`python -m app.cli check-tenant <slug>` reports problems. A key `private` is never sent to browsers.

In code, read them through the one typed helper – never `tenant.features["…"]`:

```python
from app.core.tenant_config import config
cfg = config(tenant)               # in an endpoint: actor.config
cfg.features.ratings               # bool
cfg.settings.kitchen_warn_min      # int
```

and guard a route with `Depends(require_feature("ratings"))` (guest routes) or
`Depends(require_staff_feature("inventory"))` (staff routes). In React: `useTenant()` →
`{config, features, settings, status, reload}`, or `useFeature("ratings")`.

### Resolving the tenant

`TenantResolutionMiddleware` (`app/core/tenant_resolver.py`) runs before any endpoint and looks at:

1. the host – `<subdomain>.<APP_DOMAIN>`, or a full host name stored in `subdomain`;
2. the `X-Tenant` header – the React app sends the slug of the page it is on;
3. the URL – `/api/guest/{slug}/…`, `?slug=` on `/ws/orders` and `/api/tenant/config`, and the
   pre-tenancy `/api/guest/…` (→ `LEGACY_TENANT_SLUG`).

Unknown → 404 `tenant_not_found`; inactive → 403 `tenant_inactive`; a host and a header naming
different tenants → 403 `tenant_mismatch`. Lookups are cached per process for
`TENANT_CACHE_SECONDS` (5 min). Switching a tenant off in the console clears that process's cache
at once; other processes notice within 5 minutes (restart them to make it immediate).

Staff JWTs carry the tenant (`tid`, `ts`) and must match the resolved tenant (403 otherwise).
Tokens issued before the change (`rid`, `rs` – e.g. paired kitchen displays) are still accepted.

### Isolation

- Every tenant-owned row, users included, carries `tenant_id` (FK → `tenants.id`).
- **Isolation is central, never per controller**: a per-request tenant context
  (`app/core/tenant.py`) feeds ORM hooks (`app/db/tenancy.py`) that filter every query and refuse
  any write to another tenant's row; queries with no tenant in context fail. Foreign keys between
  tenant tables are composite `(tenant_id, x_id)`, so the database itself refuses a cross-tenant
  reference.
- A user belongs to exactly one tenant (`users.tenant_id`); super-admins have none. Emails are
  unique across the platform.
- `app/tests/unit/test_isolation.py` checks that tenant A can't read, list, change or delete
  anything of tenant B through any endpoint, and fails when a new endpoint has no case.

### Public configuration

`GET /api/tenant/config` (no sign-in; tenant from the host, `X-Tenant` or `?slug=`) returns
`slug, name, logo_url, favicon_url, cover_image_url, primary_color, secondary_color,
accent_color, accent_ink, font_family, font_stack, default_language, currency, time_zone,
features, settings`. Never ids, subdomain, staff, keys or `settings.private`.
(`/api/guest/{slug}/restaurant` returns the same, for tablets still running an older app.)

The React app loads it **once** per page into a `TenantContext` (`frontend/src/lib/tenantConfig.tsx`)
and sets `--color-primary`, `--color-secondary`, `--color-accent`, `--font-family` (Tailwind:
`bg-tenant-primary`, `text-tenant-accent`…), the page title and the favicon. Switched-off features
hide their UI. The last config is kept in localStorage, so a tablet that reloads offline still
looks right. No restaurant name, colour or logo is written into the frontend.

**Pre-tenancy URLs keep working**: `/t/7?key=…`, `/kitchen`, `/waiter`, `/manager`,
`/menu-manager` ask the server which tenant they belong to (`GET /api/guest/restaurant` →
`LEGACY_TENANT_SLUG`) and redirect to `/{slug}/…`; the old `/api/guest/…` and slug-less sockets
resolve on the server; tablets keep their stored key.

## Adding a client

**From the Tablio console** (recommended): sign in as a super-admin at `/login` → `/admin`.

1. **+ Add restaurant** – name, address (`/{slug}`, filled in from the name), the first owner's
   name and email, main and accent colour, heading font, menu language. A live preview shows how
   guests will see it. The owner's **one-time password** is shown once, with the sign-in and
   manager-panel links to send them.
2. On the restaurant's page (**Open →**): upload the **logo** and **cover photo** (stored in that
   restaurant's own folder), change name, colours, font, language, currency, time zone and the
   features (call waiter, bill, ratings, allergens, English menu, tablet pairing, analytics,
   inventory). Only the changed fields are saved; every change is audited.
   **Guest app style** (`settings.style`): own background and text colour (cards, chips, lines
   and muted text are derived and stay readable, WCAG AA), corners (rounded / soft / square),
   soft shadows or thin lines, body font, a mono font for the small capital labels, heading
   weight. It applies only to the guest screens (`.kiosk`), never to staff screens.
3. The owner signs in, adds managers, waiters and kitchen staff (Stafi → Fto), the menu
   (Menyja) and the tables and QR cards (Tavolinat & QR) – all their own, never another
   restaurant's.

The console and the CLI use the same checks (`app/services/tenants.py`): slug format and reserved
words, colours, the accent's contrast, font, features, time zone, slug / subdomain / email not
taken. Nothing is written unless everything passes.

**With the CLI**:

```bash
docker compose exec backend python -m app.cli add-tenant \
    --slug kafe-terra --name "Kafe Terra" --owner-email arta@kafeterra.al --owner-name Arta \
    --primary "#7A3E2B" --accent "#F4B400" --font lora \
    [--secondary "#…"] [--subdomain kafe-terra] [--language sq|en] [--currency EUR] \
    [--timezone Europe/Tirane] [--feature inventory=on --feature ratings=off]
```

It checks everything first (slug format and reserved words, colours, the accent's contrast, font,
feature names, slug / subdomain / email not taken), then in one transaction inserts the tenants
row and the owner, creates the uploads folder `MEDIA_ROOT/<tenant id>/` and prints the URLs and a
**temporary password** (shown once – the owner signs in at `/login` and changes it). Then the owner
adds the menu, tables and staff from `/{slug}/manager`. The logo goes into `MEDIA_ROOT/<tenant id>/`
and its path into `tenants.logo_url` – restaurants can't change their look themselves.

**Hotels**: add `--venue hotel` (fixed from then on; the default is `restaurant`). The tenant's tables
are then rooms. The room's QR code alone opens nothing: reception checks a guest in (last name,
check-out time – `/api/hotel/rooms`), the guest types their last name once
(`POST /api/guest/{slug}/tables/{room}/verify`) and the phone sends the returned token as
`X-Stay-Token` until check-out. Case, accents, spaces and dashes don't matter; after 5 wrong names the
room refuses every name for 5 minutes. Check-out is closing the room's tab. Rules: `app/services/stays.py`.

Hotel guests choose how to pay with each order (`payment_method`): `room` goes on the room's bill;
`card` (terminal) and `door` (cash) are collected at delivery and left out of the bill at check-out.
`deliver_at` schedules an order, at least 30 minutes ahead and within the stay. The kitchen gets it under
"Më vonë"; its clock starts 30 minutes before delivery (`DELIVERY_LEAD` in `app/models/order.py`).

Reception works at `/<slug>/manager/rooms` ("Recepsioni", owners and managers): check-in, correct or
extend a stay, check-out. A menu category can have serving hours (`available_from` / `available_to`, set in
the menu manager or the menu file; 23:00–06:30 runs past midnight): guests order it only for a time when
it is served, now or scheduled. Staff can still enter any order. Rules: `app/services/menu_hours.py`.

The room link `/<slug>/t/<room>?key=…` is the same as a table's; when the tenant is a hotel it opens
`frontend/src/features/hotel/` (English, Albanian, German; loaded only there) instead of the table tablet.

Other commands: `set-active <slug> on|off`, `check-tenant <slug>`, `sync-assets` (copies
`backend/tenant_assets/<slug>/` into that tenant's uploads, never overwriting – also done at start).

**Loading a client's printed menu**: write it as `backend/menus/<slug>.json` (categories → dishes
with Albanian and English names/descriptions, price, sizes, option groups, signature/popular,
allergens – see `app/services/menu_import.py` and `menus/salt.json`), then

```bash
docker compose exec backend python -m app.cli import-menu <slug> menus/<slug>.json
```

The whole file is checked first (nothing written if any dish is wrong). It only adds: categories
and dishes already there (matched by name) are left exactly as the owner has them, so running it
twice adds nothing. Photos are added afterwards in the menu manager.

**With plain SQL** (e.g. from a database console). Hash the password first:

```bash
docker compose exec backend python -c "from app.core.security import hash_password; print(hash_password('Temp-Pass-123'))"
```

```sql
BEGIN;
INSERT INTO tenants (id, slug, name, subdomain, is_active, logo_url, favicon_url, cover_image_url,
  primary_color, secondary_color, accent_color, font_family, default_language, currency, time_zone,
  features, settings, created_at)
VALUES (gen_random_uuid()::text, 'kafe-terra', 'Kafe Terra', NULL, true, '', '', '',
  '#7A3E2B', '#5F6368', '#C8F135', 'outfit', 'sq', 'EUR', 'Europe/Tirane',
  '{"inventory": false}', '{}', now());
INSERT INTO users (id, tenant_id, email, hashed_password, role, full_name, active, is_superadmin, created_at)
SELECT gen_random_uuid()::text, id, 'owner@kafeterra.al', '<hash from above>', 'owner', 'Arta', true, false, now()
FROM tenants WHERE slug = 'kafe-terra';
COMMIT;
```

Then `mkdir -p media/<tenant id>` and copy the logo and cover there.
Editing a tenant by SQL (colours, features…) is fine too; running servers pick it up within
`TENANT_CACHE_SECONDS`.

## Roles and permissions

Roles per tenant: **owner, manager, waiter, kitchen**; platform operators are super-admins
(`User.is_superadmin`, no tenant). Who may do what lives in one place, `app/core/permissions.py`
(the matrix is at the top of that file); endpoints declare `Depends(require(Perm.X))` and never
check role names. `app/tests/unit/test_permissions.py` has one test per matrix row and fails if a
route under `/api` has no policy.

- **Landing after sign-in:** owner/manager → `/{slug}/manager`, waiter → `/{slug}/waiter`,
  kitchen → `/{slug}/kitchen`, super-admin → `/admin`.
- **Managers** add and manage waiters and kitchen staff only; the last owner can't be demoted.
  Staff accounts are created in Admin → Stafi (email + password).
- **Pause ordering** per table or for the whole restaurant (`PUT /api/restaurant/ordering-paused`):
  guests get `409 ordering_paused`, the tablet keeps the basket.
- **Devices:** Admin → Tavolinat & QR → Pajisjet → a one-time 8-character code (10 minutes). On the
  tablet open `/{slug}/pair`. A kitchen display gets a long-lived device token and never logs out
  mid-shift; a table tablet gets its table's key. Unpairing signs the display out / rotates the key.
- **Super-admin:** `python scripts/create_superadmin.py ops@example.com`, then sign in at
  `/login` → `/admin`: the list of tenants (staff, orders, created) and a switch for `is_active`
  (asks before switching off; audited), **+ Add restaurant**, and each restaurant's look, logo,
  cover, language, currency, time zone and features (see "Adding a client").
  Platform tokens open no restaurant; restaurant tokens open no platform.

## Real-time and reliability

The rule: during a busy evening no order is lost or created twice, and every screen sees
every change it may see exactly once, in order – also after its connection drops.

**Event log.** Every live update is written to `events` in the same transaction as the change
(`app/services/events.py`), numbered per tenant (`tenants.event_seq`, bumped under the
row lock right before commit, so numbers follow commit order with no gaps). A failed request
leaves no event. After the commit the request publishes the log in order; a poller (every 2 s)
picks up anything a crashed request did not send. Events are pruned after
`EVENT_RETENTION_HOURS`.

**Groups.** A socket joins `staff[tenant][role]` or `tablets[tenant][table]`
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
(`UNIQUE (tenant_id, client_request_id)` settles the race). A key reused for another table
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
event, each with `request_id` (also the `X-Request-ID` response header), `tenant_id` and
`tenant` (slug).

Limits: the publisher is per process. With several server processes each still delivers its own
commits at once and the others' within the 2 s poll; nothing is lost.

## Guest app (tablet landscape, phone portrait)

One app at `/{slug}/t/{table}` for the restaurant's own tablets and for guests' phones via the
QR code. Screens: welcome (logo, name, intro, table number) → menu (category pills, cards with
photo, price and allergen tags, sold-out updated live) → dish (sizes = required choice, add-ons =
optional, quantity, kitchen notes such as "pa qepë") → review (note for the whole order) → order
tracker (Pranuar → Në përgatitje → Gati, live) → bill (receipt, split preview, rating).
"Thirr kamarierin" (one tap, tap again to cancel) and "Kërko llogarinë" are on every screen;
SQ/EN switch; "Powered by tablio" footer. Each of these disappears when its feature is off.

Layout ("Modern Editorial", see [Design](#design-modern-editorial)): the menu leads each category with
its featured dish – a large photo beside the category name set large – followed by rounded dish
cards. The order is a pill in the header that opens a side panel (landscape tablet) or a floating
bar (phone); adding a dish sends a small disc into it. Dishes without a photo show a drawn plate.

States: loading skeleton, empty menu / category, offline banner with orders queued on the device
(sent automatically, or "Dërgo tani"), refused order with the reason and "Provo sërish", and
"Momentalisht jo në dispozicion" when the tenant is switched off (every guest endpoint answers
`403 tenant_inactive`). Only screens at least 900 px wide go back to the welcome screen
after 2 idle minutes – a guest's phone stays where it is.

**Restaurant texts and theme** come from the tenant configuration (see
[Public configuration](#public-configuration)): logo, cover, accent, heading font and the guest
texts in `settings.guest` (`tagline`, `address`, `instagram`, and `{"sq": "…", "en": "…"}` for
`intro`, `about`, `hours`, `highlights`). All are optional; with no logo the tablet shows the
name's initials. Tablio sets the look (name, logo, colours, font) in the database or with the CLI;
restaurants see it read-only in Admin → Cilësimet and edit only their opening hours there.

Main buttons use the tenant's **primary** colour (text colour picked for contrast), small
highlights (counts, the called-waiter state) its **accent**, headings its **font**. Status colours
(slate new, amber preparing, sage ready, plum bill, terracotta waiter/late) are fixed and not
themeable.

**Contrast (WCAG AA).** Text on the accent is picked automatically: the platform ink `#16181A` or
white, whichever contrasts more. Some accents are too mid-tone for either; when the button text
would fall below 4.5:1, `add-tenant --accent` refuses it and names the nearest darker and lighter
shades that pass; `check-tenant` reports one set by SQL.

**Fonts** are self-hosted from `@fontsource` (OFL licence); no font CDN is used. Every screen loads
Fraunces (headings) and Manrope (text). A guest screen also loads its restaurant's heading font
(a separate chunk). Body text always stays Manrope.

**Image uploads.** `POST /api/media/item` (multipart field `file`):
- **Permissions:** dish photos only, with the menu permission. Logos and covers are not uploaded
  by restaurants.
- **Checks:** the server decodes the file, so only real JPEG, PNG or WebP images are accepted, at
  most 40 MP and 10 MB.
- **Processing:** it turns the image upright and strips metadata (EXIF/GPS). It then resizes it:
  dish 1200 px plus a 480 px copy that menu cards use via `srcset`.
  The result is saved as WebP.
- **Storage:** files go to `MEDIA_ROOT/<tenant_id>/<kind>/<random>.webp` and are served with
  a one-year immutable cache.
- **Allowed image links:** a logo, cover or dish photo may point to the tenant's own uploads or an
  `http(s)` address. Another restaurant's
  `/media/<id>/…` and other schemes get `422`.
- **Replaced images** stay on disk; clearing unused files is a separate, deliberate clean-up.

**Allergens.** `menu_items.allergens` holds codes from a fixed list (API `422` for anything else):
the EU 14 – `gluten crustaceans eggs fish peanuts soy dairy nuts celery mustard sesame sulphites
lupin molluscs` – and diet tags `gluten_free lactose_free vegetarian vegan spicy`. An empty list
means *not recorded*, and the guest app then shows nothing – never "allergen-free". Owners set
them in Admin → Menyja (the item editor).

## Design: Modern Editorial

Chosen in December 2026 from three directions (see git history for the comparison).
- **Palette** (`frontend/tailwind.config.js`): stone `#EDE8E1` background, sand `#D8CFC4` lines,
  `#F8F5F0` cards, warm ink `#26291F`, deep olive `#3F4A3A` for Tablio's own main actions. New
  tenants default to olive and Fraunces.
- **Type:** Fraunces for headings (italic for the large category and page names), Manrope for
  text; small uppercase labels with wide tracking (`label-caps`).
- **Shape and motion:** 24px cards (`rounded-card`), pill buttons, soft shadows (`shadow-soft`,
  `shadow-lift`), slow eased transitions (`ease-silk`, `animate-enter`, `animate-sheet-up`).
- **Guest app:** tenant-themed as described above.
- **Kitchen display:** its own dark palette (`kitchen-*`): warm near-black, sage = ready,
  amber = preparing, terracotta = late, slate = new.
- **Staff dashboards:** same palette and fonts but denser – 18px cards with hairlines and a barely
  visible shadow, cards that slide in, numbers that roll to new values (`CountUp`). Always
  Tablio's look, never the tenant's font or colours.
  - **Light and dark:** platform colours are CSS variables (`--t-*` in `src/index.css`, RGB
    channels so Tailwind opacity works). Staff shells add `.staff-dark` to `<html>` while mounted
    (`lib/staffTheme.ts`); the choice – light, dark or "si pajisja" (follow the device) – is kept in
    `localStorage`. The guest app never mounts a staff shell, so it is always light. Status pills
    use `status-*-tint` backgrounds with `status-*-deep` text, both defined for each mode; write
    no hex colours in staff code.
  - **Admin frame:** a sidebar that folds to thin line icons (remembered), and a top bar with the
    restaurant's logo, name and address, a live dot, notifications (new orders, guests calling,
    bills, food ready – from the live socket, with a toast for each), the theme switch and the
    person's menu.
- **Landing page** (`/`): a full-screen hero, serif headline and sections that fade in on scroll.
  The hero shows `frontend/public/landing/hero.jpg` when that file exists, else a drawn table.
  On a tenant's own subdomain `/` shows its cover photo, name and staff links.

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
- Phone first. Bottom tabs: **Tavolinat**, **Njoftimet** (badge), **Porositë**, **Profili**. A
  tablet in landscape shows notifications, floor and table side by side.
- **Floor plan by zone** (`GET /api/waiter/floor`), with zone chips to filter. Each tile shows the
  number, guests (or seats when free), time seated and a status glow: slate ordering, amber
  waiting, sage ready, plum bill, terracotta calling or late (waiting past the kitchen's red
  threshold). State precedence: calling > bill > ready > waiting > ordering > seated > free.
- My tables / all tables filter.
- **Notifications** (food ready, waiter called, water, bill): swipe right = **E mora**
  (`/requests/{id}/ack`, `/orders/{id}/pickup`; every other waiter sees who took it), swipe left =
  **Kryer**. Buttons do the same for keyboards and screen readers.
- New items on my tables chime, vibrate and show a badge (also in the tab title).
- **Porositë:** open orders on my tables, ready first, late ones flagged.
- **Table sheet** (bottom sheet on the phone): guests and time seated, guest requests, orders
  grouped by round with their notes, the total, and four big buttons:
  - **Shto porosi** – order on behalf of the guest (Idempotency-Key: a retry never doubles it)
  - **Shërbyer** – mark everything ready as served
  - **Zhvendos** – move / merge tables (`/tables/{id}/move`; the party size comes along)
  - **Mbyll** – choose cash/card and close (`/tables/{id}/close` records a `TabClosure`)
  - a free table asks how many guests sat down (`POST /tables/{id}/seat {"guests": n}`,
    stored in `tables.party_size`, cleared when the table is cleared or closed)
  - managers can also void, split and reassign
- **Profili:** shift card (tables served, average response to guest calls – from
  `GET /api/waiter/me/summary` `responses` / `avg_response_s` – sales, orders, items), theme,
  links, sign out.
- Shift summary from `GET /api/waiter/me/summary`.

**Manager panel** (owners and managers see the same pages) – `/{slug}/manager/…` (the former `/{slug}/admin/…` and `/menu-manager` redirect here, section kept). The only difference between the two roles: a manager adds waiters and kitchen staff, an owner can also add managers and owners.
Sections are shown by permission:

| Section | What | API |
|---|---|---|
| Përmbledhje | the month at a glance: revenue, orders, average and kitchen time against last month; revenue per day; best sellers with photos; busiest weekdays and the three best dates. The panel opens here | `GET /api/manager/reports?period=month` |
| Salla live | KPI strip (open tables, active orders, average ticket time vs target, today's revenue with a sparkline against the same weekday last week); mini floor map coloured by state (late tables glow); kitchen load per station against the target; staff on shift; hourly bars; **Kërkon vëmendje** – unanswered calls ("E mora"), late tickets ("Fillo"/"Gati") and sold-out dishes ("Rikthe"), each fixed in one click; quick actions: pause ordering, sold out, reassign tables | `GET /api/manager/live` |
| Menyja | dishes as photo cards; **drag and drop** to reorder categories and dishes (or the grip's arrow keys) – saved in one request, all or nothing; price and availability change on the card; a side panel edits photo, SQ/EN name and description, sizes, category, station, allergens and option groups; kitchen timers and stations | `/api/menu/…`, `PUT /api/menu/order`, `/api/restaurant/settings` |
| Tavolinat & QR | three views: **Lista** (zones, tables, QR, link copy, key rotation), **Plani i zonave** (zones as columns – drag a table into another zone, or pick it under the number; add zones there), **Kartat QR** (each printed card previewed); **Printo të gjitha QR** = PDF of cards with the restaurant's logo, name, table number and zone (A6 or 6 per A4); waiter assignment, devices | `/api/tables/…` |
| Porositë | order history: status chips, date / table / waiter filters; a row opens a side drawer with the items, total, timeline (created → preparing → ready → served) and kitchen time | `GET /api/orders/` |
| Stafi | people cards (role chip, tables, online now / last seen), filter by role; guest reviews; **Fto** adds a person at once (name, email, role) and shows a one-time password to copy – no email is sent | `/api/manager/staff` |
| Raportet | day / week / month or a chosen date range ("Datat", up to 366 days); revenue area chart with the previous period dashed; top dishes as photo cards; worst sellers; peak-hours heatmap; by waiter and station; CSV and PDF export of the same period | `GET /api/manager/reports`, `/reports/export` |
| Cilësimet | logo and name read-only (“Për ndryshime të pamjes, kontaktoni Tablio.”), languages, opening hours SQ/EN, ticket timers | `/api/restaurant/settings` |

Every admin screen has loading, empty, offline/error and no-access states.

**Option groups (modifiers).** `menu_items.option_groups` holds groups such as
`{"id": "side", "name": "Garnitura", "required": true, "max": 1, "options": [{"id": "fries", "name": "Patate", "price": 0}]}`
(`max` 0 means no limit). Guests and waiters send `option_ids`; the server checks required groups
and the maximum, and stores each choice with its group on the order line.

PDFs (reports, QR sheets) are generated on the server with **reportlab** (BSD licence, no external
service).

## Removed in the configuration-based model (December 2026)

Self-service sign-up and the onboarding wizard, invites, branches (each restaurant had one),
memberships (a user now belongs to one tenant), plans / trials / billing hooks, support access,
email sending, the sales demo (tour, role switcher, nightly reset) and every super-admin feature
except listing tenants and switching them on/off. The code is in git history before tag
`v8-before-config-tenancy`.

## Peshku i Pitë (tenant #1)

Its `tenants` row: slug `peshku-i-pite`, id `00000000-0000-4000-8000-000000000001`, ink `#183A3D`
primary, teal `#2F8C83` secondary, orange `#E9963F` accent, Outfit headings, logo and favicon
`/media/<id>/brand/logo-disc.png`, cover `/media/<id>/brand/tiles.jpg`, its guest texts in
`settings.guest`. The logo and dish photos ship in `backend/tenant_assets/peshku-i-pite/` and are
copied into its uploads at start (never overwriting what the owner uploaded).

| Who | URL | Login |
|---|---|---|
| Table tablet | `/peshku-i-pite/t/7?key=…` (open the printed link once – the key is remembered) | none |
| Kitchen display | `/peshku-i-pite/kitchen` | `kuzhina@example.com` |
| Waiter floor view | `/peshku-i-pite/waiter` | `kamarieri@example.com` |
| Manager panel | `/peshku-i-pite/manager` (old `/admin/…`, `/menu-manager` redirect) | `admin@example.com` (owner) |
| Pair a tablet | `/peshku-i-pite/pair` | code from Admin → Tavolinat & QR → Pajisjet |

Owners and managers can list or rotate tablet links via `GET /api/tables/tablets` and
`POST /api/tables/{id}/rotate-key`, or pair tablets with a code.

Items seeded with price `0` show "Çmimi së shpejti" and can't be ordered until a price is set.
"Today" on the admin screens and reports uses the tenant's own time zone (`tenants.time_zone`).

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
`0011` adds `restaurants.live_at`.
`0012` (configuration-based tenancy, **one-way – back up first**):
- deletes the sales demo (`tablio-demo`) and everything it owned, including its staff users;
- creates `tenants` and copies every restaurant into it **with the same id** (branding JSON → the
  columns; guest texts → `settings.guest`; a paused branch → `ordering_paused`; Peshku's
  `/brand/…` and `/menu/…` images → `/media/<id>/…`);
- renames `restaurant_id` → `tenant_id` everywhere, drops `branch_id`;
- gives `users` their `tenant_id`, role and last-seen from their membership (refuses if anyone
  works at two restaurants);
- drops `memberships`, `invites`, `support_sessions`, `branches`, `restaurants`.

It compares row counts before and after and aborts on any difference; the whole upgrade is one
transaction. There is no downgrade: restore the `pg_dump` taken before it.

## Deployment notes

Nothing is deployed yet; this is what a production install needs.

- **Images:** `backend/Dockerfile` (uvicorn) and `frontend/Dockerfile` (static build behind nginx,
  which proxies `/api`, `/ws` and `/media` to the backend). Keep WebSocket upgrades enabled on any
  load balancer in front, with an idle timeout above 60 s.
- **Database:** Postgres 16. Run `alembic upgrade head` before starting the new version (the
  backend container does it on start). Back up with `pg_dump` before every migration.
- **Must set:** `SECRET_KEY` (long random), `DATABASE_URL`, `CORS_ORIGINS`, `PUBLIC_APP_URL`;
  `APP_DOMAIN` if tenants get subdomains (and a wildcard DNS record / certificate). Leave
  `DEMO_MODE=false`.
- **Uploads:** `MEDIA_ROOT` must be a persistent volume (or shared disk when running several
  backend instances).
- **Several server processes:** each caches tenants for `TENANT_CACHE_SECONDS`; switching a
  tenant off reaches all of them within that time.
- **Super-admin:** `python scripts/create_superadmin.py ops@yourcompany.com` once.
- **Logs:** JSON lines on stdout (`LOG_FORMAT`). There is no dedicated health endpoint yet;
  `GET /docs` answers when the API is up.

## Pre-commit hooks
```bash
pip install pre-commit
pre-commit install
```
