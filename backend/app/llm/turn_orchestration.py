"""Pure turn orchestration, evidence assembly and plan reconciliation helpers (L3_LLM)."""
from dataclasses import asdict
from itertools import zip_longest
import math
import re

from ..core.agent_schemas import AgentTurnRequest
from ..core.catalog_schemas import CitedSource
from ..core.guardrail import SALARY_REDACTION
from ..data.rag_store import DIM
from ..engines.advisor.dynamic_guide import get_major_guide, resolve_catalog_candidate, resolve_dynamic_chips
from ..engines.advisor.interview_engine import policy_appendix
from ..engines.agent_tools.action_builder import build_action_proposals
from ..engines.agent_tools.fallback_router import (
    OPTIONS, TOPICS, can_ask, card, categories, clarify_reply, count_for, exact_hours,
    fallback_tool_plan, merge_memory, positive_text, references, route_message, summarize,
    tool_allowed, turn_relation,
)
from ..engines.agent_tools.grounding_critic import repair_synthesis
from ..engines.agent_tools.registry import (
    EvidenceBundle, TOOLS, action_plugin_descriptors, add_row, tool_descriptors,
)
from ..engines.rag.hybrid_index import approved_bridges
from .agent_prompts import PlannerPlan, Synthesis
from .model_client import parse_json

RESULTS = {
    "lab": "recommended_labs",
    "outlet": "recommended_outlets",
    "competition": "recommended_competitions",
    "grad": "matched_graduate_programs",
    "company": "matched_companies",
    "direction": "recommended_directions",
}
REFUSAL = "我可以帮你核对公开的培养方案、科研方向和申请条件。请略去个人联系方式和商业报酬，告诉我想了解的岗位或专业。"

HARD_FILTERS = frozenset({
    "major_id", "target_transfer_major_id", "major_query", "current_semester",
    "college", "campus", "open_to_cross_majors", "excluded_keywords",
    "degree_preference", "suzhou_ecosystem_fit", "exclude_high_ai_risk",
    "exclude_heavy_coding", "exclude_hardware", "interview_prep",
    "city", "industry_sector", "tier", "hard_tech_track", "only_84_whitelist",
    "uses_408", "degree_type", "math_level", "policy_tabs",
    "grade", "month", "urgency", "include_playbook", "top_k",
})


def cited_sources(bundle):
    return [CitedSource(title=e.title, url=e.source_url, status=e.confidence_status, collected_at=e.collected_at)
            for e in bundle.evidence]


def response_fields(bundle):
    fields = {"cited_sources": cited_sources(bundle), "policy_cards": []}
    for e, r in zip(bundle.evidence, bundle.items):
        if e.entity_type in RESULTS:
            fields.setdefault(RESULTS[e.entity_type], []).append(r)
        elif e.entity_type == "playbook":
            fields["matched_playbook"] = r
        elif e.entity_type == "policy":
            fields["policy_cards"].append({k: r[k] for k in (
                "title", "summary", "policy_tab", "policy_view", "policy_target_tab", "policy_section_id",
                "source_url", "confidence_status", "collected_at", "official_policy_text") if r.get(k)})
    return fields


def valid_vector(value):
    return (isinstance(value, list) and len(value) == DIM and
            all(type(v) in (float, int) and -1000 < v < 1000 and math.isfinite(v) for v in value))


def action_plan(preview):
    """The artifact is the only source of task order, titles and minutes."""
    hours = preview["weekly_hours"]
    lines = [f"按每周{hours}小时安排：" if hours else "这周可以这样安排："]
    for i, task in enumerate(preview["tasks"], 1):
        minutes = task["minutes"]
        budget = f"{minutes}分钟" if minutes is not None else ""
        if minutes and minutes % 60 == 0:
            budget += f"（{minutes // 60}小时）"
        source = f" [{task['evidence_id']}]" if task["evidence_id"] else ""
        lines.append(f"{i}. {budget} {task['title']}{source}，产出：{task['deliverable']}。")
    return "\n".join(lines)


def balanced(results):
    groups = {}
    bundle = EvidenceBundle()
    for result in results:
        if result:
            for e, row in zip(result.evidence, result.items):
                groups.setdefault(e.entity_type, []).append((e, row))
    for group in zip_longest(*groups.values()):
        for pair in group:
            if pair:
                bundle.append(*pair)
    return bundle


