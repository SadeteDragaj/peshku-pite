"""Hotels: when a menu section is served (``MenuCategory.available_from`` / ``available_to``).

Local times, "HH:MM", the end not included; from 23:00 to 06:30 runs past midnight. No times = always.
A guest's order is checked against the time it is for: the chosen delivery time, else now.
"""

import re
from datetime import datetime
from zoneinfo import ZoneInfo

from app.models.menu import MenuCategory

HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def check_hours(start: str | None, end: str | None) -> None:
    """``ValueError`` unless both are valid times or both are missing."""
    if start is None and end is None:
        return
    if start is None or end is None:
        raise ValueError("set both the start and the end, or neither")
    if not (HHMM.match(start) and HHMM.match(end)):
        raise ValueError("times look like 06:30")
    if start == end:
        raise ValueError("start and end must differ (leave both empty for all day)")


def is_served(category: MenuCategory, at: datetime, time_zone: str) -> bool:
    start, end = category.available_from, category.available_to
    if not start or not end:
        return True
    now = at.astimezone(ZoneInfo(time_zone)).strftime("%H:%M")
    return start <= now < end if start < end else now >= start or now < end
