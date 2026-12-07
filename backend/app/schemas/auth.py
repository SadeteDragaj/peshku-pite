"""Pydantic schemas for authentication endpoints."""

from datetime import datetime

from pydantic import BaseModel, EmailStr


class LoginRequest(BaseModel):
    email: EmailStr
    password: str
    # Restaurant slug to sign into; omitted = the user's first restaurant
    restaurant: str | None = None


class RefreshRequest(BaseModel):
    refresh_token: str


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    role: str = ""  # owner | manager | waiter | kitchen | superadmin
    restaurant_slug: str = ""  # empty for a platform (super-admin) sign-in


class RestaurantBrief(BaseModel):
    id: str
    slug: str
    name: str
    status: str = "active"  # trial | active | suspended
    live: bool = True  # False while a new restaurant is still being set up (onboarding)
    is_demo: bool = False


class MeResponse(BaseModel):
    id: str
    email: str
    full_name: str = ""
    role: str
    restaurant: RestaurantBrief
    created_at: datetime
    # What the UI may offer; the API enforces it regardless (app.core.permissions)
    permissions: list[str] = []
    branch_ids: list[str] = []  # empty = every branch
    is_device: bool = False  # a paired kitchen display, not a person
    # Set when this is Tablio support on time-limited access: when that access ends
    support_until: datetime | None = None
