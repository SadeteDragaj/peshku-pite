"""Image uploads: logos, cover images and dish photos.

Every upload is decoded (so only real JPEG / PNG / WebP images get through), turned upright,
stripped of metadata (EXIF can carry GPS positions), resized for where it is shown and saved as
WebP under the restaurant's own prefix: ``<MEDIA_ROOT>/<tenant_id>/<kind>/<random>.webp``.
Dish photos also get a small ``-480`` copy for menu cards.

Files are public by URL (guests need them) with unguessable names. Replaced files are kept;
removing unused ones is a separate, deliberate clean-up.
"""

from __future__ import annotations

import io
import os
import re
import secrets
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.config import settings

Image.MAX_IMAGE_PIXELS = 40_000_000  # larger images are refused (decompression bombs)

FORMATS = {"JPEG", "PNG", "WEBP"}
# kind → (longest edge in px, WebP quality)
KINDS: dict[str, tuple[int, int]] = {"logo": (512, 90), "cover": (2000, 82), "item": (1200, 82)}
SMALL = 480  # extra copy for dish photos on menu cards
MIN_EDGE = 32


class MediaError(ValueError):
    """The upload is not a usable image (message is shown to the owner)."""


@dataclass
class Stored:
    url: str
    width: int
    height: int
    bytes: int
    small_url: str | None = None


def root() -> Path:
    return Path(settings.MEDIA_ROOT)


def _encode(img: Image.Image, quality: int) -> bytes:
    out = io.BytesIO()
    img.save(out, "WEBP", quality=quality, method=6)
    return out.getvalue()


def process(data: bytes, kind: str) -> list[tuple[str, bytes, int, int]]:
    """Validated, optimised versions of an upload: [(suffix, webp bytes, width, height)]."""
    if kind not in KINDS:
        raise MediaError(f"unknown kind '{kind}'")
    try:
        img = Image.open(io.BytesIO(data))
        fmt = img.format
        img.load()
    except Image.DecompressionBombError as e:
        raise MediaError("image is too large (max 40 megapixels)") from e
    except (UnidentifiedImageError, OSError, SyntaxError) as e:
        raise MediaError("not an image – upload a JPEG, PNG or WebP") from e
    if fmt not in FORMATS:
        raise MediaError(f"{fmt} is not supported – upload a JPEG, PNG or WebP")
    if min(img.size) < MIN_EDGE:
        raise MediaError(f"image is too small (at least {MIN_EDGE} px on each side)")

    img = ImageOps.exif_transpose(img)  # phone photos taken sideways
    has_alpha = img.mode in ("RGBA", "LA", "PA") or (img.mode == "P" and "transparency" in img.info)
    img = img.convert("RGBA" if has_alpha else "RGB")  # also drops every metadata block
    edge, quality = KINDS[kind]
    out = []
    for suffix, size in [("", edge)] + ([("-480", SMALL)] if kind == "item" else []):
        copy = img.copy()
        copy.thumbnail((size, size), Image.Resampling.LANCZOS)
        out.append((suffix, _encode(copy, quality), copy.width, copy.height))
    return out


def store(tenant_id: str, kind: str, data: bytes) -> Stored:
    versions = process(data, kind)
    folder = root() / tenant_id / kind
    folder.mkdir(parents=True, exist_ok=True)
    name = secrets.token_urlsafe(12).replace("-", "x").replace("_", "y")
    urls = []
    for suffix, blob, _, _ in versions:
        path = folder / f"{name}{suffix}.webp"
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(blob)
        os.replace(tmp, path)  # never a half-written file at the public URL
        urls.append(f"{settings.MEDIA_URL}/{tenant_id}/{kind}/{path.name}")
    _, blob, w, h = versions[0]
    return Stored(url=urls[0], width=w, height=h, bytes=len(blob), small_url=urls[1] if len(urls) > 1 else None)


def check_image_url(url: str, tenant_id: str) -> str:
    """An image URL a restaurant may use: its own uploads, the app's static files, or http(s).

    Raises ValueError for anything else – another restaurant's uploads, javascript:/data: URLs,
    protocol-relative (//host) or path tricks."""
    url = (url or "").strip()
    if not url:
        return ""
    if url.startswith(("https://", "http://")):
        if any(c.isspace() for c in url) or len(url) > 500:
            raise ValueError("not a valid image link")
        return url
    if not url.startswith("/") or url.startswith("//") or ".." in url or "\\" in url:
        raise ValueError("image links must start with https:// or be an uploaded image")
    m = re.match(rf"^{re.escape(settings.MEDIA_URL)}/([^/]+)/", url)
    if url.startswith(settings.MEDIA_URL + "/") and (not m or m.group(1) != tenant_id):
        raise ValueError("this image belongs to another restaurant")
    return url


def local_file(url: str, tenant_id: str) -> Path | None:
    """The file on disk behind one of this restaurant's uploads (e.g. its logo), or None."""
    prefix = f"{settings.MEDIA_URL}/{tenant_id}/"
    if not url or not url.startswith(prefix) or ".." in url or "\\" in url:
        return None
    base = (root() / tenant_id).resolve()
    path = (base / url[len(prefix):]).resolve()
    if not path.is_relative_to(base) or not path.is_file():
        return None
    return path
