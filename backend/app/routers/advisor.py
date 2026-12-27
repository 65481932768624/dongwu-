"""Conversational AI advisor and 6-step guided interview endpoints."""
from fastapi import APIRouter, Request

from ..engines.advisor import conduct_interview
from ..schemas import (
    AdvisorChatRequest,
    AdvisorChatResponse,
    AdvisorInterviewRequest,
    AdvisorInterviewResponse,
)
from .deps import Data

router = APIRouter()


@router.post("/advisor/chat", response_model=AdvisorChatResponse)
async def advisor_chat(payload: AdvisorChatRequest, request: Request, data: Data):
    return await request.app.state.provider.chat(payload, data)


@router.post("/advisor/interview", response_model=AdvisorInterviewResponse)
def advisor_interview(payload: AdvisorInterviewRequest, request: Request, data: Data):
    return conduct_interview(payload, data, request.app.state.guardrail)
