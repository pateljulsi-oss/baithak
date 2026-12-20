from fastapi import APIRouter, Depends, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

from app.config import get_settings
from app.core.auth import (
    AuthError,
    AuthService,
    AuthenticatedOrganiser,
    get_current_organiser,
)
from app.repositories.factory import get_repository
from app.services.event_service import EventService
from app.utils.rate_limit import extract_client_ip, get_rate_limiter

router = APIRouter(tags=["Authentication & Public Lookup"])
_bearer_scheme = HTTPBearer(auto_error=False)


class RegisterRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=200)
    password: str = Field(..., min_length=8, max_length=128)
    name: str = Field(default="", max_length=120)


class ConfirmRegistrationRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=200)
    confirmation_code: str = Field(..., min_length=1, max_length=32)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=200)
    password: str = Field(..., min_length=1, max_length=128)


class PublicFindResponse(BaseModel):
    found: bool
    event_name: str | None = None
    guest_name: str | None = None
    table_name: str | None = None
    area_name: str | None = None
    message: str


@router.post("/auth/register", summary="Register a new wedding organiser account")
def register_organiser(payload: RegisterRequest, request: Request) -> dict:
    settings = get_settings()
    ip = extract_client_ip(request)
    get_rate_limiter().check(
        f"auth:{ip}", max_requests=settings.rate_limit_auth_per_minute
    )
    return AuthService(settings).register(
        email=payload.email, password=payload.password, name=payload.name
    )


@router.post("/auth/confirm", summary="Confirm Cognito email verification code")
def confirm_organiser(payload: ConfirmRegistrationRequest, request: Request) -> dict:
    settings = get_settings()
    ip = extract_client_ip(request)
    get_rate_limiter().check(
        f"auth:{ip}", max_requests=settings.rate_limit_auth_per_minute
    )
    return AuthService(settings).confirm_registration(
        email=payload.email, confirmation_code=payload.confirmation_code
    )


@router.post("/auth/login", summary="Sign in and receive a Bearer access token")
def login_organiser(payload: LoginRequest, request: Request) -> dict:
    settings = get_settings()
    ip = extract_client_ip(request)
    get_rate_limiter().check(
        f"auth:{ip}", max_requests=settings.rate_limit_auth_per_minute
    )
    return AuthService(settings).login(email=payload.email, password=payload.password)


@router.post("/auth/logout", summary="Sign out and revoke current access session")
def logout_organiser(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> dict:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AuthError("Provide a Bearer access token to sign out.")
    return AuthService(get_settings()).logout(credentials.credentials)


@router.get("/auth/me", summary="Return authenticated organiser identity")
def read_current_organiser(
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
) -> dict:
    return {
        "sub": organiser.sub,
        "email": organiser.email,
        "username": organiser.username,
    }


@router.get(
    "/public/find",
    response_model=PublicFindResponse,
    summary="Privacy-safe public Find-My-Table lookup (requires revocable event lookup token)",
)
def public_find_table(
    request: Request,
    token: str = Query(..., min_length=12, max_length=128),
    guest_name: str = Query(..., min_length=2, max_length=120),
) -> PublicFindResponse:
    settings = get_settings()
    ip = extract_client_ip(request)
    limiter = get_rate_limiter()
    # Apply both IP-wide throttling (blocks token-prefix rotation) and per-token-prefix throttling.
    limiter.check(
        f"public-ip:{ip}",
        max_requests=settings.rate_limit_public_per_minute * 2,
    )
    limiter.check(
        f"public:{ip}:{token[:8]}",
        max_requests=settings.rate_limit_public_per_minute,
    )
    svc = EventService(get_repository())
    result = svc.find_public_seat(raw_token=token, guest_name=guest_name)
    return PublicFindResponse(**result)