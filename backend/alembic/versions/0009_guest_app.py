"""guest app: allergens on menu items; Peshku i Pitë's guest texts move into its branding

* ``menu_items.allergens`` – allergen / diet codes (empty for every existing item: nothing is
  claimed until the restaurant records it).
* Peshku i Pitë's welcome / about texts, which the guest app had built in, are added to its
  ``branding`` – only keys that are not there yet; nothing is overwritten.

Downgrade drops the column (recorded allergens are lost) and leaves the branding keys (the old
app ignores them).

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-05
"""

import json
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0009"
down_revision: Union[str, None] = "0008"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PESHKU_SLUG = "peshku-i-pite"
PESHKU_TEXTS = {
    "intro": {
        "sq": "Meze, peshk i freskët, verë dhe birrë. Mbrëmja nis me shije, nata mbyllet me atmosferë.",
        "en": "Mezze, fresh fish, wine and beer. Evenings start with flavour, nights end with atmosphere.",
    },
    "about": {
        "sq": "Nga muzgu deri në mesnatë. Meze, peshk i freskët, verë dhe birrë. "
        "Mbrëmjet nisin me shije, netët mbyllen me atmosferë.",
        "en": "From dusk till midnight. Mezze, fresh fish, wine and beer. "
        "Evenings start with flavour, nights end with atmosphere.",
    },
    "hours": {"sq": "Çdo ditë 16:00 – 00:00", "en": "Every day 16:00 – 00:00"},
    "address": "Isa Kastrati, objekti Albing Residence, Prishtinë",
    "highlights": {"sq": "Meze · peshk · verë · birrë · kokteje", "en": "Mezze · fish · wine · beer · cocktails"},
}


def upgrade() -> None:
    op.add_column("menu_items", sa.Column("allergens", sa.JSON(), nullable=False, server_default="[]"))

    conn = op.get_bind()
    row = conn.execute(sa.text("SELECT id, branding FROM restaurants WHERE slug = :s"), {"s": PESHKU_SLUG}).first()
    if row is not None:
        branding = row.branding if isinstance(row.branding, dict) else json.loads(row.branding or "{}")
        added = {k: v for k, v in PESHKU_TEXTS.items() if k not in branding}
        if added:
            conn.execute(
                sa.text("UPDATE restaurants SET branding = CAST(:b AS json) WHERE id = :id"),
                {"b": json.dumps({**branding, **added}), "id": row.id},
            )


def downgrade() -> None:
    op.drop_column("menu_items", "allergens")
