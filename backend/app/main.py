from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import BACKEND_DIR, Settings
from .data_loader import DataLoader
from .core.guardrail import Guardrail
from .llm.provider import LLMProvider
from .data.rag_store import RagStore
from .llm.agent_runtime import AgentRuntime
from .llm.react_runtime import ReactAgentRuntime
from .routers.api import CorrectionLog, router
from .student_auth import StudentAuth


@asynccontextmanager
async def lifespan(app: FastAPI):
    state = app.state
    state.react_runtime = ReactAgentRuntime(state.settings, state.rag_store, state.guardrail, state.agent_runtime)
    try:
        yield
    finally:
        try:
            await state.react_runtime.aclose()
        finally:
            await state.agent_runtime.client.aclose()


def create_app(settings: Settings | None = None, *, correction_log_path: Path | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title="东吴学途参谋 SooPath Advisor", version="9.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.loader = DataLoader(settings.data_dir)
    app.state.student_auth = StudentAuth(settings.student_db_path)
    app.state.guardrail = Guardrail()
    app.state.provider = LLMProvider(settings, app.state.guardrail)
    app.state.rag_store = RagStore.load(settings.rag_index_dir)
    app.state.agent_runtime = AgentRuntime(settings, app.state.rag_store, app.state.guardrail)
    app.state.correction_log = CorrectionLog(correction_log_path or BACKEND_DIR / "corrections_log.jsonl")
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins,
                       allow_methods=["GET", "POST"], allow_headers=["*"])
    app.include_router(router)

    @app.get("/")
    def root():
        return {"service": "东吴学途参谋 SooPath Advisor", "status": "ok", "health": "/api/v1/health", "docs": "/docs"}

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        guardrail = request.app.state.guardrail
        # Validation errors otherwise echo invalid request values to clients.
        messages = {
            "missing": "请填写此项",
            "string_too_short": "内容不能为空",
            "string_too_long": "内容超出长度限制",
            "too_long": "条目数量超出限制",
            "invalid_source_url": "请填写有效的 HTTP 或 HTTPS 链接",
            "greater_than_equal": "数值低于允许范围",
            "less_than_equal": "数值超出允许范围",
            "finite_number": "请输入有限数值",
        }
        detail = []
        for error in exc.errors():
            path = error["loc"]
            if error["type"] == "extra_forbidden" and path:
                path = path[:-1]  # Unknown extra field names are user input too.
            detail.append({"type": error["type"], "msg": messages.get(error["type"], "格式不符合要求"),
                           "loc": [guardrail.filter_text(p)[0] if isinstance(p, str) else p for p in path]})
        return JSONResponse(status_code=422, content={"detail": detail})

    return app


app = create_app()
