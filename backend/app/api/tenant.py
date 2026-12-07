"""``GET /api/tenant/config`` – the public configuration of the tenant a page belongs to.

Public, no sign-in: the tenant comes from the subdomain, the ``X-Tenant`` header or
``?slug=`` (``app.core.tenant_resolver``). Inactive tenants get 403 ``tenant_inactive``.

Only what a browser needs to brand and shape the app: name, images, colours, font, language,
currency, time zone, features and the public settings. Nothing secret – ``settings.private``,
staff, devices and keys are never in it.
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.deps import guest_tenant
from app.core.tenant_config import Features, TenantSettings, read_features, read_settings
from app.models.tenant import Tenant
from app.services import theme

router = APIRouter()


class TenantConfigOut(BaseModel):
    slug: str
    name: str
    logo_url: str
    favicon_url: str
    cover_image_url: str
    primary_color: str
    secondary_color: str
    accent_color: str
    # Text colour that reads on the accent (ink or white, WCAG AA) – computed, not stored
    accent_ink: str
    font_family: str  # key, e.g. "outfit"
    font_stack: str  # the CSS font-family value
    default_language: str
    currency: str
    time_zone: str
    features: Features
    settings: TenantSettings


def tenant_config(tenant: Tenant) -> TenantConfigOut:
    font = tenant.font_family if tenant.font_family in theme.FONTS else theme.DEFAULT_FONT
    accent = tenant.accent_color if theme.HEX.match(tenant.accent_color or "") else theme.DEFAULT_ACCENT
    return TenantConfigOut(
        slug=tenant.slug,
        name=tenant.name,
        logo_url=tenant.logo_url,
        favicon_url=tenant.favicon_url or tenant.logo_url,
        cover_image_url=tenant.cover_image_url,
        primary_color=tenant.primary_color,
        secondary_color=tenant.secondary_color,
        accent_color=accent.upper(),
        accent_ink=theme.text_on(accent)[0],
        font_family=font,
        font_stack=theme.FONTS[font][1],
        default_language=tenant.default_language,
        currency=tenant.currency,
        time_zone=tenant.time_zone,
        features=read_features(tenant.features),
        settings=read_settings(tenant.settings),
    )


@router.get("/config", response_model=TenantConfigOut, summary="Name, branding, features and settings (public)")
async def get_config(tenant: Tenant = Depends(guest_tenant)):
    return tenant_config(tenant)
