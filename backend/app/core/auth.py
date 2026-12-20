import hashlib
import secrets
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import boto3
import jwt
from botocore.exceptions import ClientError
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient

from app.config import Settings, get_settings

_bearer_scheme = HTTPBearer(auto_error=False)

DEV_ISSUER = "https://baithak-local-dev-auth.invalid"
DEV_CLIENT_ID = "baithak-local-dev-client"


class AuthError(Exception):
    """Raised when authentication fails (maps to HTTP 401)."""


class ForbiddenError(Exception):
    """Raised when an authenticated organiser lacks permission (maps to HTTP 403)."""


@dataclass
class AuthenticatedOrganiser:
    """Verified identity extracted strictly from a validated JWT."""

    sub: str
    email: str = ""
    username: str = ""
    token_use: str = "access"


class _DevAuthState:
    """In-memory RS256 keypair and user store for explicit local/test auth only."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._private_key = rsa.generate_private_key(
            public_exponent=65537, key_size=2048
        )
        self._public_key = self._private_key.public_key()
        self._users: dict[str, dict[str, str]] = {}
        self._revoked_jtis: set[str] = set()

    def register(self, email: str, password: str, name: str = "") -> str:
        norm_email = email.strip().lower()
        if not norm_email or "@" not in norm_email:
            raise AuthError("A valid email address is required.")
        if len(password) < 8:
            raise AuthError("Password must be at least 8 characters long.")
        with self._lock:
            if norm_email in self._users:
                raise AuthError("An account with this email already exists.")
            sub = "dev-" + hashlib.sha256(norm_email.encode("utf-8")).hexdigest()[:16]
            pw_hash = hashlib.sha256(password.encode("utf-8")).hexdigest()
            self._users[norm_email] = {
                "sub": sub,
                "email": norm_email,
                "name": name.strip() or norm_email.split("@")[0],
                "pw_hash": pw_hash,
            }
            return sub

    def issue_access_token(
        self,
        email: str,
        password: str,
        expires_minutes: int = 60,
    ) -> tuple[str, dict[str, str]]:
        norm_email = email.strip().lower()
        pw_hash = hashlib.sha256(password.encode("utf-8")).hexdigest()
        with self._lock:
            user = self._users.get(norm_email)
            if not user or user["pw_hash"] != pw_hash:
                raise AuthError("Invalid email or password.")
            now = datetime.now(timezone.utc)
            payload = {
                "sub": user["sub"],
                "email": user["email"],
                "username": user["email"],
                "iss": DEV_ISSUER,
                "client_id": DEV_CLIENT_ID,
                "token_use": "access",
                "jti": secrets.token_hex(12),
                "iat": int(now.timestamp()),
                "exp": int((now + timedelta(minutes=expires_minutes)).timestamp()),
            }
            token = jwt.encode(
                payload,
                self._private_key,
                algorithm="RS256",
                headers={"kid": "baithak-dev-kid"},
            )
            return token, user

    def revoke_jti(self, jti: str | None) -> None:
        if jti:
            with self._lock:
                self._revoked_jtis.add(jti)

    def is_revoked(self, jti: str | None) -> bool:
        if not jti:
            return False
        with self._lock:
            return jti in self._revoked_jtis

    def clear(self) -> None:
        with self._lock:
            self._users.clear()
            self._revoked_jtis.clear()


_dev_auth_state = _DevAuthState()
_jwks_clients: dict[str, PyJWKClient] = {}
_jwks_lock = threading.RLock()


def get_dev_auth_state() -> _DevAuthState:
    return _dev_auth_state


def _get_jwks_client(jwks_url: str) -> PyJWKClient:
    with _jwks_lock:
        client = _jwks_clients.get(jwks_url)
        if client is None:
            client = PyJWKClient(
                jwks_url,
                cache_jwk_set=True,
                lifespan=300,
                cache_keys=True,
                max_cached_keys=16,
            )
            _jwks_clients[jwks_url] = client
        return client


def verify_jwt_token(
    token: str,
    settings: Settings | None = None,
) -> AuthenticatedOrganiser:
    """Verify an RS256 Cognito JWT (signature via JWKS, iss, exp, token_use, client_id, sub)."""
    cfg = settings or get_settings()
    if not token or not token.strip():
        raise AuthError("Missing bearer token.")

    issuer = cfg.cognito_issuer()
    client_id = cfg.cognito_client_id

    if issuer and client_id:
        jwks_url = f"{issuer}/.well-known/jwks.json"
        try:
            jwk_client = _get_jwks_client(jwks_url)
            signing_key = jwk_client.get_signing_key_from_jwt(token)
            claims: dict[str, Any] = jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256"],
                issuer=issuer,
                options={
                    "require": ["sub", "exp", "iss", "token_use"],
                    "verify_signature": True,
                    "verify_exp": True,
                    "verify_iss": True,
                    "verify_aud": False,
                },
            )
        except jwt.ExpiredSignatureError as exc:
            raise AuthError("Authentication token has expired.") from exc
        except jwt.InvalidIssuerError as exc:
            raise AuthError("Token issuer does not match configured Cognito User Pool.") from exc
        except jwt.PyJWTError as exc:
            raise AuthError(f"Invalid authentication token: {exc}") from exc

        if claims.get("token_use") != "access":
            raise AuthError("Invalid token_use claim: expected an access token.")
        if claims.get("client_id") != client_id:
            raise AuthError("Token client_id does not match configured Cognito App Client.")

        sub = str(claims.get("sub", "")).strip()
        if not sub:
            raise AuthError("Token is missing required 'sub' claim.")

        return AuthenticatedOrganiser(
            sub=sub,
            email=str(claims.get("email", "")),
            username=str(claims.get("username", "")),
            token_use="access",
        )

    # Never allow local/dev auth fallback in production
    if cfg.environment == "prod" or not cfg.allow_dev_auth:
        raise AuthError(
            "Authentication is not configured for Cognito and dev auth is disabled."
        )

    try:
        claims = jwt.decode(
            token,
            _dev_auth_state._public_key,
            algorithms=["RS256"],
            issuer=DEV_ISSUER,
            options={
                "require": ["sub", "exp", "iss", "token_use", "client_id"],
                "verify_signature": True,
                "verify_exp": True,
                "verify_iss": True,
                "verify_aud": False,
            },
        )
    except jwt.ExpiredSignatureError as exc:
        raise AuthError("Authentication token has expired.") from exc
    except jwt.InvalidIssuerError as exc:
        raise AuthError("Token issuer is invalid.") from exc
    except jwt.PyJWTError as exc:
        raise AuthError(f"Invalid authentication token: {exc}") from exc

    if claims.get("token_use") != "access":
        raise AuthError("Invalid token_use claim: expected an access token.")
    if claims.get("client_id") != DEV_CLIENT_ID:
        raise AuthError("Token client_id is invalid.")
    if _dev_auth_state.is_revoked(claims.get("jti")):
        raise AuthError("Session has been signed out.")

    sub = str(claims.get("sub", "")).strip()
    if not sub:
        raise AuthError("Token is missing required 'sub' claim.")

    return AuthenticatedOrganiser(
        sub=sub,
        email=str(claims.get("email", "")),
        username=str(claims.get("username", "")),
        token_use="access",
    )


def get_current_organiser(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedOrganiser:
    """FastAPI dependency protecting all private organiser routes."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AuthError("Authentication required. Provide a Bearer access token.")
    return verify_jwt_token(credentials.credentials, settings=settings)


