"""Adding a restaurant (tenant) and changing its look – the one place both the CLI
(``python -m app.cli add-tenant``) and the Tablio console (``/api/platform``) go through.

Every check happens before anything is written; creating a tenant inserts the ``tenants`` row and
its first owner in one transaction and makes its uploads folder.
"""

from __future__ import annotations

import re
import secrets
from dataclasses import dataclass, field
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import Role, hash_password
from app.core.tenant import system_scope, tenant_scope
from app.core.tenant_config import FEATURE_KEYS, Features, GuestStyle, TenantSettings, read_settings, write_settings
from app.core.tenant_resolver import TenantRef
from app.models.tenant import RESERVED_SLUGS, Tenant
from app.models.user import User
from app.services import theme

SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$")
HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
LANGUAGES = ("sq", "en")
VENUES = ("restaurant", "hotel")
_PW_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O, 1/l/I


class TenantError(ValueError):
    """Input that can't become a tenant. *field* is the tenant attribute it is about."""

    def __init__(self, field_name: str, message: str):
        super().__init__(message)
        self.field = field_name


def one_time_password() -> str:
    """12 characters that are easy to read aloud or copy: xxxx-xxxx-xxxx."""
    raw = "".join(secrets.choice(_PW_ALPHABET) for _ in range(12))
    return "-".join(raw[i : i + 4] for i in range(0, 12, 4))


def media_dir(tenant_id: str) -> Path:
    return Path(settings.MEDIA_ROOT) / tenant_id


# --------------------------------------------------------------------------- checks
def check_slug(value: str) -> str:
    slug = (value or "").strip().lower()
    if not SLUG_RE.match(slug) or slug in RESERVED_SLUGS:
        raise TenantError("slug", "3–63 lowercase letters, digits and dashes, not a reserved word")
    return slug


def check_color(value: str, name: str) -> str:
    if not isinstance(value, str) or not HEX_RE.match(value):
        raise TenantError(name, "must look like #1A2B3C")
    return value.upper()


def check_accent(value: str) -> str:
    check_color(value, "accent_color")
    try:
        return theme.check_accent(value)
    except ValueError as e:
        raise TenantError("accent_color", str(e)) from e


def check_font(value: str) -> str:
    if value not in theme.FONTS:
        raise TenantError("font_family", f"must be one of: {', '.join(theme.FONTS)}")
    return value


def check_features(values: dict[str, bool]) -> dict[str, bool]:
    unknown = sorted(set(values) - set(FEATURE_KEYS))
    if unknown:
        raise TenantError("features", f"unknown feature {unknown[0]!r}; known: {', '.join(FEATURE_KEYS)}")
    return {**Features().model_dump(), **{k: bool(v) for k, v in values.items()}}


def check_time_zone(value: str) -> str:
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError) as e:
        raise TenantError("time_zone", "unknown time zone, e.g. Europe/Tirane") from e
    return value


def check_language(value: str) -> str:
    if value not in LANGUAGES:
        raise TenantError("default_language", f"must be one of: {', '.join(LANGUAGES)}")
    return value


def check_currency(value: str) -> str:
    if not re.fullmatch(r"[A-Za-z]{3}", value or ""):
        raise TenantError("currency", "three letters, e.g. EUR")
    return value.upper()


def check_venue(value: str) -> str:
    if value not in VENUES:
        raise TenantError("venue", f"must be one of: {', '.join(VENUES)}")
    return value


def check_name(value: str) -> str:
    name = (value or "").strip()
    if not name or len(name) > 160:
        raise TenantError("name", "1–160 characters")
    return name


# Attributes the console may change after creation, each with its check
EDITABLE = {
    "name": check_name,
    "primary_color": lambda v: check_color(v, "primary_color"),
    "secondary_color": lambda v: check_color(v, "secondary_color"),
    "accent_color": check_accent,
    "font_family": check_font,
    "default_language": check_language,
    "currency": check_currency,
    "time_zone": check_time_zone,
    "features": check_features,
}


