"""One stateless turn. The caller owns session memory, the catalog owns facts."""
import asyncio
from dataclasses import asdict
from itertools import zip_longest
import logging
import math
import re
from threading import Lock
from time import monotonic, perf_counter

from ..core.agent_schemas import AgentTurnRequest, AgentTurnResponse, GroundingAudit, ToolTraceStep
from ..core.catalog_schemas import CitedSource
from ..core.guardrail import SALARY_REDACTION
from ..data.rag_store import BGE, DIM
from ..engines.advisor.dynamic_guide import get_major_guide, resolve_dynamic_chips
from ..engines.advisor.interview_engine import policy_appendix
from ..engines.agent_tools.action_builder import build_action_proposals
from ..engines.agent_tools.fallback_router import (
    ADVICE, OPTIONS, TOPICS, can_ask, tool_allowed, card, categories, clarify_reply, count_for, exact_hours,
    fallback_tool_plan, merge_memory, positive_text, references, route_message, summarize, turn_relation,
)
from ..engines.agent_tools.grounding_critic import CatalogEntityIndex, GroundingCritic, repair_synthesis
from ..engines.agent_tools.registry import (
    EvidenceBundle, TOOLS, ToolRegistry, action_plugin_descriptors, add_row, tool_descriptors,
)
from ..engines.rag.hybrid_index import HybridIndex, approved_bridges
from .agent_prompts import PlannerPlan, Synthesis
from .model_client import ModelClient, parse_json

RESULTS = {"lab": "recommended_labs", "outlet": "recommended_outlets", "competition": "recommended_competitions",
           "grad": "matched_graduate_programs", "company": "matched_companies", "direction": "recommended_directions"}
REFUSAL = "我可以帮你核对公开的培养方案、科研方向和申请条件。请略去个人联系方式和商业报酬，告诉我想了解的岗位或专业。"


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


def matches_budget(reply, count, hours):
    tasks = re.split(r"(?:^|\n)\s*(?:任务)?[一二三四五1-5][.:、：)）]", reply)[1:]
    if len(tasks) != count:
        return False
    if not hours:
        return True
    durations = [re.search(r"(\d+(?:\.\d+)?)\s*(小时|分钟)", t) for t in tasks]
    return bool(re.search(fr"(?<!\d){hours}\s*小时", reply) and all(durations) and
                sum(float(m[1]) * (60 if m[2] == "小时" else 1) for m in durations) == hours * 60)


def action_plan(evidence, count, hours):
    tasks = [ADVICE[evidence[0].entity_type][1], "把要补的技能和已有作品逐项对照，选出一个缺口",
             "围绕缺口完成一个小练习，保存一份可展示的成果", "请同学试用并记录反馈", "复盘本周成果，列出下周优先项"]
    if evidence[0].entity_type == "company":
        tasks[1] = "对照岗位要求改一版简历，标出能证明每项技能的经历"
    lines = [f"按每周{hours}小时安排：" if hours else "这周可以这样安排："]
    for i, task in enumerate(tasks[:count]):
        e = evidence[i % len(evidence)]
        if i and e.entity_type != evidence[0].entity_type:
            task = ADVICE[e.entity_type][1]
        budget = (f"（{hours // count}小时）" if hours % count == 0 else f"（{hours * 60 // count}分钟）") if hours else ""
        lines.append(f"{i+1}. {e.title} [{e.eid}]{budget}，{task}。")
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


HARD_FILTERS = frozenset({
    "major_id", "target_transfer_major_id", "major_query", "current_semester",
    "college", "campus", "open_to_cross_majors", "excluded_keywords",
    "degree_preference", "suzhou_ecosystem_fit", "exclude_high_ai_risk",
    "exclude_heavy_coding", "exclude_hardware", "interview_prep",
    "city", "industry_sector", "tier", "hard_tech_track", "only_84_whitelist",
    "uses_408", "degree_type", "math_level", "policy_tabs",
    "grade", "month", "urgency", "include_playbook", "top_k",
})


