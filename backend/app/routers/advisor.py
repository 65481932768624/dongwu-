"""Conversational AI advisor and 6-step guided interview endpoints."""
import asyncio
from contextlib import aclosing

from fastapi import APIRouter, Query, Request
from fastapi.responses import StreamingResponse

from ..engines.advisor import conduct_interview, get_major_guide
from ..schemas import (
    AgentStreamRequest,
    AgentTurnRequest,
    AgentTurnResponse,
    AdvisorChatRequest,
    AdvisorChatResponse,
    AdvisorInterviewRequest,
    AdvisorInterviewResponse,
    MajorGuideResponse,
)
from .deps import Data

router = APIRouter()


@router.post("/advisor/chat", response_model=AdvisorChatResponse)
async def advisor_chat(payload: AdvisorChatRequest, request: Request, data: Data):
    return await request.app.state.provider.chat(payload, data)


@router.post("/advisor/interview", response_model=AdvisorInterviewResponse)
async def advisor_interview(payload: AdvisorInterviewRequest, request: Request, data: Data):
    result = await asyncio.to_thread(conduct_interview, payload, data, request.app.state.guardrail)
    runtime = request.app.state.agent_runtime
    if result.completed and runtime.client.mode != "offline_hybrid":
        return await runtime.synthesize_interview(payload, result, data)
    return result


@router.post("/advisor/agent-turn", response_model=AgentTurnResponse)
async def advisor_agent_turn(payload: AgentTurnRequest, request: Request, data: Data):
    return await request.app.state.agent_runtime.turn(payload, data)


@router.post("/advisor/agent-stream", response_class=StreamingResponse)
async def advisor_agent_stream(payload: AgentStreamRequest, request: Request, data: Data):
    async def events():
        async with aclosing(request.app.state.react_runtime.stream_turn(payload, data)) as stream:
            async for event in stream:
                yield f"data: {event.model_dump_json(exclude_none=True)}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/advisor/agent-status")
def advisor_agent_status(request: Request):
    return request.app.state.agent_runtime.status()


@router.get("/advisor/major-guide", response_model=MajorGuideResponse)
def advisor_major_guide(
    data: Data,
    major_id: str = Query(default=""),
    grade: int = Query(default=1, ge=1, le=5),
):
    return get_major_guide(major_id, grade, data)
