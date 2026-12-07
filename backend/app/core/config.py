"""Centralised application settings loaded from environment / .env file."""

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    PROJECT_NAME: str = "Tablio API"
    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/ordering"
    SECRET_KEY: str = "change-me-in-production"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    # Paired kitchen tablets stay signed in this long (revocable any time)
    DEVICE_TOKEN_EXPIRE_DAYS: int = 365
    # The frontend's address (tablet links, QR codes)
    PUBLIC_APP_URL: str = "http://localhost:5173"
    CORS_ORIGINS: list[str] = ["http://localhost:5173"]
    # Real-time: how long the event log is kept, and how many missed events a reconnecting
    # screen gets replayed before it is told to reload instead
    EVENT_RETENTION_HOURS: int = 48
    EVENT_REPLAY_LIMIT: int = 500
    # "json" (one JSON object per line, with tenant_id) or "text"
    LOG_FORMAT: str = "json"
    LOG_LEVEL: str = "INFO"
    # Pre-tenancy URLs (/t/7, /api/guest/…, /ws/orders without a slug) belong to this tenant,
    # so printed QR codes and tablets set up before multi-tenancy keep working.
    LEGACY_TENANT_SLUG: str = "peshku-i-pite"

    # Demo only: lets the landing page open any table's menu without the tablet link.
    # Never enable in production – it hands out every table's device key.
    DEMO_MODE: bool = False

    # Uploaded images (logos, covers, dish photos): files under MEDIA_ROOT/<tenant_id>/,
    # served at MEDIA_URL. In Docker this is a volume; any shared disk or object store mount works.
    MEDIA_ROOT: str = "media"
    MEDIA_URL: str = "/media"
    MEDIA_MAX_BYTES: int = 10 * 1024 * 1024

    # Tenant lookups (slug / subdomain → tenant) are cached in memory this long
    TENANT_CACHE_SECONDS: int = 300
    # Tenants with a ``subdomain`` are also reached at <subdomain>.<APP_DOMAIN> (e.g. "tablio.app").
    # Empty: subdomains are only matched as full host names.
    APP_DOMAIN: str = ""

    # Stripe (old payments table; no billing yet)
    STRIPE_SECRET_KEY: str = ""
    STRIPE_PUBLISHABLE_KEY: str = ""
    STRIPE_WEBHOOK_SECRET: str = ""

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}


settings = Settings()
