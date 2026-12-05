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

End-to-end smoke test against a running server (guest orders → kitchen receives → status updates):

```bash
python backend/scripts/smoke_e2e.py --base http://localhost:8000 --slug peshku-i-pite --table 7 --key <device key>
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

### Adding a restaurant

Until onboarding (Phase 7) exists, from a Python shell:

```python
from app.core.tenant import TenantContext, system_scope, tenant_scope
# 1. with system_scope(): add Restaurant(name=…, slug=…, status="active") and flush
# 2. with tenant_scope(TenantContext(restaurant_id=r.id, slug=r.slug)): add Branch, tables,
#    menu, then User + Membership(user_id=…, role="admin")
```

## Peshku i Pitë (tenant #1)

| Who | URL | Login |
|---|---|---|
| Table tablet | `/peshku-i-pite/t/7?key=…` (open the printed link once – the key is remembered) | none |
| Kitchen display | `/peshku-i-pite/kitchen` | `kuzhina@example.com` |
| Waiter floor view | `/peshku-i-pite/waiter` | `kamarieri@example.com` |
| Manager board | `/peshku-i-pite/manager` | `admin@example.com` |
| Menu manager | `/peshku-i-pite/menu-manager` | `admin@example.com` |

Admins can list or rotate tablet links via `GET /api/tables/tablets` and `POST /api/tables/{id}/rotate-key`.

Items seeded with price `0` show "Çmimi së shpejti" and can't be ordered until a price is set.
"Today" on the manager board uses the restaurant's own time zone (`Restaurant.timezone`).

### Upgrading a database from before multi-tenancy

Databases created by the old app (tables made at startup, no Alembic history) need a one-time step.
**Back up first** (`pg_dump`), then:

```bash
alembic stamp 0004     # the old schema
alembic upgrade head   # 0005 adds tables the old migrations lacked; 0006 moves all data into peshku-i-pite
```

`0006` compares row counts of every table before and after and aborts on any difference. Its
downgrade is lossless while Peshku i Pitë is the only restaurant, and refuses otherwise.

## Pre-commit hooks
```bash
pip install pre-commit
pre-commit install
```
