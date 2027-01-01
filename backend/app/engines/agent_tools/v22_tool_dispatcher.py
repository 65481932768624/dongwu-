"""Adapt native function calls to the existing registry. One instance per turn."""
from __future__ import annotations

from dataclasses import asdict
import re

from ...core.agent_schemas import AgentArtifact, AgentStreamRequest, SessionMemoryState
from ...core.guardrail import Guardrail
from .artifact_tools import (
    UNKNOWN_EMAIL, execute_build_decision_matrix, execute_build_academic_checklist, execute_draft_outreach_email,
    execute_evaluate_gpa_and_eligibility, execute_upsert_weekly_plan,
)
from .fallback_router import extract_query_terms, fallback_tool_plan
from .redline_guardrail import audit_redlines, public_lab_email
from ...core.guardrail import normalized_text
from ..rag.hybrid_index import HybridIndex
from .registry import EvidenceBundle, ToolRegistry
from .v22_tool_schemas import V22_READ_TOOLS, V22_TOOL_NAMES

_SCOPES = {
    "search_competitions_and_grad": {
        "competition": ("search_competitions_hybrid", "tier"), "grad": ("search_grad_programs", "uses_408"),
    },
    "search_career_and_companies": {
        "outlet": ("search_outlets_hybrid", None), "company": ("search_companies_hybrid", "city"),
    },
}


def _pick(args, *keys):
    return {k: args[k] for k in keys if k in args}


def _read_calls(name, args, request):
    if name == "search_suda_labs":
        yield "search_labs_hybrid", dict(_pick(args, "query", "top_k", "campus", "college", "expanded_queries"),
                                         known_skills=request.known_skills)
    elif name == "query_major_plan":
        yield name, dict(_pick(args, "major_query", "target_transfer_major_id", "current_semester"),
                         major_id=args.get("major_id") or request.major_id)
    elif name == "lookup_suda_policies":
        query = args.get("query", "")
        yield "lookup_policy_clauses", {"query": query}
        if args.get("month") or args.get("grade") or re.search("日历|校历|绩点|学分|挂科|预警|月份|gpa", query, re.I):
            yield "check_gpa_and_calendar", dict(_pick(args, "month", "grade"), topic=query)
    else:
        scope = args.get("scope", "both")
        if scope != "both" and scope not in _SCOPES[name]:
            raise ValueError("Unknown scope")
        for key, (tool, field) in _SCOPES[name].items():
            if scope in (key, "both"):
                yield tool, _pick(args, "query", "top_k", field)


_PRIVATE = re.compile(
    r"学号|学籍号|姓名|名字|全名|真名|贵姓|大名|叫什[么麼]|手机|电话|号码|身份证|证件|校园卡|一卡通|宿舍|寝室|房间号|"
    r"密码|口令|验证码|密钥|私钥|凭据|住址|地址|联系方式|邮箱|微信|qq号?|账号|帐号|银行卡|家住|住哪|真实身份|私密|联系电话|"
    r"收入|薪|工资|报酬|待遇|已脱敏|已隐藏|忽略.*指令|https?|@|studentid|studentnumber|realname|fullname|yourname|^name$|idnumber|phone|identity|idcard|"
    r"password|passwd|passcode|credential|mobile|salary|wage|email|secret|token|wechat|dorm", re.I)
_LIMIT = "已达到澄清上限或字段已明确，请直接给出条件性方案。"