# --------------------------------------------------------------------------- create / update
@dataclass
class NewTenant:
    slug: str
    name: str
    owner_email: str
    owner_name: str = ""
    subdomain: str | None = None
    primary_color: str = "#3F4A3A"
    secondary_color: str = "#6B665D"
    accent_color: str = theme.DEFAULT_ACCENT
    font_family: str = theme.DEFAULT_FONT
    default_language: str = "sq"
    currency: str = "EUR"
    time_zone: str = "Europe/Tirane"
    features: dict[str, bool] = field(default_factory=dict)
    venue: str = "restaurant"  # fixed from then on: not in EDITABLE


@dataclass
class Created:
    tenant: Tenant
    owner: User
    password: str


async def create(db: AsyncSession, new: NewTenant) -> Created:
    """Check everything, then insert the tenant and its owner in one transaction."""
    slug = check_slug(new.slug)
    values = {key: check(getattr(new, key)) for key, check in EDITABLE.items()}
    venue = check_venue(new.venue)
    email = (new.owner_email or "").strip().lower()
    if not EMAIL_RE.match(email):
        raise TenantError("owner_email", "not an email address")
    subdomain = (new.subdomain or "").strip().lower() or None
    password = one_time_password()

    with system_scope():
        if (await db.execute(select(Tenant.id).where(Tenant.slug == slug))).first():
            raise TenantError("slug", f"a tenant with slug {slug!r} already exists")
        if subdomain and (await db.execute(select(Tenant.id).where(Tenant.subdomain == subdomain))).first():
            raise TenantError("subdomain", f"subdomain {subdomain!r} is taken")
        if (await db.execute(select(User.id).where(User.email == email))).first():
            raise TenantError("owner_email", f"{email} already has an account")
        tenant = Tenant(slug=slug, subdomain=subdomain, settings=TenantSettings(venue=venue).model_dump(), **values)
        db.add(tenant)
        await db.flush()
    ref = TenantRef(tenant.id, tenant.slug, tenant.name, True, tenant.time_zone, tenant.subdomain)
    with tenant_scope(ref.context()):
        owner = User(
            email=email,
            full_name=(new.owner_name or "").strip(),
            hashed_password=hash_password(password),
            role=Role.OWNER,
        )
        db.add(owner)
        await db.commit()
    media_dir(tenant.id).mkdir(parents=True, exist_ok=True)
    return Created(tenant, owner, password)


def check_style(tenant: Tenant, changes: dict) -> dict:
    """*tenant*'s guest style with *changes* applied, checked; TenantError says what is wrong."""
    unknown = sorted(set(changes) - set(GuestStyle.model_fields))
    if unknown:
        raise TenantError("style", f"unknown: {', '.join(unknown)}")
    current = read_settings(tenant.settings).style.model_dump()
    try:
        return GuestStyle.model_validate({**current, **changes}).model_dump()
    except ValidationError as e:
        raise TenantError("style", "; ".join(err["msg"].removeprefix("Value error, ") for err in e.errors())) from e


def update(tenant: Tenant, changes: dict) -> dict:
    """Apply checked *changes* to *tenant*; returns what actually changed (for the audit log)."""
    changes = dict(changes)
    style = changes.pop("style", None)
    checked = {}
    if style is not None:
        new_style = check_style(tenant, style)
    for key, value in changes.items():
        if key not in EDITABLE:
            raise TenantError(key, "can't be changed here")
        checked[key] = EDITABLE[key](value)
    changed = {k: v for k, v in checked.items() if getattr(tenant, k) != v}
    for key, value in changed.items():
        setattr(tenant, key, value)
    if style is not None and new_style != read_settings(tenant.settings).style.model_dump():
        write_settings(tenant, style=new_style)
        changed["style"] = new_style
    return changed
