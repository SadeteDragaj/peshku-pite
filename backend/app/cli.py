"""Tenant administration from the shell.

    python -m app.cli add-tenant --slug kafe-terra --name "Kafe Terra" --primary "#7A3E2B" \\
        --owner-email owner@kafeterra.al [--owner-name "Arta"] [--subdomain kafeterra] \\
        [--secondary "#…"] [--accent "#…"] [--font fraunces] [--language sq] [--currency EUR] \\
        [--timezone Europe/Tirane] [--feature inventory=on --feature ratings=off]
    python -m app.cli set-active kafe-terra off
    python -m app.cli check-tenant kafe-terra
    python -m app.cli sync-assets

``add-tenant`` inserts the ``tenants`` row, creates the owner with a temporary password (printed
once – they change it after signing in) and the uploads folder ``MEDIA_ROOT/<tenant id>/`` for
the logo. In Docker: ``docker compose exec backend python -m app.cli add-tenant …``.
"""

from __future__ import annotations

import argparse
import asyncio
import re
import secrets
import shutil
import sys
from pathlib import Path

from sqlalchemy import select

import app.models  # noqa: F401  (every model registered)
from app.core.config import settings
from app.core.security import Role, hash_password
from app.core.tenant import system_scope, tenant_scope
from app.core.tenant_config import FEATURE_KEYS, Features, TenantSettings, read_features, read_settings
from app.core.tenant_resolver import TenantRef
from app.db.session import async_session
from app.models.tenant import RESERVED_SLUGS, Tenant
from app.models.user import User
from app.services import theme

SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$")
HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
ASSETS = Path(__file__).resolve().parent.parent / "tenant_assets"  # backend/tenant_assets/<slug>/…


class CliError(Exception):
    pass


def _color(value: str | None, name: str) -> str | None:
    if value is None:
        return None
    if not HEX_RE.match(value):
        raise CliError(f"--{name} must look like #1A2B3C")
    return value.upper()


def _features(pairs: list[str]) -> dict[str, bool]:
    out = Features().model_dump()
    for pair in pairs:
        key, _, value = pair.partition("=")
        if key not in FEATURE_KEYS or value not in ("on", "off"):
            raise CliError(f"--feature takes name=on|off with name one of: {', '.join(FEATURE_KEYS)}")
        out[key] = value == "on"
    return out


def media_dir(tenant_id: str) -> Path:
    return Path(settings.MEDIA_ROOT) / tenant_id


def copy_assets(slug: str, tenant_id: str) -> int:
    """Copy ``tenant_assets/<slug>/`` into the tenant's uploads folder; never overwrites."""
    source = ASSETS / slug
    if not source.is_dir():
        return 0
    copied = 0
    for path in source.rglob("*"):
        if path.is_file():
            target = media_dir(tenant_id) / path.relative_to(source)
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, target)
                copied += 1
    return copied


async def sync_all_assets(session_factory=async_session) -> int:
    """Every tenant with a ``tenant_assets/<slug>/`` folder gets its files (startup, and the CLI)."""
    if not ASSETS.is_dir():
        return 0
    async with session_factory() as db:
        with system_scope():
            rows = (await db.execute(select(Tenant.slug, Tenant.id))).all()
    return sum(copy_assets(slug, tid) for slug, tid in rows)


async def add_tenant(args: argparse.Namespace) -> None:
    slug = args.slug.strip().lower()
    if not SLUG_RE.match(slug) or slug in RESERVED_SLUGS:
        raise CliError("--slug: 3–63 lowercase letters, digits and dashes, not a reserved word")
    font = args.font or theme.DEFAULT_FONT
    if font not in theme.FONTS:
        raise CliError(f"--font must be one of: {', '.join(theme.FONTS)}")
    accent = _color(args.accent, "accent") or theme.DEFAULT_ACCENT
    try:
        theme.check_accent(accent)
    except ValueError as e:
        raise CliError(f"--accent: {e}") from e
    email = args.owner_email.strip().lower()
    password = secrets.token_urlsafe(9)

    async with async_session() as db:
        with system_scope():
            if (await db.execute(select(Tenant.id).where(Tenant.slug == slug))).first():
                raise CliError(f"a tenant with slug {slug!r} already exists")
            if (
                args.subdomain
                and (await db.execute(select(Tenant.id).where(Tenant.subdomain == args.subdomain))).first()
            ):
                raise CliError(f"subdomain {args.subdomain!r} is taken")
            if (await db.execute(select(User.id).where(User.email == email))).first():
                raise CliError(f"{email} already has an account")
            tenant = Tenant(
                slug=slug,
                name=args.name.strip(),
                subdomain=args.subdomain or None,
                primary_color=_color(args.primary, "primary") or "#3F4A3A",
                secondary_color=_color(args.secondary, "secondary") or "#6B665D",
                accent_color=accent,
                font_family=font,
                default_language=args.language,
                currency=args.currency.upper(),
                time_zone=args.timezone,
                features=_features(args.feature or []),
                settings=TenantSettings().model_dump(),
            )
            db.add(tenant)
            await db.flush()
        ref = TenantRef(tenant.id, tenant.slug, tenant.name, True, tenant.time_zone, tenant.subdomain)
        with tenant_scope(ref.context()):
            db.add(
                User(
                    email=email,
                    full_name=(args.owner_name or "").strip(),
                    hashed_password=hash_password(password),
                    role=Role.OWNER,
                )
            )
            await db.commit()

    media_dir(tenant.id).mkdir(parents=True, exist_ok=True)
    copied = copy_assets(slug, tenant.id)
    print(f"Tenant created: {tenant.name} ({slug})  id {tenant.id}")
    print(f"  Guest / staff URLs:  {settings.PUBLIC_APP_URL}/{slug}/…")
    print(
        f"  Uploads folder:      {media_dir(tenant.id)}  (logo → /media/{tenant.id}/<file>)"
        + (f", {copied} files copied" if copied else "")
    )
    print(f"  Owner:               {email}")
    print(f"  Temporary password:  {password}   ← shown once; ask them to change it")


