"""Phase 5 – manager live board, reports with CSV / PDF export, tables & zones, QR cards."""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from httpx import AsyncClient

from app.models.menu import MenuCategory, MenuItem
from app.models.order import Order, OrderItem, OrderStatus
from app.models.service import TabClosure
from app.models.table import Table
from app.models.user import User
from app.services import reports as rep
from app.tests.conftest import TENANT_A, auth_for

TENANT_SLUG = TENANT_A.slug

OWNER = auth_for("u-owner", "owner")
ANA = auth_for("u-ana", "waiter")
KITCHEN = auth_for("u-kitchen", "kitchen")
NOW = datetime.now(timezone.utc)
# "Today" in the restaurant's time zone can be minutes old (just after midnight): keep today's
# orders inside it by scaling their ages to the time since local midnight.
_MIDNIGHT = datetime.now(ZoneInfo("Europe/Tirane")).replace(hour=0, minute=0, second=0, microsecond=0)
SPAN = min(timedelta(hours=1), (NOW - _MIDNIGHT) * 0.9)


def _order(
    oid, table, created, status=OrderStatus.SERVED, items=(("m-1", "Qebapa", 2, 6.0),), ready_after=None, session=None
):
    o = Order(
        id=oid,
        table_id=table,
        session_id=session or f"s-{oid}",
        status=status,
        waiter_id="u-ana",
        created_at=created,
        updated_at=created,
        ready_at=created + timedelta(minutes=ready_after) if ready_after else None,
    )
    for n, (mid, name, qty, price) in enumerate(items):
        o.items.append(
            OrderItem(
                id=f"{oid}-{n}", menu_item_id=mid, name=name, quantity=qty, unit_price=price, subtotal=qty * price
            )
        )
    return o


@pytest.fixture
async def place(db_session):
    db_session.add_all(
        [
            User(id="u-owner", email="o@x.com", hashed_password="x", role="owner", full_name="Vesa Gashi"),
            User(id="u-ana", email="a@x.com", hashed_password="x", role="waiter", full_name="Ana Berisha"),
            User(id="u-kitchen", email="k@x.com", hashed_password="x", role="kitchen"),
            MenuCategory(id="c", name="Zgara"),
        ]
    )
    await db_session.flush()
    db_session.add_all(
        [
            Table(id="t7", number=7, device_key="k7", session_id="s7", assigned_waiter_id="u-ana"),
            Table(id="t8", number=8, device_key="k8", session_id="s8"),
            MenuItem(id="m-1", category_id="c", name="Qebapa", price=6.0, image_url="/media/rest-a/item/q.webp"),
            MenuItem(id="m-2", category_id="c", name="Limonadë", price=2.5),
            MenuItem(id="m-3", category_id="c", name="Bërxollë", price=14.0),
        ]
    )
    await db_session.flush()
    db_session.add_all(
        [
            _order("o1", "t7", NOW - SPAN, ready_after=12),
            _order("o2", "t8", NOW - SPAN / 2, items=(("m-2", "Limonadë", 4, 2.5),), ready_after=6),
            _order("o3", "t7", NOW - SPAN / 12, status=OrderStatus.PENDING, session="s7"),
            _order("o4", "t8", NOW - SPAN / 3, status=OrderStatus.VOIDED),
            # same weekday last week, earlier in the day than now
            _order("o5", "t7", NOW - timedelta(days=7) - SPAN, items=(("m-1", "Qebapa", 1, 6.0),)),
        ]
    )
    await db_session.commit()


# --------------------------------------------------------------------------- pure numbers
def test_periods_are_calendar_week_and_month():
    from datetime import date

    assert rep.period_range("week", date(2026, 12, 3)) == (date(2026, 11, 30), date(2026, 12, 6))
    assert rep.period_range("month", date(2026, 2, 14)) == (date(2026, 2, 1), date(2026, 2, 28))
    assert rep.previous_range("month", date(2026, 3, 1), date(2026, 3, 31)) == (date(2026, 2, 1), date(2026, 2, 28))
    assert rep.previous_range("week", date(2026, 11, 30), date(2026, 12, 6)) == (date(2026, 11, 23), date(2026, 11, 29))


