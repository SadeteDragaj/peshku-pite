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
    # Where invite links point (the frontend)
    PUBLIC_APP_URL: str = "http://localhost:5173"
    CORS_ORIGINS: list[str] = ["http://localhost:5173"]
    # Real-time: how long the event log is kept, and how many missed events a reconnecting
    # screen gets replayed before it is told to reload instead
    EVENT_RETENTION_HOURS: int = 48
    EVENT_REPLAY_LIMIT: int = 500
    # "json" (one JSON object per line, with restaurant_id / branch_id) or "text"
    LOG_FORMAT: str = "json"
    LOG_LEVEL: str = "INFO"
    # Pre-tenancy URLs (/t/7, /api/guest/…, /ws/orders without a slug) belong to this restaurant,
    # so printed QR codes and tablets set up before multi-tenancy keep working.
    LEGACY_TENANT_SLUG: str = "peshku-i-pite"

    # Demo only: lets the landing page open any table's menu without the tablet link.
    # Never enable in production – it hands out every table's device key.
    DEMO_MODE: bool = False

    # Uploaded images (logos, covers, dish photos): files under MEDIA_ROOT/<restaurant_id>/,
    # served at MEDIA_URL. In Docker this is a volume; any shared disk or object store mount works.
    MEDIA_ROOT: str = "media"
    MEDIA_URL: str = "/media"
    MEDIA_MAX_BYTES: int = 10 * 1024 * 1024

    # Stripe
    STRIPE_SECRET_KEY: str = ""
    STRIPE_PUBLISHABLE_KEY: str = ""
    STRIPE_WEBHOOK_SECRET: str = ""

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}


settings = Settings()