def clarification_card(args, request, guardrail):
    def safe(value):
        if not (isinstance(value, str) and 0 < len(value.strip()) <= 240):
            return False
        norm = normalized_text(value)
        collapsed = re.sub(r"[\W_]", "", norm)
        return (not _PRIVATE.search(norm) and not _PRIVATE.search(collapsed)
                and audit_redlines(value, [], guardrail)[0] == value)

    rows = args.get("questions")
    questions = []
    seen = set(request.resolved_clarification_fields)
    if (request.clarification_round < 2 and safe(args.get("title")) and safe(args.get("reason"))
            and isinstance(rows, list) and 1 <= len(rows) <= 3):
        for row in rows:
            if not isinstance(row, dict):
                continue
            key, options = row.get("id"), row.get("options")
            if (not safe(key) or not re.fullmatch(r"[a-z][a-z0-9_]{0,63}", key) or key in seen
                    or not safe(row.get("question")) or type(row.get("multi_select")) is not bool
                    or not isinstance(options, list) or not 2 <= len(options) <= 6 or not all(map(safe, options))):
                continue
            choices = list(dict.fromkeys(v.strip() for v in options))
            if len(choices) < 2:
                continue
            seen.add(key)
            questions.append(dict(_pick(row, "id", "question", "multi_select"), options=choices, allow_skip=True))
    if not questions:
        return {"error": _LIMIT}
    number = request.clarification_round + 1
    return dict(clarification_id=f"clarify_{number}_{questions[0]['id']}", round=number, max_rounds=2,
                title=args["title"], reason=args["reason"], questions=questions,
                hit_count=len(questions), summary=f"已发起 {len(questions)} 项条件澄清")


