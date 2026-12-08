"""Create (or promote) a Tablio platform super-admin.

    python scripts/create_superadmin.py ops@example.com            # asks for a password
    docker compose exec backend python scripts/create_superadmin.py ops@example.com

A super-admin belongs to no tenant and lands on /admin (the Tablio console): add
restaurants, set each one's look, logo and features, switch them on or off. An existing email
must not be a restaurant's staff member.
"""

import argparse
import asyncio
import getpass
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import select  # noqa: E402

from app.core.security import hash_password  # noqa: E402
from app.core.tenant import system_scope  # noqa: E402
from app.db.session import async_session  # noqa: E402
from app.models.user import User  # noqa: E402


class _system:
    """``system_scope()`` as an async-with partner (super-admins belong to no tenant)."""

    async def __aenter__(self):
        self._cm = system_scope()
        self._cm.__enter__()

    async def __aexit__(self, *exc):
        self._cm.__exit__(*exc)


async def main(email: str, name: str) -> None:
    email = email.lower()
    async with async_session() as db, _system():
        user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
        if user is not None and user.tenant_id is not None:
            sys.exit(f"{email} is staff of a restaurant – use another email for the platform")
        if user is None:
            password = getpass.getpass("Password (min. 12 characters): ")
            if len(password) < 12:
                sys.exit("Password too short")
            user = User(email=email, full_name=name, hashed_password=hash_password(password), role="")
            db.add(user)
        user.is_superadmin = True
        await db.commit()
    print(f"{email} is a platform super-admin")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("email")
    parser.add_argument("--name", default="Tablio")
    args = parser.parse_args()
    asyncio.run(main(args.email, args.name))
