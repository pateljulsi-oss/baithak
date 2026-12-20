from app.config import get_settings
from app.repositories.base import EventRepository
from app.repositories.dynamodb import DynamoDBEventRepository
from app.repositories.memory import InMemoryEventRepository

_memory_repository = InMemoryEventRepository()
_dynamodb_repository: DynamoDBEventRepository | None = None


def get_repository() -> EventRepository:
    """Return the configured repository implementation (memory or DynamoDB)."""
    global _dynamodb_repository
    settings = get_settings()

    if settings.storage_backend == "memory":
        return _memory_repository

    if _dynamodb_repository is None:
        _dynamodb_repository = DynamoDBEventRepository(
            table_name=settings.dynamodb_table_name,
            region_name=settings.aws_region,
            endpoint_url=settings.dynamodb_endpoint_url,
        )
    return _dynamodb_repository