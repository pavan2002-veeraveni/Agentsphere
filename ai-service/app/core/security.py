import hmac
from fastapi import Header, HTTPException, status
from app.core.config import get_settings


def verify_internal_token(
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
) -> str:
    """Validate service-to-service token when configured."""
    settings = get_settings()
    expected = settings.internal_service_token
    if not expected:
        return "unauthenticated-dev"
    if not x_internal_token or not hmac.compare_digest(x_internal_token, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal service token",
        )
    return x_internal_token