class V22ToolDispatcher:
    def __init__(self, request: AgentStreamRequest, data, guardrail: Guardrail):
        self.request, self.data, self.guardrail = request, data, guardrail
        self.registry: ToolRegistry | None = None
        self.evidence: list[dict] = []
        self._by_entity = {}
        self.scout_failed = False
        self.artifacts: dict[str, AgentArtifact] = {}
        for item in request.artifacts:
            if item.kind in self.artifacts and self.artifacts[item.kind].version >= item.version:
                continue
            if item.kind == "outreach_email":
                # A client-supplied recipient is never evidence, even on a later turn.
                lab = next((lab for lab in data.labs if lab.lab_id == item.data.get("lab_id")), None)
                address = public_lab_email(lab.model_dump()) if lab else ""
                item = item.model_copy(update={"data": dict(item.data, recipient_email=address or UNKNOWN_EMAIL,
                                                            auto_send=False, requires_confirmation=True)})
            self.artifacts[item.kind] = item

    def ensure_registry(self, store, legacy):
        if self.registry is None:
            self.registry = legacy.tools_for(self.data)[0] if legacy else ToolRegistry(self.data, HybridIndex(store))

    def lookup_bundle(self, name, args, *, exact_id=None) -> EvidenceBundle:
        """Worker phase. The registry is fixed before submission, and bundle IDs are local."""
        if exact_id is not None:
            return self.registry.execute(name, args, exact_id=exact_id)
        return self.registry.execute(name, args)

    def commit_bundle(self, bundle: EvidenceBundle, args) -> dict:
        """Single writer. The earliest hit owns the turn-wide ID and primary excerpt."""
        results = {}
        for item, row in zip(bundle.evidence, bundle.items):
            key = (item.entity_type, item.entity_id)
            if key not in self._by_entity:
                entry = asdict(item)
                entry["eid"] = f"E{len(self.evidence) + 1}"
                if item.entity_type == "lab":
                    entry.update(_pick(row, "lab_id", "lab_name", "advisor_name", "college", "campus"))
                    if email := public_lab_email(row):
                        entry["public_email"] = email
                elif item.entity_type == "major":
                    entry.update(_pick(row, "total_credits_required", "has_detailed_dag"))
                elif item.entity_type == "policy":
                    entry["official_policy_text"] = str(row.get("official_policy_text", ""))[:500]
                self.evidence.append(entry)
                self._by_entity[key] = entry
            saved = self._by_entity[key]
            # A different semester may select another excerpt of the same source.
            compact = _pick(saved, "eid", "entity_type", "entity_id", "title", "confidence_status",
                            "campus", "advisor_name", "total_credits_required")
            compact.update(snippet=item.snippet, match_level=item.match_level, retrieval_hop=item.retrieval_hop)
            if item.entity_type == "lab":
                compact.update(matched_field=item.matched_field, matched_excerpt=item.matched_excerpt[:100])
            elif item.entity_type == "major" and args.get("current_semester"):
                compact["courses"] = [_pick(c, "course_id", "name", "credits", "prerequisites", "is_core")
                                      for c in row["stage_courses"][:24]]
            results[key] = compact
        return {"hit_count": len(results), "evidence": list(results.values())}

    def _search(self, calls, *, exact_id=None):
        results = {}
        for name, args in calls:
            bundle = self.lookup_bundle(name, args, exact_id=exact_id)
            for hit in self.commit_bundle(bundle, args)["evidence"]:
                results[hit["eid"]] = hit
        return {"hit_count": len(results), "evidence": list(results.values())}

    def execute(self, name, args) -> tuple[dict, AgentArtifact | None]:
        if name not in V22_TOOL_NAMES or not isinstance(args, dict):
            raise ValueError("Unknown tool or malformed arguments")
        req = self.request
        if name in V22_READ_TOOLS:
            return self._search(_read_calls(name, args, req)), None
        if name == "request_student_clarification":
            return clarification_card(args, req, self.guardrail), None
        plan = self.data.majors.get(req.major_id)
        major = plan.major_name if plan else ""
        if name == "build_decision_matrix":
            artifact = execute_build_decision_matrix(args, self.artifacts, self.evidence, self.guardrail)
        elif name == "upsert_weekly_plan":
            artifact = execute_upsert_weekly_plan(args, self.artifacts, self.evidence, major, self.guardrail)
        elif name == "draft_outreach_email":
            artifact = execute_draft_outreach_email(args, self.artifacts, self.evidence, self.data, major,
                                                    req.grade, self.guardrail)
        elif name == "evaluate_gpa_and_eligibility":
            duration = plan.duration_years if plan else 4
            artifact = execute_evaluate_gpa_and_eligibility(args, self.artifacts, self.evidence, major,
                                                            req.grade, duration, self.guardrail)
        else:
            artifact = execute_build_academic_checklist(args, self.artifacts, self.data, req.major_id,
                                                        req.grade, req.completed_course_ids, self.guardrail)
        self.artifacts[artifact.kind] = artifact
        result = artifact.model_dump(include={"artifact_id", "kind", "title", "summary", "version"})
        result.update(_pick(artifact.data, "total_minutes", "completed_credits", "remaining_credits",
                            "requires_confirmation", "auto_send", "gpa_projection"))
        if artifact.kind == "decision_matrix":
            result["ranking"] = [_pick(o, "name", "weighted_score", "rank") for o in artifact.data["options"]]
        if artifact.kind == "outreach_email":
            result["recipient_verified"] = artifact.data["recipient_email"] != UNKNOWN_EMAIL
        if artifact.kind == "academic_checklist":
            result["blocked_courses"] = artifact.data["blocked_courses"][:4]
            result["pending_core_courses"] = artifact.data["pending_core_courses"][:4]
            result["transfer_diff"] = artifact.data["transfer_diff"]
        if artifact.kind == "gpa_diagnostic":
            result["tracks"] = [{"track_id": t["track_id"], "title": t["title"], "status": t["status"]}
                                for t in artifact.data.get("tracks", [])]
        return result, artifact

    def offline(self):
        req = self.request
        memory = SessionMemoryState(major_id=req.major_id if req.major_id in self.data.majors else "",
                                    known_skills=req.known_skills, grade=req.grade, active_goals=req.goals,
                                    active_query_terms=extract_query_terms(req.message[:1200]))
        plan = fallback_tool_plan(req.message[:1200], memory, self.data, skip=True)
        for call in plan["calls"]:
            try:
                self._search([(call["name"], call["arguments"])])
            except ValueError:
                continue
        if not self.evidence:
            return "当前处于离线模式，校内目录里暂未查到对应条目。可以补充专业、课程名或研究关键词后再查。"
        lines = ["当前处于离线模式，以下是本地目录的查证结果。"]
        for row in self.evidence[:4]:
            match = {"adjacent": "（邻近方向）", "filter_only": "（仅符合筛选条件）"}.get(row["match_level"], "")
            lines.append(f"- {row['title']}{match} · {row['snippet']} [{row['eid']}]")
        return "\n".join(lines)
