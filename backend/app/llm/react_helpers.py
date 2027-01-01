"""Turn-local input, native tool exchanges and public event projections."""
import json
import re

from ..core.agent_schemas import AgentPlanState, AgentPlanStepId, AgentStreamEvent, AgentStreamRequest
from ..core.guardrail import SALARY_REDACTION, normalized_text
from ..engines.agent_tools.followup_builder import build_dynamic_followups
from ..engines.agent_tools.redline_guardrail import _POLICY_NOTE, audit_redlines, clean_input
from ..engines.agent_tools.v22_tool_schemas import V22_TOOL_NAMES

_LABELS = {
    "plan_context": "整理问题与画布", "scout_retrieve": "查证校本资料",
    "strategist_reason": "分析学业方案", "deliver_canvas": "更新画布", "critic_audit": "核验答复与证据",
}
_PRIVATE = re.compile(r"(?:私人|个人|私下的?)(?:电话|手机|邮箱|微信|联系方式)|身份证号|家庭住址|个人隐私|手机号|微信号|私人住址")
_REQUEST = re.compile(r"告诉|给我|给出|发我|提供|想要|索要|查询|帮我查|查一?下|找出|列出|获取|多少|什么|打听|泄露|公开")
_PAY_REQUEST = re.compile(r"(?:薪资|工资|薪酬|月薪|年薪|报酬|收入|待遇|底薪|实习补贴|能拿|能赚).{0,12}(?:多少|几[千万kw]|范围|水平|区间|高吗)", re.I)
_END = re.compile(r"[。！？!\r\n]")
OMITTED_CLARIFICATION = (
    '{"title":"已省略","reason":"已省略","questions":'
    '[{"id":"omitted","question":"已省略","multi_select":false,"options":["选项一","选项二"]}]}'
)


def make_event(kind, **payload):
    return AgentStreamEvent(type=kind, payload=payload)


def _json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def should_refuse(raw, cleaned):
    raw = normalized_text(raw)
    if re.search("不要|不问|不需要|别提|无需|不涉及|如何保护|怎么保护", raw):
        return False
    return bool((_PRIVATE.search(raw) and (_REQUEST.search(raw) or raw.endswith("?")))
                or _PAY_REQUEST.search(raw)
                or (SALARY_REDACTION in cleaned and
                    (_REQUEST.search(raw) or not cleaned.replace(SALARY_REDACTION, "").strip(" ,。!?;"))))


def parse_native_call(call, guardrail, aliases):
    fn = call.get("function", {})
    if not isinstance(fn, dict):
        raise ValueError("Invalid function")
    name = fn.get("name")
    if name not in V22_TOOL_NAMES:
        raise ValueError("Unknown tool")
    args = fn.get("arguments", "{}")
    if isinstance(args, str):
        args = json.loads(args)
    if not isinstance(args, dict):
        raise ValueError("Invalid arguments")
    args = clean_input(args, guardrail, aliases)
    return name, args, _json(args)


def safe_text_delta(text, dispatcher):
    # Never send unreviewed tokens to the browser. A policy note is a whole
    # answer decision, so defer it to the final audit.
    return audit_redlines(text, dispatcher.evidence, dispatcher.guardrail, final=False)[0]


def plan_step(step_id: AgentPlanStepId, state: AgentPlanState):
    return make_event("plan_step", step_id=step_id, label=_LABELS[step_id], state=state)


def canvas_state(started, generated) -> AgentPlanState:
    if generated:
        return "completed"
    return "failed" if started else "skipped"


def prepare_failure_events(level, v25):
    events = [plan_step("plan_context", "failed")]
    events.extend(plan_step(step_id, "skipped") for step_id in (
        "scout_retrieve", "strategist_reason", "deliver_canvas", "critic_audit"))
    events.append(make_event("error", message="问题或画布内容清洗后格式无效，请简化后重试。"))
    extra = {"crisis_level": level, "partial": False} if v25 else {}
    events.append(make_event("done", reply="", backend_mode="offline_hybrid", model_used="", tool_steps=[],
                             evidence=[], artifacts=[], cited_sources=[], suggested_followups=[],
                             waiting_for_input=False, **extra))
    return events


def prepare_request(request, guardrail, aliases):
    # Memory must be checked in its original form before any lossy redaction.
    clean = clean_input(request.model_dump(exclude={"long_term_memory"}), guardrail, aliases)
    for row in clean["history"]:
        row["content"] = row["content"][:2400]
    req = AgentStreamRequest.model_validate(clean)
    messages = [*clean["history"][-24:], {"role": "user", "content": req.message}]
    return req, messages


