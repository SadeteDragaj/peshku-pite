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
    role: str = ""
    restaurant_slug: str = ""


class RestaurantBrief(BaseModel):
    id: str
    slug: str
    name: str


class MeResponse(BaseModel):
    id: str
    email: str
    full_name: str = ""
    role: str
    restaurant: RestaurantBrief
    created_at: datetime
