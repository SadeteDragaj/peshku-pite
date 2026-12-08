"""Phase 6 – tenant theming: accent contrast (WCAG AA), heading fonts, the theme in the public
payload, and image uploads under each restaurant's own prefix."""

import io
from pathlib import Path

import pytest
from httpx import AsyncClient
from PIL import Image

from app.core.config import settings
from app.models.menu import MenuCategory
from app.models.user import User
from app.services import media, theme
from app.tests.conftest import TENANT_A, auth_for

OWNER = auth_for("u-owner", "owner")
MANAGER = auth_for("u-manager", "manager")
WAITER = auth_for("u-waiter", "waiter")


@pytest.fixture(autouse=True)
def media_root(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "MEDIA_ROOT", str(tmp_path))
    return tmp_path


@pytest.fixture
async def crew(db_session):
    db_session.add_all(
        [
            User(id="u-owner", email="o@x.com", hashed_password="x", role="owner"),
            User(id="u-manager", email="m@x.com", hashed_password="x", role="manager"),
            User(id="u-waiter", email="w@x.com", hashed_password="x", role="waiter"),
            MenuCategory(id="c", name="Zgara"),
        ]
    )
    await db_session.commit()


def _image(fmt="PNG", size=(1600, 900), mode="RGB", exif=False) -> bytes:
    img = Image.new(mode, size, (200, 40, 40) if mode == "RGB" else (200, 40, 40, 128))
    out = io.BytesIO()
    if exif:
        ex = Image.Exif()
        ex[0x010F] = "SecretPhoneMaker"  # Make
        img.save(out, fmt, exif=ex)
    else:
        img.save(out, fmt)
    return out.getvalue()


# --------------------------------------------------------------------------- contrast
def test_text_on_the_accent_is_ink_or_white_whichever_contrasts_more():
    assert theme.text_on("#C8F135")[0] == theme.INK  # lime → dark text
    assert theme.text_on("#1B4D8C")[0] == theme.WHITE  # navy → white text
    assert theme.text_on("#E9963F")[1] >= theme.AA  # Peshku i Pitë's orange passes


def test_mid_tones_that_fail_aa_are_refused_with_passing_suggestions():
    with pytest.raises(ValueError, match="WCAG AA"):
        theme.check_accent("#7A7A7A")
    dark, light = theme.suggestions("#7A7A7A")
    assert theme.contrast(dark, theme.WHITE) >= theme.AA
    assert theme.contrast(light, theme.INK) >= theme.AA
    assert theme.check_accent("#c8f135") == "#C8F135"


@pytest.mark.asyncio
async def test_branding_rejects_low_contrast_accents_and_unknown_fonts(client: AsyncClient, crew):
    res = await client.put("/api/restaurant/branding", json={"accent_color": "#7A7A7A"}, headers=OWNER)
    assert res.status_code == 422 and "4.5:1" in res.text
    res = await client.put("/api/restaurant/branding", json={"font_family": "comic-sans"}, headers=OWNER)
    assert res.status_code == 422
    res = await client.put("/api/restaurant/branding", json={"primary_color": "navy"}, headers=OWNER)
    assert res.status_code == 422
    res = await client.put("/api/restaurant/branding", json={"accent": "#1b4d8c"}, headers=OWNER)
    assert res.status_code == 422  # old field name: an error, not silently ignored
    res = await client.put(
        "/api/restaurant/branding", json={"accent_color": "#1b4d8c", "font_family": "fraunces"}, headers=OWNER
    )
    assert res.status_code == 200 and res.json()["accent_color"] == "#1B4D8C"


@pytest.mark.asyncio
async def test_the_public_config_carries_a_ready_theme(client: AsyncClient, crew):
    t = (await client.get("/api/guest/restaurant")).json()
    assert (t["accent_color"], t["accent_ink"], t["font_family"]) == ("#3F4A3A", "#FFFFFF", "fraunces")  # defaults
    await client.put(
        "/api/restaurant/branding", json={"accent_color": "#1B4D8C", "font_family": "lora"}, headers=OWNER
    )
    t = (await client.get("/api/guest/restaurant")).json()
    assert (t["accent_color"], t["accent_ink"], t["font_family"]) == ("#1B4D8C", theme.WHITE, "lora")
    assert "Lora" in t["font_stack"]


def test_status_colours_are_not_themeable():
    assert not {"new", "preparing", "ready", "bill", "alert", "status"} & set(theme.theme({"status": "#000000"}))


