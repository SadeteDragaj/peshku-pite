"""Per-restaurant settings for the staff screens, kept in ``Restaurant.settings``.

Every key has a default, so a restaurant that never opened the settings works the same:

* ``kitchen_warn_min`` / ``kitchen_late_min`` – a ticket turns amber / red after this long (8 / 15).
* ``ticket_target_min`` – the manager's goal for order → ready (15).
* ``stations`` – where items are prepared: ``[{"code": "kitchen", "name": "Kuzhina"}, …]``.
  ``MenuItem.station`` must be one of the codes; the kitchen display filters by them.
"""

from __future__ import annotations

import re

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.tenant import Restaurant

DEFAULT_STATIONS = [{"code": "kitchen", "name": "Kuzhina"}, {"code": "bar", "name": "Bari"}]
STATION_CODE = re.compile(r"^[a-z0-9_-]{1,20}$")


class Station(BaseModel):
    code: str
    name: str = Field(min_length=1, max_length=40)

    @field_validator("code")
    @classmethod
    def _code(cls, v: str) -> str:
        if not STATION_CODE.match(v):
            raise ValueError("station code: 1–20 lowercase letters, digits, - or _")
        return v


class OpsSettings(BaseModel):
    kitchen_warn_min: int = Field(default=8, ge=1, le=120)
    kitchen_late_min: int = Field(default=15, ge=2, le=240)
    ticket_target_min: int = Field(default=15, ge=1, le=240)
    stations: list[Station] = Field(default_factory=lambda: [Station(**s) for s in DEFAULT_STATIONS], max_length=20)

    @model_validator(mode="after")
    def _check(self) -> "OpsSettings":
        if self.kitchen_late_min <= self.kitchen_warn_min:
            raise ValueError("the red (late) threshold must be after the amber one")
        codes = [s.code for s in self.stations]
        if not codes:
            raise ValueError("keep at least one station")
        if len(set(codes)) != len(codes):
            raise ValueError("station codes must be unique")
        return self


class OpsSettingsUpdate(BaseModel):
    kitchen_warn_min: int | None = None
    kitchen_late_min: int | None = None
    ticket_target_min: int | None = None
    stations: list[Station] | None = None


KEYS = tuple(OpsSettings.model_fields)


def get(restaurant: Restaurant) -> OpsSettings:
    stored = restaurant.settings or {}
    try:
        return OpsSettings(**{k: stored[k] for k in KEYS if k in stored})
    except ValueError:  # hand-edited and broken: fall back to the defaults rather than fail every screen
        return OpsSettings()


def station_codes(restaurant: Restaurant) -> set[str]:
    return {s.code for s in get(restaurant).stations}
