import pytest

from app.config import get_settings
from app.core.auth import get_dev_auth_state
from app.repositories.factory import get_repository
from app.utils.rate_limit import get_rate_limiter


@pytest.fixture(autouse=True)
def reset_test_state(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENVIRONMENT", "local")
    monkeypatch.setenv("ALLOW_DEV_AUTH", "true")
    monkeypatch.setenv("STORAGE_BACKEND", "memory")
    get_settings.cache_clear()
    get_repository().clear()
    get_dev_auth_state().clear()
    get_rate_limiter().clear()