def normalize_call_id(value, round_index, position, guardrail=None):
    if (isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", value)
            and (guardrail is None or clean_input(value, guardrail) == value)):
        return value
    return f"call_{round_index}_{position}"


def parse_batch(calls, index, guardrail, aliases):
    parsed, ids = [], set()
    for pos, call in enumerate(calls):
        try:
            name, args, arguments = parse_native_call(call, guardrail, aliases)
            call_id = normalize_call_id(call.get("id"), index, pos, guardrail)
        except (AttributeError, TypeError, ValueError, RecursionError):
            continue
        if call_id in ids:
            return []
        ids.add(call_id)
        parsed.append((call_id, name, args, arguments))
    # Clarifications interrupt the batch before any side effect.
    return sorted(parsed, key=lambda c: c[1] != "request_student_clarification")


def encode_tool_result(result):
    text = _json(result)
    if len(text) <= 6000:
        return text
    return _json({"summary": str(result.get("summary") or "结果已截断，请缩小条件重试。")[:900],
                  "hit_count": result.get("hit_count", 0), "truncated": True})


def build_assistant_exchange(final, executed):
    reasoning = final.get("reasoning_content")
    extra = {"reasoning_content": reasoning} if isinstance(reasoning, str) and reasoning else {}
    if not executed:
        return [{"role": "assistant", "content": "上次调用格式无效，请核对可用工具。", **extra}]
    calls, results = [], []
    for call_id, name, arguments, result in executed:
        calls.append({"id": call_id, "type": "function", "function": {"name": name, "arguments": arguments}})
        results.append({"role": "tool", "tool_call_id": call_id, "content": encode_tool_result(result)})
    return [{"role": "assistant", "content": "", "tool_calls": calls, **extra}, *results]


class SentenceBuffer:
    """Hold incomplete sentences so split private data is audited as a unit."""

    def __init__(self):
        self.raw = self.pending = ""

    def push(self, delta: str) -> list[str]:
        self.raw += delta
        self.pending += delta
        ends = list(_END.finditer(delta))
        if not ends:
            return []
        split = len(self.pending) - len(delta) + ends[-1].end()
        complete, self.pending = self.pending[:split], self.pending[split:]
        return [complete]

    def flush(self) -> str:
        tail, self.pending = self.pending, ""
        return tail

    def emitted(self) -> str:
        return self.raw[:-len(self.pending)] if self.pending else self.raw

    def drop_pending(self) -> None:
        if self.pending:
            self.raw = self.raw[:-len(self.pending)]
            self.pending = ""


def final_audit(reply, dispatcher, prior_text=()):
    corrected, audit = audit_redlines(reply, dispatcher.evidence, dispatcher.guardrail)
    if not prior_text:
        return corrected, audit
    _, prior_audit = audit_redlines("".join(prior_text), dispatcher.evidence, dispatcher.guardrail)
    existing = {n.code for n in audit.notices}
    extra = [n for n in prior_audit.notices if n.code not in existing]
    if not extra:
        return corrected, audit
    notices = [*audit.notices, *extra]
    status = "warning" if any(n.code == "POLICY_GUARANTEE" for n in notices) else "sanitized"
    if any(n.code == "POLICY_GUARANTEE" for n in extra) and _POLICY_NOTE not in corrected:
        corrected = (corrected + "\n\n" + _POLICY_NOTE) if corrected else _POLICY_NOTE
    return corrected, audit.model_copy(update={"status": status, "notices": notices, "guardrail_passed": False})


def answer_details(dispatcher, steps, generated, corrected, level):
    req = dispatcher.request
    suggestions = build_dynamic_followups([s["tool_name"] for s in steps if s["status"] == "ok"],
                                          generated.values(), dispatcher.evidence, req.active_skill_id, req.message)
    if level == "L2":
        suggestions = ["帮我写一句向辅导员求助的话。", "先核对最紧急的一项补修期限。", "哪些安排可以先暂停？"]
    sources = [{"eid": item["eid"], "title": item["title"], "url": item["source_url"],
                "status": item["confidence_status"], "collected_at": item["collected_at"]}
               for item in dispatcher.evidence if f"[{item['eid']}]" in corrected]
    return dict(cited_sources=sources, suggested_followups=suggestions)