# --------------------------------------------------------------------------- uploads
@pytest.mark.asyncio
async def test_upload_is_resized_stripped_and_stored_under_the_restaurant(client: AsyncClient, crew, media_root):
    res = await client.post(
        "/api/media/cover",
        files={"file": ("c.jpg", _image("JPEG", (4000, 2000), exif=True), "image/jpeg")},
        headers=OWNER,
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["url"].startswith(f"/media/{TENANT_A.tenant_id}/cover/") and body["url"].endswith(".webp")
    assert (body["width"], body["height"]) == (2000, 1000)
    path = media_root / Path(body["url"]).relative_to("/media")
    assert path.exists()
    saved = Image.open(path)
    assert saved.format == "WEBP" and b"SecretPhoneMaker" not in path.read_bytes()


@pytest.mark.asyncio
async def test_dish_photos_get_a_small_copy_and_logos_keep_transparency(client: AsyncClient, crew, media_root):
    res = await client.post("/api/media/item", files={"file": ("d.png", _image(), "image/png")}, headers=MANAGER)
    assert res.status_code == 201 and res.json()["small_url"].endswith("-480.webp")
    res = await client.post(
        "/api/media/logo", files={"file": ("l.png", _image(mode="RGBA", size=(800, 800)), "image/png")}, headers=OWNER
    )
    logo = Image.open(media_root / Path(res.json()["url"]).relative_to("/media"))
    assert logo.size == (512, 512) and logo.mode == "RGBA"


@pytest.mark.asyncio
async def test_uploads_refuse_non_images_and_respect_roles(client: AsyncClient, crew, monkeypatch):
    bad = await client.post(
        "/api/media/item", files={"file": ("x.png", b"<svg onload=alert(1)>", "image/png")}, headers=OWNER
    )
    assert bad.status_code == 422
    gif = io.BytesIO()
    Image.new("RGB", (100, 100)).save(gif, "GIF")
    assert (
        await client.post("/api/media/item", files={"file": ("x.gif", gif.getvalue(), "image/gif")}, headers=OWNER)
    ).status_code == 422
    assert (
        await client.post("/api/media/logo", files={"file": ("l.png", _image(), "image/png")}, headers=MANAGER)
    ).status_code == 403
    assert (
        await client.post("/api/media/item", files={"file": ("d.png", _image(), "image/png")}, headers=WAITER)
    ).status_code == 403
    monkeypatch.setattr(settings, "MEDIA_MAX_BYTES", 100)
    assert (
        await client.post("/api/media/item", files={"file": ("d.png", _image(), "image/png")}, headers=OWNER)
    ).status_code == 413


def test_image_links_from_another_restaurant_or_odd_schemes_are_refused():
    own = TENANT_A.tenant_id
    assert media.check_image_url(f"/media/{own}/item/a.webp", own)
    assert media.check_image_url("/brand/logo-disc.png", own)
    assert media.check_image_url("https://cdn.example.com/a.jpg", own)
    for bad in (
        "/media/other-restaurant/item/a.webp",
        "javascript:alert(1)",
        "data:image/png;base64,xx",
        "//evil.com/a.png",
        "/media/../x",
    ):
        with pytest.raises(ValueError):
            media.check_image_url(bad, own)


@pytest.mark.asyncio
async def test_menu_and_branding_refuse_another_restaurants_images(client: AsyncClient, crew):
    stolen = "/media/some-other-restaurant/item/abc.webp"
    res = await client.post(
        "/api/menu/items", json={"category_id": "c", "name": "Q", "price": 5, "image_url": stolen}, headers=OWNER
    )
    assert res.status_code == 422
    res = await client.put("/api/restaurant/branding", json={"logo_url": stolen}, headers=OWNER)
    assert res.status_code == 422
    own = f"/media/{TENANT_A.tenant_id}/logo/x.webp"
    assert (await client.put("/api/restaurant/branding", json={"logo_url": own}, headers=OWNER)).status_code == 200


@pytest.mark.asyncio
async def test_uploaded_files_are_served_with_long_caching(client: AsyncClient, crew, media_root):
    from app.main import app

    mount = next(r for r in app.routes if getattr(r, "name", "") == "media")
    old = mount.app.all_directories
    mount.app.all_directories = [str(media_root)]
    try:
        url = (
            await client.post("/api/media/item", files={"file": ("d.png", _image(), "image/png")}, headers=OWNER)
        ).json()["url"]
        res = await client.get(url)
        assert res.status_code == 200 and res.headers["content-type"] == "image/webp"
        assert "immutable" in res.headers["cache-control"]
    finally:
        mount.app.all_directories = old