def interview_evidence(report):
    bundle = EvidenceBundle()
    groups = [(kind, getattr(report, field)) for kind, field in (
        ("direction", "recommended_directions"), ("lab", "recommended_labs"),
        ("outlet", "recommended_outlets"), ("competition", "recommended_competitions"),
        ("policy", "policy_cards"))]
    for i, rows in enumerate(zip_longest(*(rows for _, rows in groups))):
        for (kind, _), item in zip(groups, rows):
            if item is None:
                continue
            if kind == "policy":
                add_row(bundle, kind, dict(item, entity_id=f"report_policy_{i}"), item.get("official_policy_text"))
            else:
                add_row(bundle, kind, item.model_dump())
            if bundle.hit_count == 8:
                return bundle
    return bundle


def prompt_evidence(bundle):
    return [{k: v for k, v in asdict(e).items()
             if k in ("eid", "entity_id", "entity_type", "title", "snippet", "match_level", "retrieval_hop", "matched_field", "matched_excerpt", "advisor_title")}
            for e in bundle.evidence[:8]]


def runtime_status_payload(client, index):
    return {
        "backend_mode": client.mode,
        "model_used": client.settings.agent_model if client.mode != "offline_hybrid" else "offline_hybrid",
        "vector_mode": index.store.vector_mode,
        "document_count": len(index.store.docs),
        "turn_timeout_ms": round(client.turn_timeout_s * 1000),
        "synth_model": client.synth_model,
        "lora_split_enabled": client.lora_split_enabled,
        "tools": list(TOOLS),
        "tool_descriptors": tool_descriptors(),
        "action_descriptors": action_plugin_descriptors(),
    }


def prepare_interview_synthesis(request, result, client_mode, guardrail):
    bundle = interview_evidence(result)
    profile = result.intake.model_dump(exclude={"extra_notes"})
    profile["step_notes"] = {k: v[:180] for k, v in profile["step_notes"].items()}
    profile["weekly_hours_num"] = exact_hours(result.intake.extra_notes) or exact_hours(result.intake.weekly_hours)
    if profile["weekly_hours_num"] is not None:
        profile["weekly_hours"] = f"{profile['weekly_hours_num']}小时"
    profile["extra_notes"] = result.intake.extra_notes[-360:]
    instruction = "直接回应学生最在意的问题。引用校内事实时写出条目名称和 citation。"
    if hours := profile["weekly_hours_num"]:
        instruction += f"明确写出每周{hours}小时，给出具体用时和可检验的产出，各项用时合计{hours}小时。"
    else:
        instruction += "按学生可用的时间安排实践。"
    payload, _ = guardrail.filter_fields(dict(
        message="请根据六步访谈给我具体诊断和本周安排。" + result.intake.step_notes.get(str(request.intake.step), "")[:240],
        profile=profile,
        memory=profile if client_mode == "cloud_proxy" else {},
        evidence=[dict(e, citation=f"[{e['eid']}]") for e in prompt_evidence(bundle)],
        instruction=instruction,
    ))
    return bundle, profile, payload


def finalize_interview_synthesis(raw, result, bundle, profile, payload_message, data, critic, synth_model):
    draft = Synthesis.model_validate(parse_json(raw))
    reply, _ = repair_synthesis(draft.reply, [], bundle.evidence, [])
    student_major = data.majors.get(result.intake.major_id or "")
    context_majors = [student_major.major_name] if student_major else ()
    if student_major:
        bundle.whitelist_delta.context_entities.add(student_major.major_name)
    bundle.whitelist_delta.weekly_hours_budget = profile["weekly_hours_num"]
    text, audit = critic.check(
        reply, bundle.whitelist_delta, payload_message,
        context_majors=context_majors,
        weekly_hours_budget=profile["weekly_hours_num"],
    )
    if audit.status == "fallback_evidence" or not re.search(r"\[E\d+\]", text):
        return result
    # These cards were sanitized by the interview engine, independently of the generated prose.
    text += policy_appendix(result.policy_cards, include_summaries=True)
    return result.model_copy(update={
        "reply": text,
        "diagnosis_summary": text,
        "cited_sources": cited_sources(bundle),
        "guardrail_passed": result.guardrail_passed and audit.guardrail_passed,
        "model_used": synth_model,
    })


