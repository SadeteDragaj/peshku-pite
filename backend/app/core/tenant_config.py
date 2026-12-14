"""The one way to read a tenant's ``features`` and ``settings`` JSON: typed, with defaults.

    cfg = config(tenant)
    if cfg.features.call_waiter: ...
    cfg.settings.ordering_paused, cfg.settings.guest.intro.sq, cfg.settings.kitchen_late_min

Nothing else parses those columns. Stored values that are missing get the default; values that
are broken (hand-edited SQL) fall back to the default for that whole column rather than break
every screen – and ``python -m app.cli check-tenant <slug>`` reports them.

``public_settings`` is what ``GET /api/tenant/config`` may show: never anything secret. Put
secrets (API keys and the like) under ``settings.private`` – they are never sent to a browser.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from app.models.tenant import Tenant
from app.services import theme

log = logging.getLogger("tablio.tenant")

DEFAULT_STATIONS = [{"code": "kitchen", "name": "Kuzhina"}, {"code": "bar", "name": "Bari"}]
STATION_CODE = re.compile(r"^[a-z0-9_-]{1,20}$")


class Features(BaseModel):
    """What a tenant may use. A false flag hides the UI and the API refuses it (403 feature_off)."""

    model_config = ConfigDict(extra="ignore")

    call_waiter: bool = True  # guest: "Thirr kamarierin" / water
    request_bill: bool = True  # guest: ask for the bill from the tablet
    ratings: bool = True  # guest: rate the meal after paying; reviews in the admin
    allergens: bool = True  # allergen badges and filters on the menu
    english_menu: bool = True  # SQ / EN switch for guests
    tablet_pairing: bool = True  # pair kitchen displays and tablets with a code
    analytics: bool = True  # reports and charts for owners / managers
    inventory: bool = False  # stock tracking (older screen)


FEATURE_KEYS = tuple(Features.model_fields)


class Texts(BaseModel):
    sq: str = ""
    en: str = ""


class GuestTexts(BaseModel):
    """What guests read on the tablet's welcome and "about" screens."""

    model_config = ConfigDict(extra="ignore")

    tagline: str = ""
    address: str = ""
    instagram: str = ""
    intro: Texts = Field(default_factory=Texts)
    about: Texts = Field(default_factory=Texts)
    hours: Texts = Field(default_factory=Texts)
    highlights: Texts = Field(default_factory=Texts)


class GuestStyle(BaseModel):
    """How the guest app looks beyond the accent and heading font. Empty colours = Tablio's stone."""

    model_config = ConfigDict(extra="ignore")

    background: str = ""  # page background, e.g. "#E7E4DB"; cards, chips and lines are derived
    text: str = ""  # main text colour; muted text is derived and kept readable
    corners: Literal["rounded", "soft", "square"] = "rounded"
    shadows: bool = True
    body_font: str = "manrope"
    label_font: str = "body"  # the small capital labels: "body" or a mono font
    heading_weight: Literal["", "light", "regular", "medium", "bold"] = ""  # "" = each screen's own

    @model_validator(mode="after")
    def _check(self) -> "GuestStyle":
        self.background, self.text = self.background.upper(), self.text.upper()
        if bool(self.background) != bool(self.text):
            raise ValueError("set both the background and the text colour, or neither")
        if self.background:
            theme.check_surface(self.background, self.text)
        if self.body_font not in theme.BODY_FONTS:
            raise ValueError(f"body_font must be one of: {', '.join(theme.BODY_FONTS)}")
        if self.label_font not in theme.LABEL_FONTS:
            raise ValueError(f"label_font must be one of: {', '.join(theme.LABEL_FONTS)}")
        return self


class Station(BaseModel):
    code: str
    name: str = Field(min_length=1, max_length=40)

    @field_validator("code")
    @classmethod
    def _code(cls, v: str) -> str:
        if not STATION_CODE.match(v):
            raise ValueError("station code: 1–20 lowercase letters, digits, - or _")
        return v