async def set_active(args: argparse.Namespace) -> None:
    async with async_session() as db:
        with system_scope():
            tenant = (await db.execute(select(Tenant).where(Tenant.slug == args.slug))).scalar_one_or_none()
            if tenant is None:
                raise CliError(f"no tenant {args.slug!r}")
            tenant.is_active = args.state == "on"
            await db.commit()
    state = "active" if args.state == "on" else "inactive"
    print(f"{args.slug}: {state} (running servers notice within {settings.TENANT_CACHE_SECONDS // 60} min)")


async def check_tenant(args: argparse.Namespace) -> None:
    """Report problems in a tenant's hand-edited configuration."""
    async with async_session() as db:
        with system_scope():
            tenant = (await db.execute(select(Tenant).where(Tenant.slug == args.slug))).scalar_one_or_none()
    if tenant is None:
        raise CliError(f"no tenant {args.slug!r}")
    problems = []
    for name in ("primary_color", "secondary_color", "accent_color"):
        if not HEX_RE.match(getattr(tenant, name) or ""):
            problems.append(f"{name} is not #RRGGBB")
    if tenant.font_family not in theme.FONTS:
        problems.append(f"font_family {tenant.font_family!r} unknown – using {theme.DEFAULT_FONT}")
    unknown = set(tenant.features or {}) - set(FEATURE_KEYS)
    if unknown:
        problems.append(f"unknown features (ignored): {', '.join(sorted(unknown))}")
    try:
        Features.model_validate(tenant.features or {})
    except ValueError as e:
        problems.append(f"features unreadable – defaults used: {e}")
    try:
        TenantSettings.model_validate(
            {k: v for k, v in (tenant.settings or {}).items() if k in TenantSettings.model_fields}
        )
    except ValueError as e:
        problems.append(f"settings unreadable – defaults used: {e}")
    print(f"{tenant.name} ({tenant.slug}) active={tenant.is_active}")
    print("  features:", read_features(tenant.features).model_dump())
    print("  settings:", {k: v for k, v in read_settings(tenant.settings).model_dump().items() if k != "guest"})
    print("\n".join(f"  ! {p}" for p in problems) or "  OK")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="command", required=True)

    add = sub.add_parser("add-tenant", help="create a tenant and its owner")
    add.add_argument("--slug", required=True)
    add.add_argument("--name", required=True)
    add.add_argument("--owner-email", required=True)
    add.add_argument("--owner-name", default="")
    add.add_argument("--subdomain")
    add.add_argument("--primary")
    add.add_argument("--secondary")
    add.add_argument("--accent")
    add.add_argument("--font")
    add.add_argument("--language", default="sq", choices=["sq", "en"])
    add.add_argument("--currency", default="EUR")
    add.add_argument("--timezone", default="Europe/Tirane")
    add.add_argument("--feature", action="append", metavar="NAME=on|off")

    act = sub.add_parser("set-active", help="switch a tenant on or off")
    act.add_argument("slug")
    act.add_argument("state", choices=["on", "off"])

    chk = sub.add_parser("check-tenant", help="validate a tenant's configuration")
    chk.add_argument("slug")

    sub.add_parser("sync-assets", help="copy tenant_assets/<slug>/ into each tenant's uploads folder")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    commands = {
        "add-tenant": add_tenant,
        "set-active": set_active,
        "check-tenant": check_tenant,
    }
    try:
        if args.command == "sync-assets":
            print(f"{asyncio.run(sync_all_assets())} files copied")
        else:
            asyncio.run(commands[args.command](args))
    except CliError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
