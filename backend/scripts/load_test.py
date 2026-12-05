"""Load test: a busy evening must not lose or duplicate a single order.

Creates a scratch database (default ``tablio_load``, dropped and re-created, never anything
else), migrates it, seeds one restaurant, starts a real server (uvicorn, with its publisher)
and then, at the same time:

* every table tablet places orders, each with its own Idempotency-Key, and misbehaves the way
  real tablets do: double taps (the same order sent 2–3 times at once), responses lost to a
  timeout (sent again until an answer comes), retries after errors;
* several kitchen displays read the live feed and keep losing their connection: they reconnect
  with ``last_seq`` like the real screens; one of them also moves orders to "preparing".

Afterwards it checks, and exits non-zero if any check fails:

* the database holds exactly one order per idempotency key – none lost, none duplicated;
* every answer for a key named the same order;
* every kitchen display shows every order and saw every event at most once, in sequence order,
  with no gaps; a display that was away too long (more than EVENT_REPLAY_LIMIT events) gets
  ``resync_required`` and reloads the order list, like the real one — counted and reported.

Usage (Postgres from docker-compose.tablio on 55432):
    .venv/bin/python scripts/load_test.py --pg postgresql+asyncpg://postgres:postgres@localhost:55432
    .venv/bin/python scripts/load_test.py --tables 60 --orders 20 --kitchens 4
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import random
import secrets
import socket
import subprocess
import sys
import time
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import httpx
import websockets

BACKEND = Path(__file__).resolve().parent.parent
SLUG = "load-test"
RID = "11111111-1111-4111-8111-111111111111"
BRANCH = "22222222-2222-4222-8222-222222222222"


# --------------------------------------------------------------------------- setup
def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


async def create_database(pg: str, name: str) -> str:
    if not name.startswith("tablio_load"):
        sys.exit("refusing: the scratch database name must start with 'tablio_load'")
    import asyncpg

    dsn = pg.replace("postgresql+asyncpg", "postgresql")
    conn = await asyncpg.connect(f"{dsn}/postgres")
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await conn.execute(f'CREATE DATABASE "{name}"')
    finally:
        await conn.close()
    return f"{pg}/{name}"


async def drop_database(pg: str, name: str) -> None:
    import asyncpg

    conn = await asyncpg.connect(f"{pg.replace('postgresql+asyncpg', 'postgresql')}/postgres")
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
    finally:
        await conn.close()


def migrate(env: dict) -> None:
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=BACKEND, env=env, check=True)


async def seed(url: str, tables: int) -> dict[int, str]:
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.core.security import hash_password
    from app.core.tenant import TenantContext, system_scope
    from app.models.menu import MenuCategory, MenuItem
    from app.models.table import Table
    from app.models.tenant import Branch, Membership, Restaurant
    from app.models.user import User

    engine = create_async_engine(url)
    keys = {n: secrets.token_hex(8) for n in range(1, tables + 1)}
    async with async_sessionmaker(engine, expire_on_commit=False)() as db:
        with system_scope():
            db.add(Restaurant(id=RID, name="Load Test", slug=SLUG, status="active"))
            await db.flush()
            db.add(Branch(id=BRANCH, restaurant_id=RID, name="Main", slug="main"))
            await db.flush()
            password = hash_password(secrets.token_hex(8))
            db.add(User(id="u-kitchen", email="kitchen@load.test", hashed_password=password, role="kitchen"))
            await db.flush()
            db.add(Membership(user_id="u-kitchen", role="kitchen", restaurant_id=RID))
            await db.commit()
        db.info["tenant"] = TenantContext(restaurant_id=RID, slug=SLUG, timezone="UTC", default_branch_id=BRANCH)
        db.add(MenuCategory(id="c-1", name="Peshk"))
        await db.flush()
        db.add_all(
            [
                MenuItem(id="m-1", category_id="c-1", name="Levrek", price=12.0),
                MenuItem(id="m-2", category_id="c-1", name="Koc", price=10.5),
            ]
        )
        db.add_all([Table(number=n, seats=4, device_key=key) for n, key in keys.items()])
        await db.commit()
    await engine.dispose()
    return keys


def start_server(env: dict, port: int) -> subprocess.Popen:
    log = open(BACKEND / "load_test_server.log", "w")  # noqa: SIM115 – lives as long as the server
    return subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=BACKEND,
        env=env,
        stdout=log,
        stderr=subprocess.STDOUT,
    )


async def wait_ready(base: str) -> None:
    async with httpx.AsyncClient(base_url=base) as http:
        for _ in range(100):
            try:
                if (await http.get(f"/api/guest/{SLUG}/restaurant")).status_code == 200:
                    return
            except httpx.TransportError:
                pass
            await asyncio.sleep(0.2)
    sys.exit("server did not come up (see load_test_server.log)")


# --------------------------------------------------------------------------- tablets
@dataclass
class Ledger:
    answers: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))  # key → order ids
    sends: int = 0
    duplicates: int = 0
    lost: int = 0
    errors: Counter = field(default_factory=Counter)


async def tablet(base: str, number: int, key: str, orders: int, ledger: Ledger, rnd: random.Random) -> None:
    url = f"/api/guest/{SLUG}/tables/{number}/orders"
    async with (
        httpx.AsyncClient(base_url=base, timeout=10) as http,
        httpx.AsyncClient(base_url=base, timeout=0.005) as hasty,
    ):

        async def send(client: httpx.AsyncClient, idem: str, body: dict) -> str | None:
            ledger.sends += 1
            try:
                res = await client.post(url, json=body, headers={"X-Table-Key": key, "Idempotency-Key": idem})
            except httpx.TimeoutException:
                ledger.lost += 1  # the order may or may not have gone through: the tablet can't know
                return None
            except httpx.TransportError as e:
                ledger.errors[type(e).__name__] += 1
                return None
            if res.status_code in (200, 201):
                ledger.answers[idem].add(res.json()["id"])
                return res.json()["id"]
            ledger.errors[f"HTTP {res.status_code}"] += 1
            return None

        for _ in range(orders):
            idem = f"lt-{number}-{uuid.uuid4().hex[:16]}"
            body = {"items": [{"menu_item_id": rnd.choice(["m-1", "m-2"]), "quantity": rnd.randint(1, 3)}]}
            roll = rnd.random()
            if roll < 0.25:  # double / triple tap
                n = rnd.randint(2, 3)
                ledger.duplicates += n - 1
                await asyncio.gather(*(send(http, idem, body) for _ in range(n)))
            elif roll < 0.45:  # the answer is lost on the way back
                await send(hasty, idem, body)
            # Like the offline queue: keep sending the same key until there is an answer
            delay = 0.05
            while not ledger.answers.get(idem):
                if await send(http, idem, body) is None:
                    await asyncio.sleep(delay)
                    delay = min(delay * 2, 1.0)
            await asyncio.sleep(rnd.uniform(0, 0.05))


# --------------------------------------------------------------------------- kitchens
@dataclass
class Kitchen:
    name: str
    seqs: list[int] = field(default_factory=list)
    created: Counter = field(default_factory=Counter)  # order id → times order_created arrived
    reloaded: set[str] = field(default_factory=set)  # orders known from a reload after resync
    reconnects: int = 0
    resyncs: int = 0
    last_seq: int | None = None


async def reload_orders(http: httpx.AsyncClient) -> set[str]:
    """What the KDS does on resync_required: fetch the order list again."""
    ids, page = set(), 1
    while True:
        res = (await http.get("/api/orders/", params={"page": page, "page_size": 100})).json()
        ids |= {o["id"] for o in res["items"]}
        if len(res["items"]) < 100:
            return ids
        page += 1


async def kitchen(
    ws_base: str, base: str, token: str, k: Kitchen, stop: asyncio.Event, rnd: random.Random, calm: asyncio.Event
) -> None:
    pending: set[asyncio.Task] = set()
    async with httpx.AsyncClient(base_url=base, timeout=10, headers={"Authorization": f"Bearer {token}"}) as http:

        async def move_on(oid: str) -> None:
            # Tapped twice now and then: must be a no-op
            for _ in range(rnd.choice([1, 1, 2])):
                await http.patch(f"/api/orders/{oid}/status", json={"status": "preparing"})

        while True:
            url = f"{ws_base}?token={token}" + (f"&last_seq={k.last_seq}" if k.last_seq is not None else "")
            # While the tablets are busy, the connection drops every 0.1–1.5 s
            lifetime = rnd.uniform(0.1, 1.5) if not calm.is_set() else None
            try:
                # Like a browser: always reading (no back-pressure), quick close
                async with websockets.connect(url, open_timeout=5, close_timeout=1, max_queue=None) as ws:
                    deadline = time.monotonic() + lifetime if lifetime else None
                    while not stop.is_set():
                        timeout = 0.2 if deadline is None else deadline - time.monotonic()
                        if timeout <= 0:
                            break  # Wi-Fi drops
                        try:
                            msg = json.loads(await asyncio.wait_for(ws.recv(), timeout))
                        except asyncio.TimeoutError:
                            continue
                        event = msg.get("event")
                        if event == "hello":
                            if k.last_seq is None:
                                k.last_seq = msg["seq"]
                        elif event == "resync_required":
                            k.resyncs += 1
                            k.reloaded |= await reload_orders(http)
                            k.last_seq = msg["seq"]
                        elif "seq" in msg:
                            k.seqs.append(msg["seq"])
                            k.last_seq = msg["seq"]
                            if event == "order_created":
                                oid = msg["order"]["id"]
                                k.created[oid] += 1
                                if k.name == "kitchen-1" and rnd.random() < 0.5:
                                    task = asyncio.create_task(move_on(oid))
                                    pending.add(task)
                                    task.add_done_callback(pending.discard)
            except (OSError, websockets.WebSocketException, asyncio.TimeoutError):
                pass
            if stop.is_set():
                await asyncio.gather(*pending, return_exceptions=True)
                return
            k.reconnects += 1
            await asyncio.sleep(rnd.uniform(0, 0.3))


# --------------------------------------------------------------------------- checks
async def database_state(url: str) -> tuple[list[tuple[str, str | None]], int]:
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import create_async_engine

    engine = create_async_engine(url)
    async with engine.connect() as conn:
        orders = [tuple(r) for r in (await conn.execute(text("SELECT id, client_request_id FROM orders"))).all()]
        seq = (await conn.execute(text("SELECT event_seq FROM restaurants WHERE id = :r"), {"r": RID})).scalar_one()
    await engine.dispose()
    return orders, seq


async def main(a) -> int:
    rnd = random.Random(a.seed)
    url = await create_database(a.pg, a.db)
    secret = secrets.token_urlsafe(32)
    env = {**os.environ, "DATABASE_URL": url, "SECRET_KEY": secret, "DEMO_MODE": "false"}
    env["LOG_LEVEL"] = os.environ.get("LOAD_LOG_LEVEL", "WARNING")
    os.environ.update({"DATABASE_URL": url, "SECRET_KEY": secret})
    sys.path.insert(0, str(BACKEND))
    print(f"scratch database {a.db}: migrating and seeding {a.tables} tables")
    migrate(env)
    keys = await seed(url, a.tables)

    from app.core.security import create_access_token

    token = create_access_token({"sub": "u-kitchen", "role": "kitchen", "rid": RID, "rs": SLUG})
    port = free_port()
    base, ws_base = f"http://127.0.0.1:{port}", f"ws://127.0.0.1:{port}/ws/orders"
    server = start_server(env, port)
    ok = True
    try:
        await wait_ready(base)
        print(f"server up on {base}; {a.tables} tablets × {a.orders} orders, {a.kitchens} flaky kitchen displays")
        stop, calm = asyncio.Event(), asyncio.Event()
        kitchens = [Kitchen(f"kitchen-{i + 1}") for i in range(a.kitchens)]
        k_tasks = [
            asyncio.create_task(kitchen(ws_base, base, token, k, stop, random.Random(rnd.random()), calm))
            for k in kitchens
        ]
        await asyncio.sleep(0.5)
        ledger = Ledger()
        started = time.monotonic()
        await asyncio.gather(
            *(tablet(base, n, key, a.orders, ledger, random.Random(rnd.random())) for n, key in keys.items())
        )
        elapsed = time.monotonic() - started
        calm.set()  # connections stay up from now on: every display must catch up
        orders, final_seq = await database_state(url)
        for _ in range(150):
            # kitchen-1's last status updates may still add events: re-read the target
            _, final_seq = await database_state(url)
            if all(k.last_seq == final_seq for k in kitchens):
                break
            await asyncio.sleep(0.2)
        stop.set()
        await asyncio.gather(*k_tasks)
        _, final_seq = await database_state(url)

        # ---- report
        expected = len(keys) * a.orders
        by_key = Counter(key for _, key in orders)
        print(
            f"\n{ledger.sends} requests in {elapsed:.1f}s ({ledger.sends / elapsed:.0f}/s): "
            f"{ledger.duplicates} duplicate taps, {ledger.lost} lost responses, errors {dict(ledger.errors) or 'none'}"
        )

        def check(cond: bool, msg: str) -> None:
            nonlocal ok
            ok &= cond
            print(("  ok    " if cond else "  FAIL  ") + msg)

        check(len(ledger.answers) == expected, f"every tablet order answered: {len(ledger.answers)}/{expected}")
        check(len(orders) == expected, f"orders in database: {len(orders)} (expected {expected})")
        check(all(n == 1 for n in by_key.values()), "no idempotency key has more than one order")
        check(None not in by_key, "every order carries its key")
        check(all(len(ids) == 1 for ids in ledger.answers.values()), "every answer for a key names the same order")
        db_ids = {oid for oid, _ in orders}
        check({next(iter(v)) for v in ledger.answers.values()} == db_ids, "the orders tablets were told = the database")
        for k in kitchens:
            dupes = [q for q, n in Counter(k.seqs).items() if n > 1]
            ordered = all(y > x for x, y in zip(k.seqs, k.seqs[1:]))
            # Between resyncs the feed has no holes
            gaps = sum(1 for x, y in zip(k.seqs, k.seqs[1:]) if y != x + 1)
            missing = db_ids - set(k.created) - k.reloaded
            twice = [o for o, n in k.created.items() if n > 1]
            check(
                not dupes and ordered and gaps <= k.resyncs and k.last_seq == final_seq,
                f"{k.name}: {len(k.seqs)} events up to seq {k.last_seq}/{final_seq}, {k.reconnects} reconnects, "
                f"{k.resyncs} resyncs (reloads), duplicates {len(dupes)}, in order {ordered}, gaps {gaps}",
            )
            check(
                not missing and not twice,
                f"{k.name}: shows all {len(db_ids) - len(missing)}/{len(db_ids)} orders "
                f"({len(k.created)} live, {len(k.reloaded - set(k.created))} via reload), none twice",
            )
    finally:
        server.terminate()
        server.wait(10)
        if not a.keep:
            await drop_database(a.pg, a.db)
    print("\nPASS" if ok else "\nFAIL (server log: load_test_server.log)")
    return 0 if ok else 1


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--pg", default="postgresql+asyncpg://postgres:postgres@localhost:55432", help="server, no db name")
    p.add_argument("--db", default="tablio_load", help="scratch database (dropped and re-created)")
    p.add_argument("--tables", type=int, default=40)
    p.add_argument("--orders", type=int, default=15, help="orders per tablet")
    p.add_argument("--kitchens", type=int, default=3)
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--keep", action="store_true", help="keep the scratch database afterwards")
    sys.exit(asyncio.run(main(p.parse_args())))
