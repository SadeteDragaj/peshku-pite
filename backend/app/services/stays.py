"""Hotel mode: who is staying in a room (a ``tables`` row) and which phones may act for them.

The QR code in the room carries the room number and the room's key. That alone opens nothing in a
hotel: the guest also types their last name, checked here against the stay reception entered at
check-in. A match gives the phone a *stay token*, sent as ``X-Stay-Token`` with every call.

The token is bound to the room's current ``session_id``, which changes at check-in and check-out,
so it stops working by itself when the stay ends – nothing to store or revoke. ``checkout_at`` is
read live, so extending a stay doesn't sign the guest out.
"""

from __future__ import annotations

import hashlib
import hmac
import unicodedata
from datetime import datetime, timedelta, timezone

from app.core.config import settings
from app.models.table import Table, new_session_id

MAX_FAILURES = 5
LOCK_FOR = timedelta(minutes=5)

# Letters that don't decompose into a base letter + accent
_LETTERS = str.maketrans({"đ": "d", "ð": "d", "ł": "l", "ø": "o", "ı": "i", "æ": "ae", "œ": "oe", "þ": "th"})
# How passports and German guests write umlauts: Müller = Mueller
_UMLAUTS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue"})


def _plain(name: str) -> str:
    decomposed = unicodedata.normalize("NFKD", name.casefold().translate(_LETTERS))
    return "".join(c for c in decomposed if c.isalnum())


def name_keys(name: str) -> set[str]:
    """Spellings of *name* that count as the same: case, accents, spaces, dashes don't matter."""
    name = unicodedata.normalize("NFC", name).casefold()
    return {_plain(name), _plain(name.translate(_UMLAUTS))} - {""}


def same_name(typed: str, expected: str) -> bool:
    return bool(name_keys(typed) & name_keys(expected))


def _aware(dt: datetime | None) -> datetime | None:
    return dt.replace(tzinfo=timezone.utc) if dt is not None and dt.tzinfo is None else dt  # SQLite: naive UTC


def is_active(room: Table, now: datetime | None = None) -> bool:
    """Someone is checked in and their check-out time hasn't passed."""
    if not room.guest_last_name or room.checkout_at is None:
        return False
    return _aware(room.checkout_at) > (now or datetime.now(timezone.utc))


# --------------------------------------------------------------------------- the phone's token
def token_for(room: Table) -> str:
    message = f"stay:{room.tenant_id}:{room.id}:{room.session_id}"
    return hmac.new(settings.SECRET_KEY.encode(), message.encode(), hashlib.sha256).hexdigest()


def token_ok(room: Table, token: str | None) -> bool:
    """*token* is for the stay that is in the room now."""
    return bool(token) and is_active(room) and hmac.compare_digest(token_for(room).encode(), token.encode())


# --------------------------------------------------------------------------- wrong names
def locked_for(room: Table, now: datetime) -> int:
    """Seconds until the last name may be tried again (0 = now)."""
    until = _aware(room.verify_locked_until)
    return max(0, int((until - now).total_seconds()) + 1) if until and until > now else 0


def note_failure(room: Table, now: datetime) -> None:
    room.verify_failures += 1
    if room.verify_failures >= MAX_FAILURES:
        room.verify_locked_until = now + LOCK_FOR
        room.verify_failures = 0


def note_success(room: Table) -> None:
    room.verify_failures = 0
    room.verify_locked_until = None


# --------------------------------------------------------------------------- start / end
def end(room: Table) -> None:
    """Forget the guest. The caller also gives the room a new ``session_id``."""
    room.guest_last_name = None
    room.checkout_at = None
    note_success(room)


def start(room: Table, last_name: str, checkout_at: datetime) -> None:
    room.session_id = new_session_id()
    room.guest_last_name = last_name
    room.checkout_at = checkout_at
    room.occupied = True
    note_success(room)
