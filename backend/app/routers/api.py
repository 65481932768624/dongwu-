"""API router aggregator composing domain sub-routers under /api/v1."""
from fastapi import APIRouter

from . import academic, advisor, auth, catalog, feedback, planner
from .deps import (  # noqa: F401
    AUTH_RATE_LIMIT,
    AUTH_RATE_WINDOW_SECONDS,
    PROXY_HEADERS,
    CorrectionLog,
    Data,
    bearer_token,
    check_auth_rate_limit,
    get_data,
    require_major,
    roster_import_allowed,
    split_query_list,
)

router = APIRouter(prefix="/api/v1")
router.include_router(auth.router)
router.include_router(academic.router)
router.include_router(catalog.router)
router.include_router(advisor.router)
router.include_router(planner.router)
router.include_router(feedback.router)