def test_totals_leave_out_voided_orders():
    orders = [
        _order("a", "t", NOW, ready_after=10),
        _order("b", "t", NOW, status=OrderStatus.VOIDED),
        _order("c", "t", NOW, ready_after=20),
    ]
    t = rep.totals(orders)
    assert (t.revenue, t.orders, t.avg_order, t.kitchen_min) == (24.0, 2, 12.0, 15.0)


# --------------------------------------------------------------------------- live board
@pytest.mark.asyncio
async def test_live_board_today_vs_last_week(client: AsyncClient, place):
    res = await client.get("/api/manager/live", headers=OWNER)
    assert res.status_code == 200, res.text
    b = res.json()
    # o1 + o2 + o3 (pending counts: it's on a tab); o4 voided; o5 is last week
    assert b["today"]["revenue"] == 34.0 and b["today"]["orders"] == 3
    assert b["last_week"]["revenue"] == 6.0
    assert b["today"]["kitchen_min"] == 9.0
    assert b["ticket_target_min"] == 15
    assert b["tables_total"] == 2 and b["active_orders"] == 1
    assert [w["order_id"] for w in b["longest_waiting"]] == ["o3"]
    assert {s["code"] for s in b["stations"]} >= {"kitchen", "bar"}
    assert {s["name"] for s in b["staff"]} == {"Vesa Gashi", "Ana Berisha", "k"}
    me = next(s for s in b["staff"] if s["id"] == "u-owner")
    assert me["online"] is True  # this very request counts as being on shift


@pytest.mark.asyncio
async def test_live_board_shows_the_latest_paid_table(client: AsyncClient, place, db_session):
    db_session.add(
        TabClosure(
            table_id="t7",
            session_id="s-o1",
            total=12.0,
            payment_method="card",
            seated_at=NOW - timedelta(minutes=40),
            closed_by="u-ana",
            closed_at=NOW,
        )
    )
    await db_session.commit()
    c = (await client.get("/api/manager/live", headers=OWNER)).json()["latest_closure"]
    assert (c["table_number"], c["total"], c["payment_method"], c["minutes"], c["by"]) == (
        7,
        12.0,
        "card",
        40,
        "Ana Berisha",
    )


@pytest.mark.asyncio
async def test_reports_need_the_reports_permission(client: AsyncClient, place):
    for path in ("/api/manager/live", "/api/manager/reports", "/api/manager/reports/export"):
        assert (await client.get(path, headers=ANA)).status_code == 403
        assert (await client.get(path, headers=KITCHEN)).status_code == 403


# --------------------------------------------------------------------------- reports
@pytest.mark.asyncio
async def test_week_report_ranks_items_and_fills_the_heatmap(client: AsyncClient, place):
    res = await client.get("/api/manager/reports?period=week", headers=OWNER)
    assert res.status_code == 200, res.text
    r = res.json()
    assert len(r["series"]) == 7
    assert r["best_sellers"][0]["name"] in ("Qebapa", "Limonadë")
    assert r["worst_sellers"][0]["name"] == "Bërxollë" and r["worst_sellers"][0]["quantity"] == 0
    assert sum(map(sum, r["heatmap"])) == r["totals"]["orders"]
    assert len(r["heatmap"]) == 7 and all(len(row) == 24 for row in r["heatmap"])


@pytest.mark.asyncio
async def test_day_report_is_by_hour_and_compares_with_the_day_before(client: AsyncClient, place):
    r = (await client.get("/api/manager/reports?period=day", headers=OWNER)).json()
    assert r["start"] == r["end"]
    assert all(len(p["label"]) == 2 for p in r["series"])  # hours
    assert r["previous"]["orders"] >= 0
    assert (await client.get("/api/manager/reports?period=year", headers=OWNER)).status_code == 422


@pytest.mark.asyncio
async def test_exports_csv_and_pdf(client: AsyncClient, place):
    res = await client.get("/api/manager/reports/export?format=csv&period=week", headers=OWNER)
    assert res.status_code == 200 and res.headers["content-type"].startswith("text/csv")
    assert "attachment" in res.headers["content-disposition"]
    lines = res.text.lstrip("﻿").splitlines()
    assert lines[0].startswith("order,date,time,table")
    voided = next(line for line in lines if line.startswith("o4"))
    assert voided.split(",")[7] == "0.00"
    res = await client.get("/api/manager/reports/export?format=pdf&period=month", headers=OWNER)
    assert res.status_code == 200 and res.content.startswith(b"%PDF")


