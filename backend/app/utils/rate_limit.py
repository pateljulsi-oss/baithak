import threading
import time
from collections import defaultdict, deque

from fastapi import Request


class RateLimitExceededError(Exception):
    """Raised when a caller exceeds the configured request rate limit."""


class SlidingWindowRateLimiter:
    """
    Thread-safe in-memory sliding-window rate limiter per client key.

    Note: In multi-instance serverless deployments (e.g., AWS Lambda concurrency > 1),
    this limiter operates per-container/per-process only and is NOT globally shared.
    Cloud deployments rely on API Gateway DefaultRouteSettings throttling at the edge
    for shared cross-instance rate enforcement.
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str, max_requests: int, window_seconds: int = 60) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            q = self._hits[key]
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= max_requests:
                raise RateLimitExceededError(
                    "Too many requests. Please wait a moment and try again."
                )
            q.append(now)

    def clear(self) -> None:
        with self._lock:
            self._hits.clear()


_rate_limiter = SlidingWindowRateLimiter()


def get_rate_limiter() -> SlidingWindowRateLimiter:
    return _rate_limiter


def extract_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def mask_pii(value: str) -> str:
    """Return a short redacted marker so guest names/emails are never logged in plain text."""
    cleaned = value.strip()
    if len(cleaned) <= 2:
        return "***"
    return f"{cleaned[0]}***{cleaned[-1]}"