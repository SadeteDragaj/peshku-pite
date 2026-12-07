"""Support sessions as the super-admin console and the owner's Subscription page show them."""

from datetime import datetime, timezone

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.tenant import SupportSession
from app.models.user import User


class SupportRead(BaseModel):
    id: str
    admin_email: str
    reason: str
    started_at: datetime
    expires_at: datetime
    ended_at: datetime | None
    owners_notified: bool
    active: bool


def _utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def support_read(s: SupportSession, emails: dict[str, str]) -> SupportRead:
    return SupportRead(
        id=s.id,
        admin_email=emails.get(s.admin_id, ""),
        reason=s.reason,
        started_at=s.started_at,
        expires_at=s.expires_at,
        ended_at=s.ended_at,
        owners_notified=s.owners_notified,
        active=s.ended_at is None and _utc(s.expires_at) > datetime.now(timezone.utc),
    )


async def support_emails(db: AsyncSession, ids: set[str]) -> dict[str, str]:
    """Admins' emails by user id (users are global, not tenant rows)."""
    if not ids:
        return {}
    return dict((await db.execute(select(User.id, User.email).where(User.id.in_(ids)))).all())
