from functools import lru_cache
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application configuration loaded from environment variables or a .env file."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    app_name: str = "Baithak Backend API"
    app_version: str = "0.1.0"
    environment: Literal["local", "dev", "prod"] = "local"
    api_v1_prefix: str = "/api/v1"

    # Persistence: local development uses 'memory' or 'dynamodb' + dynamodb_endpoint_url
    storage_backend: Literal["memory", "dynamodb"] = "memory"
    dynamodb_table_name: str = "baithak-events"
    dynamodb_endpoint_url: str | None = None
    aws_region: str | None = None

    # Optional AWS Step Functions parallel solver orchestration (cloud deployment)
    step_functions_state_machine_arn: str | None = None

    # Authentication (Amazon Cognito User Pools)
    cognito_region: str | None = None
    cognito_user_pool_id: str | None = None
    cognito_client_id: str | None = None
    # Must be explicitly enabled in local/test only; strictly rejected in prod
    allow_dev_auth: bool = False

    # CORS: allows your React + Vite frontend (port 3000) to call this API
    cors_origins: list[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
    ]

    # Solver, input & rate limits
    default_solver_time_budget_ms: int = 5000
    max_guests_per_event: int = 1000
    max_tables_per_event: int = 120
    rate_limit_public_per_minute: int = 30
    rate_limit_auth_per_minute: int = 20

    @model_validator(mode="after")
    def reject_dev_settings_in_production(self) -> "Settings":
        if self.environment == "prod" and self.allow_dev_auth:
            raise ValueError(
                "Security violation: allow_dev_auth cannot be enabled when environment='prod'."
            )
        if self.environment == "prod" and self.dynamodb_endpoint_url:
            raise ValueError(
                "Security violation: dynamodb_endpoint_url cannot be set when environment='prod'."
            )
        return self

    def cognito_issuer(self) -> str | None:
        if self.cognito_region and self.cognito_user_pool_id:
            return f"https://cognito-idp.{self.cognito_region}.amazonaws.com/{self.cognito_user_pool_id}"
        return None


@lru_cache
def get_settings() -> Settings:
    """Return a cached Settings object so .env is only read once."""
    return Settings()