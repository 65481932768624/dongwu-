"""Student roster import and authentication endpoints."""
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool

from ..student_auth import (
    MAX_UPLOAD_BYTES,
    RosterFormatError,
    StudentLogin,
    StudentPasswordChange,
    read_roster,
    template_csv,
)
from .deps import bearer_token, check_auth_rate_limit, get_data, roster_import_allowed

router = APIRouter()


@router.post("/auth/import")
async def import_roster(request: Request, response: Response):
    if not roster_import_allowed(request):
        raise HTTPException(status_code=403, detail="请在本机导入或提供管理员令牌。")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="名单文件超过大小限制。")
        body.extend(chunk)
    try:
        records = await run_in_threadpool(read_roster, request.headers.get("Content-Type", ""), bytes(body))
    except RosterFormatError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    majors = (await run_in_threadpool(get_data, request)).majors_catalog.majors
    response.headers["Cache-Control"] = "no-store"
    return await run_in_threadpool(request.app.state.student_auth.import_records, records, majors)


@router.post("/auth/login")
def student_login(payload: StudentLogin, request: Request, response: Response):
    check_auth_rate_limit(request, f"login:{payload.student_id.strip()}")
    login = request.app.state.student_auth.login(payload.student_id, payload.password)
    if not login:
        raise HTTPException(status_code=401, detail="学号或密码错误。")
    response.headers["Cache-Control"] = "no-store"
    return login


@router.get("/auth/me")
def student_me(request: Request, response: Response):
    token = bearer_token(request)
    student = request.app.state.student_auth.me(token) if token else None
    response.headers["Cache-Control"] = "no-store"
    return {"authenticated": student is not None, "student": student}


@router.post("/auth/logout")
def student_logout(request: Request):
    if token := bearer_token(request):
        request.app.state.student_auth.logout(token)
    return {"authenticated": False}


@router.post("/auth/change-password")
def student_change_password(payload: StudentPasswordChange, request: Request, response: Response):
    token = bearer_token(request)
    check_auth_rate_limit(request, f"pw:{token[:12]}")
    student = (
        request.app.state.student_auth.change_password(token, payload.current_password, payload.new_password)
        if token else None
    )
    if not student:
        raise HTTPException(status_code=401, detail="会话已失效或当前密码错误。")
    response.headers["Cache-Control"] = "no-store"
    return {"authenticated": True, "student": student}


@router.get("/auth/roster/summary")
def roster_summary(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return request.app.state.student_auth.summary()


@router.get("/auth/template")
def roster_template():
    return Response(
        content=template_csv(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="suda-roster-template.csv"'},
    )
