"""Tenant theming: the accent colour, the text on it, the fonts and the guest app's style.

The guest app's style (``settings.style``): background and text colour, corners, shadows, body
and label font, heading weight. Status colours (new / preparing / ready / bill / alert) are fixed
by the platform. Text on the accent is the platform ink or white, whichever contrasts more. An
accent where neither reaches WCAG AA for normal text (4.5:1) is refused, with the nearest darker
and lighter shades that pass as suggestions; so is a text colour that doesn't read on the
background.
"""

from __future__ import annotations

import re

DEFAULT_ACCENT = "#3F4A3A"  # Tablio olive
INK = "#16181A"
WHITE = "#FFFFFF"
AA = 4.5
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")

# key → (name shown to owners, CSS font-family the guest app uses)
FONTS: dict[str, tuple[str, str]] = {
    "outfit": ("Outfit", "'Outfit Variable', 'Outfit', system-ui, sans-serif"),
    "sora": ("Sora", "'Sora Variable', 'Sora', system-ui, sans-serif"),
    "inter": ("Inter", "'Inter Variable', 'Inter', system-ui, sans-serif"),
    "fraunces": ("Fraunces", "'Fraunces Variable', 'Fraunces', Georgia, serif"),
    "lora": ("Lora", "'Lora Variable', 'Lora', Georgia, serif"),
    "dm-serif-display": ("DM Serif Display", "'DM Serif Display', Georgia, serif"),
    "newsreader": ("Newsreader", "'Newsreader Variable', 'Newsreader', Georgia, serif"),
    "cormorant-garamond": (
        "Cormorant Garamond",
        "'Cormorant Garamond Variable', 'Cormorant Garamond', Georgia, serif",
    ),
}
DEFAULT_FONT = "fraunces"

# Guest body text and the small capital labels (mirror of frontend features/tablet/fonts.ts)
BODY_FONTS: dict[str, str] = {
    "manrope": "Manrope",
    "instrument-sans": "Instrument Sans",
    "inter": "Inter",
}
DEFAULT_BODY_FONT = "manrope"
LABEL_FONTS: dict[str, str] = {"body": "Same as body text", "dm-mono": "DM Mono"}
CORNERS = ("rounded", "soft", "square")
HEADING_WEIGHTS = ("light", "regular", "medium", "bold")


def _rgb(hex_: str) -> tuple[int, int, int]:
    n = int(hex_.lstrip("#"), 16)
    return (n >> 16) & 255, (n >> 8) & 255, n & 255


def _hex(rgb: tuple[float, float, float]) -> str:
    return "#" + "".join(f"{max(0, min(255, round(c))):02X}" for c in rgb)


def luminance(hex_: str) -> float:
    def lin(c: int) -> float:
        s = c / 255
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4

    r, g, b = _rgb(hex_)
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)


def contrast(a: str, b: str) -> float:
    la, lb = luminance(a), luminance(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def text_on(accent: str) -> tuple[str, float]:
    """The button text colour for *accent* and its contrast ratio."""
    ink, white = contrast(accent, INK), contrast(accent, WHITE)
    return (INK, ink) if ink >= white else (WHITE, white)


def _mix(hex_: str, toward: str, amount: float) -> str:
    a, b = _rgb(hex_), _rgb(toward)
    return _hex(tuple(x + (y - x) * amount for x, y in zip(a, b)))


def suggestions(accent: str) -> list[str]:
    """The closest darker (white text) and lighter (ink text) shades that pass AA."""
    out = []
    for toward, text in (("#000000", WHITE), (WHITE, INK)):
        for step in range(1, 41):
            shade = _mix(accent, toward, step / 40)
            if contrast(shade, text) >= AA:
                out.append(shade)
                break
    return out


def check_accent(accent: str) -> str:
    """Normalised accent (#RRGGBB upper case), or ValueError saying why and what would work."""
    if not HEX.match(accent):
        raise ValueError("colour must look like #1A2B3C")
    accent = accent.upper()
    _, ratio = text_on(accent)
    if ratio < AA:
        raise ValueError(
            f"button text on {accent} reaches only {ratio:.2f}:1 (WCAG AA needs 4.5:1); "
            f"try {' or '.join(suggestions(accent))}"
        )
    return accent


def tint(accent: str, amount: float = 0.2) -> str:
    return _mix(WHITE, accent, amount)


def theme(branding: dict | None) -> dict:
    """What the guest app applies as CSS variables. Never fails on stored data."""
    b = branding or {}
    accent = b.get("accent") if isinstance(b.get("accent"), str) and HEX.match(b["accent"]) else DEFAULT_ACCENT
    ink, ratio = text_on(accent)
    font = b.get("font") if b.get("font") in FONTS else DEFAULT_FONT
    return {
        "accent": accent.upper(),
        "accent_ink": ink,
        "accent_tint": tint(accent),
        "contrast": round(ratio, 2),
        "font": font,
        "font_family": FONTS[font][1],
        "logo_url": b.get("logo_url") or "",
        "cover_url": b.get("cover_url") or "",
    }


def check_surface(background: str, text: str) -> None:
    """Background and text colour of the guest app: text must read (WCAG AA, 4.5:1)."""
    for value in (background, text):
        if not HEX.match(value):
            raise ValueError("colour must look like #1A2B3C")
    ratio = contrast(background, text)
    if ratio < AA:
        raise ValueError(f"text on the background reaches only {ratio:.2f}:1 (WCAG AA needs 4.5:1)")

