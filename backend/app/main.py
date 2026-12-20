from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.auth import router as auth_router
from app.api.events import router as events_router
from app.api.planning import router as planning_router
from app.config import get_settings
from app.core.auth import AuthError, ForbiddenError
from app.repositories.base import (
    DuplicateEntityError,
    ImmutableRecordError,
    ImportFailedError,
    NotFoundError,
    RevisionConflictError,
)
from app.schemas.events import ErrorResponse
from app.utils.rate_limit import RateLimitExceededError


def create_app() -> FastAPI:
    """Create and configure the FastAPI application."""
    settings = get_settings()

    application = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="Explainable, comfort-aware wedding seating optimization API for Baithak.",
        docs_url="/docs",
        redoc_url="/redoc",
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.exception_handler(AuthError)
    async def handle_auth_error(_request: Request, exc: AuthError) -> JSONResponse:
        body = ErrorResponse(error_code="UNAUTHORIZED", message=str(exc))
        return JSONResponse(
            status_code=status.HTTP_401_UNAUTHORIZED,
            content=body.model_dump(),
            headers={"WWW-Authenticate": "Bearer"},
        )

    @application.exception_handler(ForbiddenError)
    async def handle_forbidden(_request: Request, exc: ForbiddenError) -> JSONResponse:
        body = ErrorResponse(error_code="FORBIDDEN", message=str(exc))
        return JSONResponse(
            status_code=status.HTTP_403_FORBIDDEN, content=body.model_dump()
        )

    @application.exception_handler(RateLimitExceededError)
    async def handle_rate_limit(
        _request: Request, exc: RateLimitExceededError
    ) -> JSONResponse:
        body = ErrorResponse(error_code="RATE_LIMITED", message=str(exc))
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS, content=body.model_dump()
        )

    @application.exception_handler(NotFoundError)
    async def handle_not_found(_request: Request, exc: NotFoundError) -> JSONResponse:
        body = ErrorResponse(error_code="NOT_FOUND", message=str(exc))
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content=body.model_dump())

    @application.exception_handler(RevisionConflictError)
    async def handle_revision_conflict(
        _request: Request, exc: RevisionConflictError
    ) -> JSONResponse:
        body = ErrorResponse(error_code="REVISION_CONFLICT", message=str(exc))
        return JSONResponse(status_code=status.HTTP_409_CONFLICT, content=body.model_dump())

    @application.exception_handler(DuplicateEntityError)
    async def handle_duplicate(_request: Request, exc: DuplicateEntityError) -> JSONResponse:
        body = ErrorResponse(error_code="DUPLICATE_ENTITY", message=str(exc))
        return JSONResponse(status_code=status.HTTP_409_CONFLICT, content=body.model_dump())

    @application.exception_handler(ImmutableRecordError)
    async def handle_immutable(_request: Request, exc: ImmutableRecordError) -> JSONResponse:
        body = ErrorResponse(error_code="IMMUTABLE_RECORD", message=str(exc))
        return JSONResponse(status_code=status.HTTP_409_CONFLICT, content=body.model_dump())

    @application.exception_handler(ImportFailedError)
    async def handle_import_failed(_request: Request, exc: ImportFailedError) -> JSONResponse:
        body = ErrorResponse(error_code="IMPORT_FAILED", message=str(exc))
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=body.model_dump(),
        )

    @application.exception_handler(ValueError)
    async def handle_value_error(_request: Request, exc: ValueError) -> JSONResponse:
        body = ErrorResponse(error_code="INVALID_INPUT", message=str(exc))
        return JSONResponse(status_code=status.HTTP_400_BAD_REQUEST, content=body.model_dump())

    @application.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        details = [
            f"{'.'.join(str(loc) for loc in err['loc'])}: {err['msg']}"
            for err in exc.errors()
        ]
        body = ErrorResponse(
            error_code="VALIDATION_ERROR",
            message="Request payload failed validation.",
            details=details,
        )
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content=body.model_dump(),
        )

    @application.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, _exc: Exception) -> JSONResponse:
        body = ErrorResponse(
            error_code="INTERNAL_ERROR",
            message="An unexpected internal error occurred.",
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content=body.model_dump(),
        )

    application.include_router(auth_router, prefix=settings.api_v1_prefix)
    application.include_router(events_router, prefix=settings.api_v1_prefix)
    application.include_router(planning_router, prefix=settings.api_v1_prefix)

    @application.get("/", tags=["Root"])
    def read_root() -> dict[str, str]:
        return {
            "message": "Baithak Backend API is running.",
            "health": f"{settings.api_v1_prefix}/health",
            "docs": "/docs",
        }

    @application.get(f"{settings.api_v1_prefix}/health", tags=["Health"])
    def health_check() -> dict[str, str]:
        return {
            "status": "ok",
            "service": settings.app_name,
            "version": settings.app_version,
            "environment": settings.environment,
            "storage_backend": settings.storage_backend,
        }

    return application


app = create_app()