"""Staff of the current tenant.

``User`` is tenant-owned, so ``select(User)`` and ``db.get(User, …)`` only ever see this
tenant's staff (the central filter). These helpers are the usual way in.
"""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User


def staff_name(user: User) -> str:
    return user.full_name or user.email.split("@")[0]


async def members(db: AsyncSession, roles: tuple[str, ...] | None = None, active_only: bool = False) -> list[User]:
    query = select(User).order_by(User.created_at)
    if roles:
        query = query.where(User.role.in_(roles))
    if active_only:
        query = query.where(User.active.is_(True))
    return list((await db.execute(query)).scalars().all())


async def member(db: AsyncSession, user_id: str) -> User | None:
    """The staff member *user_id* of this tenant, or None."""
    return await db.get(User, user_id)


async def names(db: AsyncSession) -> dict[str, str]:
    """user id → display name, for everyone who works (or worked) here."""
    return {u.id: staff_name(u) for u in await members(db)}
