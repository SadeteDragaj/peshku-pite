"""End-to-end smoke test against a running server: guest orders → kitchen receives → status updates.

Usage (server running, database seeded or migrated):
    python scripts/smoke_e2e.py --base http://localhost:8000 --slug peshku-i-pite --table 7 --key <device key> \
        --kitchen kuzhina@example.com --password ndrysho-kete

Also checks the pre-tenancy URLs (no slug) that tablets set up before multi-tenancy still use.

Exits non-zero on the first failure.
"""

import argparse
import asyncio
import json
import sys

import httpx
import websockets


async def next_event(ws, wanted: str, order_id: str, timeout: float = 5.0) -> dict:
    async def _wait():
        while True:
            evt = json.loads(await ws.recv())
            oid = evt.get("order_id") or (evt.get("order") or {}).get("id")
            if evt.get("event") == wanted and oid == order_id:
                return evt

    return await asyncio.wait_for(_wait(), timeout)


def check(ok: bool, msg: str) -> None:
    print(("  ok   " if ok else "  FAIL ") + msg)
    if not ok:
        sys.exit(1)


async def main(a) -> None:
    ws_base = a.base.replace("http", "ws", 1) + "/ws/orders"
    async with httpx.AsyncClient(base_url=a.base, timeout=10) as http:
        r = await http.post("/api/auth/login", json={"email": a.kitchen, "password": a.password})
        check(r.status_code == 200 and r.json().get("restaurant_slug") == a.slug, f"kitchen login into {a.slug}")
        staff = {"Authorization": f"Bearer {r.json()['access_token']}"}

        try:
            async with websockets.connect(ws_base) as anon:
                await asyncio.wait_for(anon.recv(), 2)
            check(False, "anonymous socket is rejected")
        except Exception:  # noqa: BLE001
            check(True, "anonymous socket is rejected")

        async with (
            websockets.connect(f"{ws_base}?token={staff['Authorization'][7:]}") as kitchen,
            websockets.connect(f"{ws_base}?slug={a.slug}&table={a.table}&key={a.key}") as tablet,
            websockets.connect(f"{ws_base}?table={a.table}&key={a.key}") as legacy_tablet,
        ):
            guest = f"/api/guest/{a.slug}"
            info = (await http.get(f"{guest}/restaurant")).json()
            check(info["slug"] == a.slug, f"restaurant info: {info['name']}")
            menu = (await http.get(f"{guest}/menu")).json()
            legacy_menu = (await http.get("/api/guest/menu")).json()
            check(menu == legacy_menu, "pre-tenancy /api/guest/menu serves the same menu")
            item = next(
                i
                for c in menu
                for i in c["items"]
                if i["available"] and (i["price"] > 0 or any(s["price"] > 0 for s in i.get("sizes", [])))
            )
            line = {"menu_item_id": item["id"], "quantity": 1}
            if item.get("sizes"):
                line["size"] = item["sizes"][0]["code"]

            r = await http.post(
                f"{guest}/tables/{a.table}/orders", json={"items": [line]}, headers={"X-Table-Key": a.key}
            )
            check(r.status_code == 201, f"guest order placed at table {a.table} ({item['name']})")
            order_id = r.json()["id"]

            evt = await next_event(kitchen, "order_created", order_id)
            check(evt["table_number"] == a.table, "kitchen received the order live")
            await next_event(tablet, "order_created", order_id)
            check(True, "tablet received its own order event")
            await next_event(legacy_tablet, "order_created", order_id)
            check(True, "pre-tenancy tablet socket (no slug) received it too")

            for st in ("preparing", "ready"):
                r = await http.patch(f"/api/orders/{order_id}/status", json={"status": st}, headers=staff)
                check(r.status_code == 200, f"kitchen set status → {st}")
                evt = await next_event(tablet, "order_status_changed", order_id)
                check(evt["new_status"] == st, f"tablet saw status {st}")

            r = await http.get(f"/api/guest/tables/{a.table}/tab", headers={"X-Table-Key": a.key})  # legacy path
            check(any(o["id"] == order_id and o["status"] == "ready" for o in r.json()["orders"]), "order on the tab")
    print("SMOKE OK")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--base", default="http://localhost:8000")
    p.add_argument("--slug", default="peshku-i-pite")
    p.add_argument("--table", type=int, default=7)
    p.add_argument("--key", required=True)
    p.add_argument("--kitchen", default="kuzhina@example.com")
    p.add_argument("--password", default="ndrysho-kete")
    asyncio.run(main(p.parse_args()))