@pytest.mark.asyncio
async def test_a_chosen_date_range_with_dish_photos(client: AsyncClient, place):
    today = datetime.now(ZoneInfo("Europe/Tirane")).date()
    start = (today - timedelta(days=7)).isoformat()
    url = f"/api/manager/reports?period=range&start={start}&end={today.isoformat()}"
    r = (await client.get(url, headers=OWNER)).json()
    assert (r["period"], r["start"], r["end"]) == ("range", start, today.isoformat())
    assert len(r["series"]) == 8  # one point per day
    assert r["totals"]["orders"] == 4  # o1, o2, o3 today and o5 a week ago (o4 voided)
    qebapa = next(i for i in r["best_sellers"] if i["name"] == "Qebapa")
    assert qebapa["image_url"] == "/media/rest-a/item/q.webp"
    # One day in a range is by hour, like "day"
    one = (await client.get(f"/api/manager/reports?period=range&start={start}&end={start}", headers=OWNER)).json()
    assert all(len(p["label"]) == 2 for p in one["series"])
    for bad in (
        "period=range",
        f"period=range&start={today.isoformat()}&end={start}",
        f"period=range&start={(today - timedelta(days=400)).isoformat()}&end={today.isoformat()}",
    ):
        assert (await client.get(f"/api/manager/reports?{bad}", headers=OWNER)).status_code == 422
    query = f"format=csv&period=range&start={start}&end={today.isoformat()}"
    res = await client.get(f"/api/manager/reports/export?{query}", headers=OWNER)
    assert res.status_code == 200 and f"{start}-{today.isoformat()}.csv" in res.headers["content-disposition"]


# --------------------------------------------------------------------------- tables, zones, QR
@pytest.mark.asyncio
async def test_zones_and_table_edits(client: AsyncClient, place):
    res = await client.post("/api/tables/zones", json={"name": "Tarraca"}, headers=OWNER)
    assert res.status_code == 201
    zone = res.json()["id"]
    assert (await client.post("/api/tables/zones", json={"name": "X"}, headers=ANA)).status_code == 403
    res = await client.patch("/api/tables/t8", json={"zone_id": zone, "seats": 6}, headers=OWNER)
    assert res.status_code == 200 and (res.json()["zone_id"], res.json()["seats"]) == (zone, 6)
    floor = {t["number"]: t for t in (await client.get("/api/waiter/floor", headers=ANA)).json()}
    assert floor[8]["zone_name"] == "Tarraca"
    assert (await client.patch("/api/tables/t8", json={"number": 7}, headers=OWNER)).status_code == 409
    assert (await client.patch("/api/tables/t8", json={"number": 18}, headers=OWNER)).json()["number"] == 18
    assert (await client.delete(f"/api/tables/zones/{zone}", headers=OWNER)).status_code == 204
    assert (await client.get("/api/tables/", headers=OWNER)).json()[0]["zone_id"] is None
    # A table with orders stays; a new, unused one can go
    assert (await client.delete("/api/tables/t7", headers=OWNER)).status_code == 409
    new = (await client.post("/api/tables/?number=30&seats=2", headers=OWNER)).json()
    assert (await client.delete(f"/api/tables/{new['id']}", headers=OWNER)).status_code == 204


@pytest.mark.asyncio
async def test_qr_codes_carry_the_table_link(client: AsyncClient, place):
    res = await client.get("/api/tables/t7/qr.svg?base=https://app.tablio.com", headers=OWNER)
    assert res.status_code == 200 and res.headers["content-type"].startswith("image/svg")
    assert "<svg" in res.text
    for bad in ("javascript:alert(1)", "https://x.com/evil path", "ftp://x.com"):
        assert (await client.get(f"/api/tables/t7/qr.svg?base={bad}", headers=OWNER)).status_code == 400
    for layout in ("a6", "sheet"):
        res = await client.get(f"/api/tables/qr.pdf?base=http://localhost:5173&layout={layout}", headers=OWNER)
        assert res.status_code == 200 and res.content.startswith(b"%PDF")
    res = await client.get("/api/tables/qr.pdf?base=http://localhost:5173&table_ids=t7,nope", headers=OWNER)
    assert res.status_code == 404
    assert (await client.get("/api/tables/qr.pdf?base=http://localhost:5173", headers=ANA)).status_code == 403