class AgentRuntime:
    def __init__(self, settings, store, guardrail):
        self.client, self.guardrail = ModelClient(settings), guardrail
        self.index = HybridIndex(store)
        self.registry = None
        self.lock = Lock()
        self.critic = GroundingCritic(CatalogEntityIndex.from_store(store), guardrail)

    def status(self):
        return {"backend_mode": self.client.mode, "model_used": self.client.settings.agent_model
                if self.client.mode != "offline_hybrid" else "offline_hybrid",
                "vector_mode": self.index.store.vector_mode, "document_count": len(self.index.store.docs),
                "turn_timeout_ms": round(self.client.turn_timeout_s*1000), "synth_model": self.client.synth_model,
                "lora_split_enabled": self.client.lora_split_enabled, "tools": list(TOOLS),
                "tool_descriptors": tool_descriptors(),
                "action_descriptors": action_plugin_descriptors()}

    def tools_for(self, data):
        with self.lock:
            if self.registry is None or self.registry.data is not data:
                self.registry = ToolRegistry(data, self.index)
                self.critic = GroundingCritic(CatalogEntityIndex.from_snapshot(data), self.guardrail)
            return self.registry, self.critic

    async def synthesize_interview(self, request, result, data):
        if not result.completed or self.client.mode == "offline_hybrid":
            return result
        try:
            deadline = monotonic() + self.client.turn_timeout_s
            registry, critic = await asyncio.to_thread(self.tools_for, data)
            bundle = interview_evidence(result)
            profile = result.intake.model_dump(exclude={"extra_notes"})
            if not bundle.hit_count or critic.verify_claim(result.intake.extra_notes, registry):
                return result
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
            payload, _ = self.guardrail.filter_fields(dict(
                message="请根据六步访谈给我具体诊断和本周安排。" + result.intake.step_notes.get(str(request.intake.step), "")[:240],
                profile=profile, memory=profile if self.client.mode == "cloud_proxy" else {}, evidence=[dict(e, citation=f"[{e['eid']}]") for e in prompt_evidence(bundle)],
                instruction=instruction))
            raw = await self.client.complete("interview_synthesize", payload, deadline=deadline)
            draft = Synthesis.model_validate(parse_json(raw))
            reply, _ = repair_synthesis(draft.reply, [], bundle.evidence, [])
            student_major = data.majors.get(result.intake.major_id or "")
            context_majors = [student_major.major_name] if student_major else ()
            if student_major:
                bundle.whitelist_delta.context_entities.add(student_major.major_name)
            bundle.whitelist_delta.weekly_hours_budget = profile["weekly_hours_num"]
            text, audit = critic.check(reply, bundle.whitelist_delta, payload["message"],
                                       context_majors=context_majors,
                                       weekly_hours_budget=profile["weekly_hours_num"])
            if audit.status == "fallback_evidence" or not re.search(r"\[E\d+\]", text):
                return result
            # These cards were sanitized by the interview engine, independently of the generated prose.
            text += policy_appendix(result.policy_cards, include_summaries=True)
            return result.model_copy(update={"reply": text, "diagnosis_summary": text,
                                             "cited_sources": cited_sources(bundle),
                                             "guardrail_passed": result.guardrail_passed and audit.guardrail_passed,
                                             "model_used": self.client.synth_model})
        except (ValueError, TimeoutError):
            return result
        except Exception:
            logging.getLogger(__name__).warning("Interview synthesis failed, keeping deterministic report")
            return result

    async def turn(self, request: AgentTurnRequest, data):
        deadline = monotonic() + self.client.turn_timeout_s
        trace = []
        def step(stage, summary, **extras):
            trace.append(ToolTraceStep(step_index=len(trace)+1, stage=stage, summary=summary, **extras))

        # S0. Sanitize history and every slot as well as the current message.
        clean, passed = self.guardrail.filter_fields(request.model_dump())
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
            req.message = "。".join(p.strip(" ，,") for p in re.split(r"[？?。！!；;\n]", req.message.replace(SALARY_REDACTION, ""))
                                   if p.strip(" ，,"))
        relation = turn_relation(req)
        refs = references(req) if relation == "reference" else []
        memory = merge_memory(req, data, relation)
        step("guardrail_in", "已检查问题与会话记忆" if passed else "已隐藏敏感信息", status="ok" if passed else "repaired")
        mode, model = "offline_hybrid", "offline_hybrid"

        def finish(action, reply, **fields):
            audit = fields.pop("grounding_audit", GroundingAudit())
            audit.guardrail_passed &= passed
            if salary and reply != REFUSAL:
                reply = "我不能提供商业报酬信息。\n\n" + reply
            return AgentTurnResponse(action_taken=action, reply=reply, updated_memory=memory, tool_trace=trace,
                                     model_used=model, backend_mode=mode, grounding_audit=audit,
                                     guardrail_passed=audit.guardrail_passed, **fields)

        if not req.message or re.search("私人电话|泄露|个人手机号|同学的学号|家庭住址", req.message):
            return finish("refuse", REFUSAL)
        registry, critic = await asyncio.to_thread(self.tools_for, data)
        verdict = critic.verify_claim(req.message, registry)
        if verdict:
            return finish(*verdict)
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
        major_guide = get_major_guide(memory.major_id, memory.grade, data) if req.guide_mode else None
        payload = dict(message=req.message, memory=scoped,
                       history=history,
                       profile_context=req.profile_context[:600], turn_relation=relation,
                       requested_categories=requested, weekly_hours_num=memory.weekly_hours_num,
                       requested_task_count=count_for(req.message, "任务|行动|小目标|件事儿?|事情|步"), referenced_entities=refs,
                       completed_course_ids=req.completed_course_ids, guide_mode=req.guide_mode)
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

        def outbound(body):
            nonlocal passed
            filtered, ok = self.guardrail.filter_fields(body)
            passed &= ok
            return filtered

        # S1. A failed or empty plan never consumes a second planning request.
        start = perf_counter()
        use_embed = self.index.store.vector_mode == BGE and not self.index.encoder
        async def plan_with_reason():
            raw = await self.client.complete("plan", outbound(payload), deadline=deadline)
            return raw, self.client.last_error_reason

        (raw, reason), vector = await asyncio.gather(plan_with_reason(),
            self.client.embedding(req.message) if use_embed else asyncio.sleep(0, result=None))
        raw = parse_json(raw)
        plan, dropped = None, 0
        raw_plan = raw.get("plan", raw) if isinstance(raw, dict) else {}
        proposed_candidates = raw_plan.get("recommended_candidates") if isinstance(raw_plan, dict) else None
        if not isinstance(proposed_candidates, list) and isinstance(raw, dict):
            proposed_candidates = raw.get("recommended_candidates") if isinstance(raw.get("recommended_candidates"), list) else None
        try:
            parsed = PlannerPlan.model_validate(raw_plan)
            if parsed.recommended_candidates:
                proposed_candidates = [c.model_dump() for c in parsed.recommended_candidates]
            calls = []
            for call in parsed.calls:
                if call.name not in TOOLS or not tool_allowed(call.name, memory):
                    dropped += 1
                    continue
                args, clean_args = self.guardrail.filter_fields(call.arguments)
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
                calls.append(dict(name=call.name, arguments=validated,
                                  repaired=not clean_args or any(validated.get(k) != v for k, v in args.items())))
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
        fallback = fallback_tool_plan(routed, memory, data, skip=req.force_skip_clarify,
                                      selected=req.selected_option_id, turn_relation=relation, refs=refs)
        # A syntactically valid plan can still repeat the previous question or ignore structured hard filters.
        explicit = bool(requested and (relation == "correction" or refs or req.history or req.session_memory.active_topic or
                        re.search(r"课题组|实验室|竞赛|企业|实习|转专业|奖学|政策|推免|408|岗位|校区|3dgs|nerf|vla|pinn|单细胞", routed, re.I)))
        explicit |= bool(memory.active_query_terms and any(
            c["name"] == "search_labs_hybrid" for c in fallback.get("calls", [])))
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
                        expansions = approved_bridges(filters.get("query", ""), c["arguments"].get("expanded_queries"),
                                                       memory.excluded_terms)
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
        if plan:
            mode, model = self.client.mode, self.client.settings.agent_model
        else:
            plan = fallback
        step("planner", ("按意图和槽位选路" if used_fallback else "已校验工具参数") +
             (f" ({reason})" if reason else "") + (f"，忽略 {dropped} 项无效或排除的调用" if dropped else ""),
             status="fallback" if used_fallback else "repaired" if dropped or any(
                 c.get("repaired") for c in plan.get("calls", [])) else "ok", latency_ms=round((perf_counter()-start)*1000))
        if plan["action"] == "refuse":
            return finish("refuse", REFUSAL)
        if plan["action"] == "direct_answer":
            return finish("direct_answer", "可以告诉我你的专业、目标和最纠结的选择，我会帮你核对校内依据。")
        if plan["action"] == "clarify":
            memory.asked_slots.append(plan["cards"][0].target_slot)
            memory.clarify_rounds_used += 1
            guide_for_chips = major_guide or (get_major_guide(memory.major_id, memory.grade, data) if memory.major_id else None)
            dyn_chips = resolve_dynamic_chips(
                guide_for_chips, proposed_candidates, frozenset(), memory.excluded_terms, guardrail=self.guardrail
            )[0] if guide_for_chips and (req.guide_mode or proposed_candidates) else []
            clarify_proposals = build_action_proposals(req, memory, EvidenceBundle(), data) if (req.guide_mode or req.completed_course_ids) else []
            return finish("clarify", clarify_reply(req.message), follow_up_cards=plan["cards"],
                          dynamic_chips=dyn_chips, action_proposals=clarify_proposals)

        # S2. Parallel independent searches, stable evidence order after joining.
        vector = raw.get("query_embedding", vector)
        vector = vector if valid_vector(vector) else None
        async def execute(call):
            try:
                return await asyncio.to_thread(registry.execute, call["name"], call["arguments"], vector)
            except ValueError:
                # Fallback calls may inherit invalid filters from an older session.
                return None

        results = await asyncio.gather(*(execute(c) for c in plan["calls"]))
        bundle = balanced(results)
        if refs and refs[0]["entity_type"] == "direction":
            row = next((d for d in data.directions.directions if d.direction_id == refs[0]["entity_id"]), None)
            if row:
                add_row(bundle, "direction", row.model_dump())
        memory.last_shown_entities = [
            dict(eid=e.eid, entity_id=e.entity_id, entity_type=e.entity_type, title=e.title)
            for e in bundle.evidence[:8]]
        for result, call in zip(results, plan["calls"]):
            if result is None:
                step("tool_exec", "已跳过无效检索条件", tool_name=call["name"], status="skipped")
                continue
            first_count = sum(1 for e in result.evidence if e.retrieval_hop == 1)
            step("tool_exec", "已查阅目录" if result.hit_count else "没有匹配条目", tool_name=result.tool_name,
                 status="repaired" if call.get("repaired") else "ok",
                 hit_count=first_count, latency_ms=max(0, result.latency_ms - result.hop2_latency_ms),
                 arguments_preview={k: v for k, v in call["arguments"].items()
                                    if k in ("query", "top_k", "month", "uses_408", "tier", "campus", "city") and v})
            if result.hop2_queries:
                step("hop2_expand",
                     f"精确命中不足，已按邻近概念补搜 {result.hop2_added} 条" if result.hop2_added else "已尝试邻近概念扩展补搜",
                     tool_name=result.tool_name,
                     hit_count=result.hop2_added,
                     latency_ms=result.hop2_latency_ms,
                     arguments_preview={"expanded_queries": result.hop2_queries,
                                        "matches": [f"{e.matched_field} · {e.matched_excerpt[:38]}"
                                                    for e in result.evidence if e.retrieval_hop == 2]})
        step("hybrid_rerank", "按关键词、概念和结构化条件融合排序", hit_count=bundle.hit_count)

        # S3. No unaudited generated strings may enter cards, sources or memory.
        quantities = {kind: count_for(routed, TOPICS[kind]) for kind in requested if kind in TOPICS}
        base, cards = summarize(bundle, memory, quantities)
        reply = base
        start = perf_counter()
        generated = False
        synth_error = ""
        count, hours = payload["requested_task_count"], memory.weekly_hours_num
        synth_available = reason != "connect_error" or self.client.synth_url != self.client.url
        if self.client.mode != "offline_hybrid" and synth_available and bundle.hit_count:
            instruction = "请用自然的中文直接回答当前问题，每项建议说明具体理由，附上 [E1] 格式的证据编号。不要在正文中重复结构化字段。"
            if count:
                instruction = f"逐行列出{count}个具体任务，用阿拉伯数字依次编号，每项说明用时、产出和证据编号。不做方案比较。"
                if hours:
                    instruction += f"开头写明每周{hours}小时，各任务用时之和必须等于{hours}小时。"
            body = {**payload, "evidence": prompt_evidence(bundle), "instruction": instruction}
            output = await self.client.complete("synthesize", outbound(body), deadline=deadline)
            try:
                draft = Synthesis.model_validate(parse_json(output))
                reply, cards = repair_synthesis(draft.reply, draft.decision_tradeoffs, bundle.evidence, requested, quantities)
                mode, model = self.client.mode, self.client.synth_model
                generated = True
            except ValueError:
                synth_error = self.client.last_error_reason or "invalid_json"
                mode = model = "offline_hybrid"
        step("synthesizer", "根据本轮证据整理建议" + (f" ({synth_error})" if synth_error else ""),
             status="ok" if generated else "fallback", latency_ms=round((perf_counter()-start)*1000))
        # S4. One audit over all displayed prose, including evidence IDs on model cards.
        student_major = data.majors.get(memory.major_id)
        context_majors = [student_major.major_name] if student_major else ()
        if student_major:
            bundle.whitelist_delta.context_entities.add(student_major.major_name)
        bundle.whitelist_delta.weekly_hours_budget = memory.weekly_hours_num
        fields = ("option_title", "fit_for", "upside", "risk_warning")
        parts = [reply, *(getattr(c, k) for c in cards for k in fields)]
        badges = "".join(f"[{eid}]" if re.fullmatch(r"E\d+", eid) else "[E0]" for c in cards for eid in c.evidence_ids)
        joined = "\x1e".join(p.replace("\x1e", "") for p in [*parts, badges])
        cleaned, audit = critic.check(joined, bundle.whitelist_delta, req.message,
                                      context_majors=context_majors,
                                      weekly_hours_budget=memory.weekly_hours_num)
        values = cleaned.split("\x1e")
        if audit.status == "fallback_evidence" or len(values) != len(parts)+1:
            reply, cards = summarize(bundle, memory, quantities)
            mode = model = "offline_hybrid"
            audit.status = "fallback_evidence"
        else:
            reply = values[0]
            cards = [c.model_copy(update={**dict(zip(fields, values[1+i*4:5+i*4])),
                     "evidence_ids": [e for e in c.evidence_ids if e in bundle.whitelist_delta.eids]})
                     for i, c in enumerate(cards)]
        step("critic", "已反查本轮证据", latency_ms=round(audit.critic_latency_ms),
             status="ok" if audit.status == "passed" else "fallback" if audit.status == "fallback_evidence" else "repaired")
        if count and bundle.evidence:
            if not generated or audit.status == "fallback_evidence" or not matches_budget(reply, count, hours):
                reply = action_plan(bundle.evidence, count, hours)
                mode = model = "offline_hybrid"
                trace[-1].status = "repaired"
                trace[-1].summary = "已按任务数量和每周时间调整行动计划"
            cards = []
        # S5. Optional refinement is never a mandatory third clarification.
        next_slot = next((k for k in ("weekly_hours", "academic_pace") if can_ask(memory, k)), "")
        follow_up = []
        if next_slot and not req.force_skip_clarify and memory.clarify_rounds_used < 2:
            memory.asked_slots.append(next_slot)
            follow_up = [card(next_slot)]
        labs = [e for e in bundle.evidence if e.entity_type == "lab"]
        if generated and labs and {e.match_level for e in labs} >= {"adjacent","exact"}:
            reply += "\n\n" + " · ".join(
                ("直接命中" if e.match_level == "exact" else "邻近方向") + f" [{e.eid}]" for e in labs)
        if labs and not any(e.match_level == "exact" for e in labs) and "无直接命中" not in reply:
            label = "以下为邻近方向。" if any(e.match_level == "adjacent" for e in labs) else "仅满足筛选条件。"
            reply = "无直接命中。" + label + "\n\n" + reply
        guide_for_chips = major_guide or (get_major_guide(memory.major_id, memory.grade, data) if (memory.major_id and proposed_candidates) else None)
        dyn_chips = resolve_dynamic_chips(
            guide_for_chips, proposed_candidates, bundle.whitelist_delta.eids, memory.excluded_terms, guardrail=self.guardrail
        )[0] if guide_for_chips else []
        action_proposals = build_action_proposals(req, memory, bundle, data, requested_count=count)
        return finish("call_tools", reply, decision_tradeoffs=cards, grounding_audit=audit,
                      follow_up_cards=follow_up,
                      dynamic_chips=dyn_chips,
                      action_proposals=action_proposals,
                      top_three_actions=[c.upside for c in cards[:3]],
                      understood_signals=list(dict.fromkeys([*memory.active_interests, *memory.active_query_terms])),
                      excluded_notes=memory.excluded_preferences, **response_fields(bundle))