def sanitize_turn_request(request: AgentTurnRequest, guardrail, data):
    clean, passed = guardrail.filter_fields(request.model_dump())
    clean["message"] = clean["message"][:1200].strip() or "请补充问题"
    if clean["selected_option_id"] not in {o[0] for _, _, choices in OPTIONS.values() for o in choices}:
        clean["selected_option_id"] = None
    model_name = (clean["model_name"] or "")[:120]
    clean["model_name"] = model_name if re.fullmatch(r"[A-Za-z0-9_./:-]+", model_name) else None
    clean["profile_context"] = clean["profile_context"][:6000]
    clean["history"] = clean["history"][-4:]
    for row in clean["history"]:
        row["content"] = row["content"][:260 if row["role"] == "assistant" else 1200]
    clean["session_memory"]["last_shown_entities"] = [
        {k: str(e[k])[:128] for k in ("eid", "entity_id", "entity_type", "title")}
        for e in clean["session_memory"]["last_shown_entities"]
        if all(isinstance(e.get(k), str) for k in ("eid", "entity_id", "entity_type", "title"))]
    for key, limit in (("weekly_hours", 40), ("academic_pace", 60)):
        clean["session_memory"][key] = clean["session_memory"][key][:limit]
    clean["completed_course_ids"] = [
        cid.strip() for cid in (clean.get("completed_course_ids") or ())
        if isinstance(cid, str) and re.fullmatch(r"[A-Za-z0-9_.-]{1,48}", cid.strip())
    ][:120]
    clean["guide_mode"] = bool(clean.get("guide_mode", False))
    req = AgentTurnRequest.model_validate(clean)
    salary = SALARY_REDACTION in req.message
    if salary:
        passed = False
        req.message = "。".join(
            p.strip(" ，,") for p in re.split(r"[？?。！!；;\n]", req.message.replace(SALARY_REDACTION, ""))
            if p.strip(" ，,")
        )
    relation = turn_relation(req)
    refs = references(req) if relation == "reference" else []
    memory = merge_memory(req, data, relation)
    return req, clean, passed, salary, relation, refs, memory


def build_turn_context(req, clean, memory, relation, refs, data):
    routed = route_message(req)
    requested = [e["entity_type"] for e in refs] or categories(routed) or categories(memory.active_topic)
    previous_terms = {w.lower() for w in req.session_memory.active_query_terms}
    changed = previous_terms and not previous_terms.intersection(w.lower() for w in memory.active_query_terms)
    history = [] if changed or relation in ("new_topic", "correction") else clean["history"]
    for i, row in enumerate(history):
        if row["role"] == "user" and positive_text(row["content"]).startswith(req.session_memory.active_topic or "\0"):
            history = history[i:]
            break
    scoped = memory.model_dump(exclude={"last_shown_entities"})
    scoped.update(goals=memory.active_goals, interests=memory.active_interests)
    major_guide = None
    selected = None
    if req.selected_candidate_id:
        guide = get_major_guide(req.major_id or memory.major_id, req.grade or memory.grade, data)
        selected, guide = resolve_catalog_candidate(req.selected_candidate_id, guide, data)
        if selected:
            major_guide = guide
            memory.major_id, memory.grade = guide.major_id, guide.grade
            refs.clear()
            requested = ["major" if selected.kind == "course" else selected.kind]
            if selected.kind == "direction":
                requested.extend(["lab", "competition"])
            scoped.update(major_id=memory.major_id, grade=memory.grade)
            history = []
    if not major_guide and req.guide_mode:
        major_guide = get_major_guide(memory.major_id, memory.grade, data)
    payload = dict(
        message=req.message,
        memory=scoped,
        history=history,
        profile_context=req.profile_context[:600],
        turn_relation=relation,
        requested_categories=requested,
        weekly_hours_num=memory.weekly_hours_num,
        requested_task_count=count_for(req.message, "任务|行动|小目标|件事儿?|事情|步"),
        referenced_entities=refs,
        guide_mode=req.guide_mode,
    )
    # Keep the local checklist useful, but send only catalog IDs needed for this turn.
    plan = data.majors.get(memory.major_id)
    valid_ids = {c.course_id for c in plan.courses} if plan else set()
    req.completed_course_ids = [cid for cid in dict.fromkeys(req.completed_course_ids) if cid in valid_ids]
    academic = re.search(r"培养方案|学分|先修|选课|课程|专业课|必修|补修|转专业|转到|转入|毕业要求|挂科|绩点|gpa|学业规划|辅修|已修", req.message, re.I)
    policy = re.search(r"参军|服兵役|兵役|征兵|入伍|退役|奖学|国奖|助学|资助", req.message)
    major_turn = (selected and selected.kind == "course") or "major" in categories(routed) or any(
        ref["entity_type"] == "major" for ref in refs
    )
    if req.completed_course_ids and not policy and (academic or req.guide_mode or major_turn):
        payload["completed_course_ids"] = req.completed_course_ids
    if major_guide:
        payload["controlled_candidates"] = [
            {
                "candidate_id": c.candidate_id,
                "kind": c.kind,
                "scope": c.scope,
                "label": c.label,
                "entity_id": c.entity_id,
            }
            for c in major_guide.controlled_candidates[:20]
        ]
    return routed, requested, major_guide, payload, selected