class TenantSettings(BaseModel):
    """How a tenant works. Every key has a default."""

    model_config = ConfigDict(extra="ignore")

    # A hotel's tables are rooms: guests confirm their last name (app.services.stays). Set when the
    # tenant is created; nothing in the admin changes it.
    venue: Literal["restaurant", "hotel"] = "restaurant"
    # Guests can't send new orders (kitchen overloaded, closing time) – staff switch it
    ordering_paused: bool = False
    # Kitchen display: a ticket turns amber / red after this long; the manager's ready goal
    kitchen_warn_min: int = Field(default=8, ge=1, le=120)
    kitchen_late_min: int = Field(default=15, ge=2, le=240)
    ticket_target_min: int = Field(default=15, ge=1, le=240)
    # Where items are prepared; MenuItem.station is one of the codes
    stations: list[Station] = Field(default_factory=lambda: [Station(**s) for s in DEFAULT_STATIONS], max_length=20)
    guest: GuestTexts = Field(default_factory=GuestTexts)
    # The guest app's look beyond accent and heading font – public
    style: GuestStyle = Field(default_factory=GuestStyle)
    # Extra brand colours a theme may use (e.g. {"cream": "#F3EAD8"}) – public
    palette: dict[str, str] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _check(self) -> "TenantSettings":
        if self.kitchen_late_min <= self.kitchen_warn_min:
            raise ValueError("the red (late) threshold must be after the amber one")
        codes = [s.code for s in self.stations]
        if not codes:
            raise ValueError("keep at least one station")
        if len(set(codes)) != len(codes):
            raise ValueError("station codes must be unique")
        return self


SETTING_KEYS = tuple(TenantSettings.model_fields)
PRIVATE_KEY = "private"  # settings["private"]: server-side only, never in /api/tenant/config


@dataclass(frozen=True)
class TenantConfig:
    features: Features
    settings: TenantSettings


def read_features(raw: dict | None) -> Features:
    try:
        return Features.model_validate(raw or {})
    except ValidationError:
        log.warning("tenant features unreadable – using the defaults")
        return Features()


def read_settings(raw: dict | None) -> TenantSettings:
    stored = {k: v for k, v in (raw or {}).items() if k in SETTING_KEYS}
    try:
        return TenantSettings.model_validate(stored)
    except ValidationError:
        log.warning("tenant settings unreadable – using the defaults")
        # …except the venue: a typo elsewhere must never switch off a hotel's last-name check
        return TenantSettings(venue="hotel" if (raw or {}).get("venue") == "hotel" else "restaurant")


def is_hotel(tenant: Tenant) -> bool:
    return read_settings(tenant.settings).venue == "hotel"


def config(tenant: Tenant) -> TenantConfig:
    return TenantConfig(features=read_features(tenant.features), settings=read_settings(tenant.settings))


def write_settings(tenant: Tenant, **changes) -> TenantSettings:
    """Validate *changes* together with the current settings and store them (keeps unknown keys,
    e.g. ``private``). Raises ``ValidationError`` when the result would be invalid."""
    current = read_settings(tenant.settings).model_dump()
    merged = TenantSettings.model_validate({**current, **changes})
    tenant.settings = {**(tenant.settings or {}), **merged.model_dump()}
    return merged


def write_features(tenant: Tenant, **changes: bool) -> Features:
    unknown = set(changes) - set(FEATURE_KEYS)
    if unknown:
        raise ValueError(f"unknown feature(s): {', '.join(sorted(unknown))}")
    merged = Features.model_validate({**read_features(tenant.features).model_dump(), **changes})
    tenant.features = merged.model_dump()
    return merged


def public_settings(tenant: Tenant) -> dict:
    """Settings a browser may see (``GET /api/tenant/config``)."""
    s = read_settings(tenant.settings)
    return s.model_dump()
