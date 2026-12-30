"""Conversational AI advisor and 6-step guided interview endpoints."""
import asyncio

from fastapi import APIRouter, Query, Request

from ..engines.advisor import conduct_interview, get_major_guide
from ..schemas import (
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