def controlled_calls(candidate, major_id, data):
    """Only the locally resolved candidate can pin retrieval to a catalog row."""
    if candidate.kind == "course":
        return [dict(name="query_major_plan", arguments=dict(major_id=major_id, current_semester=candidate.semester),
                     exact_id=candidate.entity_id)]
    if candidate.kind == "direction":
        direction = next(d for d in data.directions.directions if d.direction_id == candidate.entity_id)

        def search(name, keywords):
            query = " ".join([direction.name, *keywords, *direction.recommended_skills[:4]])[:1200]
            return dict(name=name, arguments=dict(query=query, top_k=3))
        return [search("search_labs_hybrid", direction.related_lab_keywords),
                search("search_competitions_hybrid", direction.related_comp_keywords)]
    name = {"competition": "search_competitions_hybrid", "lab": "search_labs_hybrid",
            "policy": "search_policy_hybrid"}[candidate.kind]
    return [dict(name=name, arguments=dict(query=candidate.label, top_k=1), exact_id=candidate.entity_id)]


def parse_and_reconcile_plan(raw, req, routed, requested, memory, relation, refs, data, registry, guardrail, selected=None):
    plan, dropped = None, 0
    raw_plan = raw.get("plan", raw) if isinstance(raw, dict) else {}
    proposed_candidates = raw_plan.get("recommended_candidates") if isinstance(raw_plan, dict) else None
    if not isinstance(proposed_candidates, list) and isinstance(raw, dict):
        proposed_candidates = raw.get("recommended_candidates") if isinstance(raw.get("recommended_candidates"), list) else None
    if selected:
        calls = controlled_calls(selected, memory.major_id, data)
        return dict(action="call_tools", calls=calls), False, 0, proposed_candidates
    try:
        parsed = PlannerPlan.model_validate(raw_plan)
        if parsed.recommended_candidates:
            proposed_candidates = [c.model_dump() for c in parsed.recommended_candidates]
        calls = []
        for call in parsed.calls:
            if call.name not in TOOLS or not tool_allowed(call.name, memory):
                dropped += 1
                continue
            args, clean_args = guardrail.filter_fields(call.arguments)
            fields = TOOLS[call.name][1].model_fields
            if "query" in fields and not args:
                args["query"] = req.message
            if "major_id" not in args and memory.major_id and ("query" in args or not args or call.name == "query_major_plan"):
                args["major_id"] = memory.major_id
            try:
                validated = registry.arguments(call.name, args).model_dump()
            except (ValueError, TypeError):
                dropped += 1
                continue
            calls.append(dict(
                name=call.name,
                arguments=validated,
                repaired=not clean_args or any(validated.get(k) != v for k, v in args.items()),
            ))
        if parsed.action == "call_tools" and calls:
            plan = dict(action="call_tools", calls=calls)
        elif parsed.action == "clarify" and can_ask(memory, parsed.target_slot):
            plan = dict(action="clarify", cards=[card(parsed.target_slot)])
        elif parsed.action in ("refuse", "direct_answer"):
            plan = dict(action=parsed.action)
    except (ValueError, TypeError, AttributeError, OverflowError):
        pass
    if plan and plan["action"] == "clarify" and (req.force_skip_clarify or memory.clarify_rounds_used >= 2):
        plan = None
    fallback = fallback_tool_plan(
        routed, memory, data, skip=req.force_skip_clarify,
        selected=req.selected_option_id, turn_relation=relation, refs=refs,
    )
    # A syntactically valid plan can still repeat the previous question or ignore structured hard filters.
    explicit = bool(requested and (
        relation == "correction" or refs or req.history or req.session_memory.active_topic or
        re.search(r"课题组|实验室|竞赛|企业|实习|转专业|奖学|政策|推免|408|岗位|校区|培养方案|总学分|毕业.{0,4}学分|多少学分|CCF\s*CSP|\bCSP\b|3dgs|nerf|vla|pinn|单细胞", routed, re.I)
    ))
    explicit |= bool(memory.active_query_terms and any(
        c["name"] == "search_labs_hybrid" for c in fallback.get("calls", [])
    ))
    if refs:
        # Free-form model filters must not displace a specifically referenced entry.
        plan = fallback
    elif explicit and fallback["action"] == "call_tools" and fallback["calls"]:
        expected = {c["name"]: c for c in fallback["calls"]}
        if plan and plan["action"] == "call_tools":
            seen_keys = set()
            matching = []
            for c in plan["calls"]:
                if c["name"] not in expected:
                    continue
                dedup_key = (c["name"],) if c["name"] == "search_labs_hybrid" else (c["name"], (c["arguments"].get("query") or "").strip().lower())
                if dedup_key in seen_keys:
                    continue
                seen_keys.add(dedup_key)
                matching.append(c)
            dropped += len(plan["calls"]) - len(matching)
            stale_terms = [
                s.lower() for s in (
                    *(req.session_memory.active_interests if relation == "correction" else ()),
                    *(req.session_memory.active_query_terms if relation == "correction" else ()),
                ) if s
            ]
            for c in matching:
                filters = expected[c["name"]]["arguments"]
                if c["name"] == "search_labs_hybrid":
                    expansions = approved_bridges(
                        filters.get("query", ""), c["arguments"].get("expanded_queries"), memory.excluded_terms
                    )
                    repaired = dict(filters, expanded_queries=expansions)
                    if not memory.top_k:
                        # Multiple proposed searches share a single subject and result cap.
                        count = c["arguments"].get("top_k", 3)
                        if count == 1:
                            count = len({x["arguments"].get("query") for x in plan["calls"] if x["name"] == c["name"]})
                        repaired["top_k"] = count
                    c["repaired"] = repaired != c["arguments"]
                    c["arguments"] = repaired
                    continue
                for k, v in filters.items():
                    if v is None or v == "" or v == []:
                        continue
                    if k == "query":
                        # Preserve strong model query & expanded_queries; only repair empty or stale-correction query.
                        current_q = (c["arguments"].get("query") or "").strip()
                        if not current_q or (stale_terms and any(t in current_q.lower() for t in stale_terms)):
                            c["arguments"][k], c["repaired"] = v, True
                    elif k == "known_skills":
                        if not c["arguments"].get("known_skills"):
                            c["arguments"][k] = v
                    elif k in HARD_FILTERS:
                        if c["arguments"].get(k) != v:
                            c["arguments"][k], c["repaired"] = v, True
            if matching:
                missing = [c for name, c in expected.items() if all(t["name"] != name for t in matching)]
                plan["calls"] = (matching + [dict(c, repaired=True) for c in missing])[:3]
                plan["calls"].sort(key=lambda c: list(expected).index(c["name"]))
            else:
                plan = None
        else:
            plan = None
    used_fallback = not plan
    return (plan if plan else fallback), used_fallback, dropped, proposed_candidates