def authorize_event_access(owner_sub: str, organiser: AuthenticatedOrganiser) -> None:
    """Verify the authenticated organiser owns the requested event."""
    if not owner_sub or owner_sub != organiser.sub:
        raise ForbiddenError("You do not have permission to access this event.")


class AuthService:
    """Handles organiser sign-up, sign-in, and sign-out via Cognito or explicit local dev auth."""

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()

    def _use_cognito(self) -> bool:
        return bool(
            self._settings.cognito_region
            and self._settings.cognito_user_pool_id
            and self._settings.cognito_client_id
        )

    def _cognito_client(self) -> Any:
        return boto3.client("cognito-idp", region_name=self._settings.cognito_region)

    def register(self, email: str, password: str, name: str = "") -> dict[str, Any]:
        if self._use_cognito():
            client = self._cognito_client()
            attrs = [{"Name": "email", "Value": email.strip().lower()}]
            if name.strip():
                attrs.append({"Name": "name", "Value": name.strip()})
            try:
                resp = client.sign_up(
                    ClientId=self._settings.cognito_client_id,
                    Username=email.strip().lower(),
                    Password=password,
                    UserAttributes=attrs,
                )
                return {
                    "user_sub": resp.get("UserSub", ""),
                    "user_confirmed": bool(resp.get("UserConfirmed", False)),
                    "message": (
                        "Account created and ready to sign in."
                        if resp.get("UserConfirmed")
                        else "Account created. Please confirm your email verification code before signing in."
                    ),
                }
            except ClientError as exc:
                msg = exc.response.get("Error", {}).get("Message", "Registration failed.")
                raise AuthError(msg) from exc

        if self._settings.environment == "prod" or not self._settings.allow_dev_auth:
            raise AuthError("Registration requires Amazon Cognito in this environment.")

        sub = _dev_auth_state.register(email=email, password=password, name=name)
        return {
            "user_sub": sub,
            "user_confirmed": True,
            "message": "Local dev organiser account created.",
        }

    def confirm_registration(self, email: str, confirmation_code: str) -> dict[str, str]:
        if self._use_cognito():
            client = self._cognito_client()
            try:
                client.confirm_sign_up(
                    ClientId=self._settings.cognito_client_id,
                    Username=email.strip().lower(),
                    ConfirmationCode=confirmation_code.strip(),
                )
                return {"message": "Account confirmed. You may now sign in."}
            except ClientError as exc:
                msg = exc.response.get("Error", {}).get("Message", "Confirmation failed.")
                raise AuthError(msg) from exc
        if self._settings.environment == "prod" or not self._settings.allow_dev_auth:
            raise AuthError("Confirmation requires Amazon Cognito in this environment.")
        return {"message": "Local dev account is already confirmed."}

    def login(self, email: str, password: str) -> dict[str, Any]:
        if self._use_cognito():
            client = self._cognito_client()
            try:
                resp = client.initiate_auth(
                    ClientId=self._settings.cognito_client_id,
                    AuthFlow="USER_PASSWORD_AUTH",
                    AuthParameters={
                        "USERNAME": email.strip().lower(),
                        "PASSWORD": password,
                    },
                )
                result = resp.get("AuthenticationResult", {})
                return {
                    "access_token": result.get("AccessToken", ""),
                    "id_token": result.get("IdToken", ""),
                    "refresh_token": result.get("RefreshToken", ""),
                    "expires_in": int(result.get("ExpiresIn", 3600)),
                    "token_type": result.get("TokenType", "Bearer"),
                }
            except ClientError as exc:
                msg = exc.response.get("Error", {}).get("Message", "Invalid credentials.")
                raise AuthError(msg) from exc

        if self._settings.environment == "prod" or not self._settings.allow_dev_auth:
            raise AuthError("Sign-in requires Amazon Cognito in this environment.")

        token, user = _dev_auth_state.issue_access_token(email=email, password=password)
        return {
            "access_token": token,
            "id_token": "",
            "refresh_token": "",
            "expires_in": 3600,
            "token_type": "Bearer",
            "organiser_sub": user["sub"],
        }

    def logout(self, access_token: str) -> dict[str, str]:
        if self._use_cognito():
            client = self._cognito_client()
            try:
                client.global_sign_out(AccessToken=access_token)
                return {"message": "Signed out from Amazon Cognito."}
            except ClientError as exc:
                msg = exc.response.get("Error", {}).get("Message", "Sign-out failed.")
                raise AuthError(msg) from exc

        if self._settings.environment == "prod" or not self._settings.allow_dev_auth:
            raise AuthError("Sign-out requires Amazon Cognito in this environment.")

        try:
            claims = jwt.decode(
                access_token,
                _dev_auth_state._public_key,
                algorithms=["RS256"],
                options={"verify_exp": False, "verify_iss": False, "verify_aud": False},
            )
            _dev_auth_state.revoke_jti(claims.get("jti"))
        except jwt.PyJWTError:
            pass
        return {"message": "Signed out."}