# --------------------------------------------------------------------------- S5: owner pages
@pytest.mark.asyncio
async def test_qr_cards_print_the_restaurants_logo(client: AsyncClient, place, db_session, tmp_path, monkeypatch):
    from PIL import Image

    from app.core.config import settings
    from app.core.tenant_resolver import cache
    from app.models.tenant import Tenant, Zone

    plain = await client.get("/api/tables/qr.pdf?base=http://localhost:5173&layout=a6", headers=OWNER)
    assert plain.status_code == 200 and b"/Subtype /Image" not in plain.content
    monkeypatch.setattr(settings, "MEDIA_ROOT", str(tmp_path))
    (tmp_path / "rest-a" / "brand").mkdir(parents=True)
    Image.new("RGB", (64, 64), (40, 60, 50)).save(tmp_path / "rest-a" / "brand" / "logo.png")
    tenant = await db_session.get(Tenant, "rest-a")
    tenant.logo_url = "/media/rest-a/brand/logo.png"
    db_session.add(Zone(id="z1", name="Tarraca"))
    await db_session.flush()
    (await db_session.get(Table, "t7")).zone_id = "z1"
    await db_session.commit()
    cache.invalidate()
    for layout in ("a6", "sheet"):
        res = await client.get(f"/api/tables/qr.pdf?base=http://localhost:5173&layout={layout}", headers=OWNER)
        assert res.status_code == 200 and b"/Subtype /Image" in res.content
    # A missing or foreign logo never stops the cards from printing
    tenant.logo_url = "/media/rest-a/brand/gone.png"
    await db_session.commit()
    cache.invalidate()
    res = await client.get("/api/tables/qr.pdf?base=http://localhost:5173", headers=OWNER)
    assert res.status_code == 200 and b"/Subtype /Image" not in res.content


def test_local_media_files_stay_inside_the_restaurants_folder(tmp_path, monkeypatch):
    from app.core.config import settings
    from app.services.media import local_file

    monkeypatch.setattr(settings, "MEDIA_ROOT", str(tmp_path))
    for tenant in ("rest-a", "rest-b"):
        (tmp_path / tenant / "brand").mkdir(parents=True)
        (tmp_path / tenant / "brand" / "logo.png").write_bytes(b"x")
    assert local_file("/media/rest-a/brand/logo.png", "rest-a") == (tmp_path / "rest-a/brand/logo.png").resolve()
    for url in ("/media/rest-b/brand/logo.png", "/media/rest-a/../rest-b/brand/logo.png", "https://x.com/l.png", "",
                "/media/rest-a/brand/none.png"):  # fmt: skip
        assert local_file(url, "rest-a") is None


@pytest.mark.asyncio
async def test_menu_reorders_in_one_go_or_not_at_all(client: AsyncClient, place, db_session):
    db_session.add(MenuCategory(id="c2", name="Pije", sort_order=1))
    await db_session.commit()
    body = {"categories": ["c2", "c"], "items": ["m-3", "m-1", "m-2"]}
    assert (await client.put("/api/menu/order", json=body, headers=OWNER)).status_code == 204
    menu = (await client.get(f"/api/guest/{TENANT_SLUG}/menu")).json()
    assert [c["id"] for c in menu] == ["c2", "c"]
    assert [i["id"] for i in menu[1]["items"]] == ["m-3", "m-1", "m-2"]
    # An unknown id or a duplicate changes nothing
    for bad, code in (({"items": ["m-1", "m-2", "nope"]}, 404), ({"categories": ["c", "c"]}, 400)):
        assert (await client.put("/api/menu/order", json=bad, headers=OWNER)).status_code == code
    menu = (await client.get(f"/api/guest/{TENANT_SLUG}/menu")).json()
    assert [i["id"] for i in menu[1]["items"]] == ["m-3", "m-1", "m-2"]
    assert (await client.put("/api/menu/order", json=body, headers=ANA)).status_code == 403
