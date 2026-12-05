"""Record real-time events with the change they describe, publish them after commit.

    events.record(db, {"event": "order_created", ...})   # any time before committing
    await events.commit_and_publish(db)                   # instead of db.commit()

At commit time each recorded event gets the restaurant's next sequence number (taken under
the restaurant row lock, which is the last lock the transaction takes) and is written to the
``events`` table in the same transaction. Only after the commit succeeds are they published,
reading the log in sequence order. So an event is never sent for a change that
didn't happen, never lost for one that did, and every screen sees events in commit order.
"""

import logging
from datetime import datetime, timezone

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.tenant import require_tenant
from app.models.event import Event
from app.models.tenant import Restaurant

_PENDING = "pending_events"
log = logging.getLogger("tablio.realtime")


def event_table_id(message: dict) -> str | None:
    for source in (message, message.get("order") or {}, message.get("request") or {}):
        if source.get("table_id"):
            return source["table_id"]
    return None


def event_branch_id(message: dict) -> str | None:
    for source in (message, message.get("order") or {}, message.get("request") or {}):
        if source.get("branch_id"):
            return source["branch_id"]
    return None


def record(db: AsyncSession, message: dict) -> None:
    """Queue *message* to be logged and published with the session's next commit."""
    db.info.setdefault(_PENDING, []).append(message)


def discard(db: AsyncSession) -> None:
    """Forget recorded events (the transaction was rolled back)."""
    db.info.pop(_PENDING, None)


async def commit_and_publish(db: AsyncSession) -> list[Event]:
    """Commit; the recorded events are numbered and logged in the same transaction."""
    pending: list[dict] = db.info.pop(_PENDING, [])
    logged: list[Event] = []
    if pending:
        ctx = require_tenant()
        bump = (
            update(Restaurant)
            .where(Restaurant.id == ctx.restaurant_id)
            .values(event_seq=Restaurant.event_seq + len(pending))
            .returning(Restaurant.event_seq)
            .execution_options(synchronize_session=False)
        )
        last = (await db.execute(bump)).scalar_one()
        now = datetime.now(timezone.utc)
        for offset, message in enumerate(pending):
            logged.append(
                Event(
                    seq=last - len(pending) + 1 + offset,
                    type=message["event"],
                    branch_id=event_branch_id(message),
                    table_id=event_table_id(message),
                    payload=message,
                    created_at=now,
                )
            )
        db.add_all(logged)
    try:
        await db.commit()
    except Exception:
        db.info.pop(_PENDING, None)
        raise
    if logged:
        from app.api.ws import manager  # the publisher lives with the sockets

        rid = logged[0].restaurant_id
        manager.notify(rid, logged[0].seq)
        try:
            await manager.publish_pending(rid)
        except Exception:  # noqa: BLE001 – committed is committed; the poller sends it
            log.exception("publish after commit failed", extra={"restaurant_id": rid})
    return logged