def parse_synthesis_output(output, bundle, requested, quantities):
    draft = Synthesis.model_validate(parse_json(output))
    return repair_synthesis(draft.reply, draft.decision_tradeoffs, bundle.evidence, requested, quantities)


def build_clarify_artifacts(req, memory, major_guide, proposed_candidates, data, guardrail):
    guide_for_chips = major_guide or (get_major_guide(memory.major_id, memory.grade, data) if memory.major_id else None)
    dyn_chips = resolve_dynamic_chips(
        guide_for_chips, proposed_candidates, frozenset(), memory.excluded_terms, guardrail=guardrail
    )[0] if guide_for_chips and (req.guide_mode or proposed_candidates) else []
    clarify_proposals = build_action_proposals(req, memory, EvidenceBundle(), data) if (req.guide_mode or req.completed_course_ids) else []
    return clarify_reply(req.message), dyn_chips, clarify_proposals


def requested_quantities(routed, requested):
    return {kind: count_for(routed, TOPICS[kind]) for kind in requested if kind in TOPICS}


def summarize_bundle(bundle, memory, quantities):
    return summarize(bundle, memory, quantities)


def audit_and_finalize_turn(reply, cards, bundle, req, memory, data, critic, quantities, generated, count, hours, major_guide, proposed_candidates, guardrail):
    student_major = data.majors.get(memory.major_id)
    context_majors = [student_major.major_name] if student_major else ()
    if student_major:
        bundle.whitelist_delta.context_entities.add(student_major.major_name)
    bundle.whitelist_delta.weekly_hours_budget = memory.weekly_hours_num
    fields = ("option_title", "fit_for", "upside", "risk_warning")
    parts = [reply, *(getattr(c, k) for c in cards for k in fields)]
    badges = "".join(f"[{eid}]" if re.fullmatch(r"E\d+", eid) else "[E0]" for c in cards for eid in c.evidence_ids)
    joined = "\x1e".join(p.replace("\x1e", "") for p in [*parts, badges])
    cleaned, audit = critic.check(
        joined, bundle.whitelist_delta, req.message,
        context_majors=context_majors,
        weekly_hours_budget=memory.weekly_hours_num,
    )
    values = cleaned.split("\x1e")
    fell_back = False
    if audit.status == "fallback_evidence" or len(values) != len(parts) + 1:
        reply, cards = summarize(bundle, memory, quantities)
        fell_back = True
        audit.status = "fallback_evidence"
    else:
        reply = values[0]
        cards = [
            c.model_copy(update={
                **dict(zip(fields, values[1 + i * 4:5 + i * 4])),
                "evidence_ids": [e for e in c.evidence_ids if e in bundle.whitelist_delta.eids],
            })
            for i, c in enumerate(cards)
        ]

    action_proposals = build_action_proposals(req, memory, bundle, data, requested_count=count)
    weekly = next((p.preview for p in action_proposals if p.kind == "weekly_plan"), None)
    budget_repaired = False
    if weekly and (count or ((not generated or fell_back) and hours and re.search(r"周计划|本周任务|周安排|学习计划|时间分配", req.message))):
        canonical = action_plan(weekly)
        budget_repaired = reply != canonical
        fell_back = fell_back or budget_repaired
        reply, cards = canonical, []

    next_slot = next((k for k in ("weekly_hours", "academic_pace") if can_ask(memory, k)), "")
    follow_up = []
    if next_slot and not req.force_skip_clarify and memory.clarify_rounds_used < 2:
        memory.asked_slots.append(next_slot)
        follow_up = [card(next_slot)]

    labs = [e for e in bundle.evidence if e.entity_type == "lab"]
    if generated and labs and {e.match_level for e in labs} >= {"adjacent", "exact"}:
        reply += "\n\n" + " · ".join(
            ("直接命中" if e.match_level == "exact" else "邻近方向") + f" [{e.eid}]" for e in labs
        )
    if labs and not any(e.match_level == "exact" for e in labs) and "无直接命中" not in reply:
        label = "以下为邻近方向。" if any(e.match_level == "adjacent" for e in labs) else "仅满足筛选条件。"
        reply = "无直接命中。" + label + "\n\n" + reply

    guide_for_chips = major_guide or (
        get_major_guide(memory.major_id, memory.grade, data) if (memory.major_id and proposed_candidates) else None
    )
    dyn_chips = resolve_dynamic_chips(
        guide_for_chips, proposed_candidates, bundle.whitelist_delta.eids, memory.excluded_terms,
        evidence_entities={e.eid: e.entity_id for e in bundle.evidence},
    )[0] if guide_for_chips else []
    return reply, cards, audit, fell_back, budget_repaired, follow_up, dyn_chips, action_proposals
