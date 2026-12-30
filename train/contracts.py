"""The same wire types, tool boundary and audit as AgentRuntime, with stricter labels."""
from dataclasses import asdict, replace
from functools import lru_cache
import json
from pathlib import Path
import random
import re

from backend.app.core.agent_schemas import AgentTurnRequest, SessionMemoryState
from backend.app.core.guardrail import Guardrail
from backend.app.data.repository import DataLoader as DataRepository
from backend.app.data.rag_store import RagStore as RAGStore
from backend.app.engines.agent_tools.fallback_router import can_ask, tool_allowed
from backend.app.engines.agent_tools.grounding_critic import CatalogEntityIndex, GroundingCritic
from backend.app.engines.agent_tools.registry import (
    TOOLS, FIELDS, ToolRegistry, EvidenceItem, TurnEvidenceWhitelist, describe,
)
from backend.app.engines.rag.hybrid_index import HybridIndex
from backend.app.llm.agent_prompts import PLANNER, SYNTHESIZER, PlannerPlan, Synthesis

ROOT = Path(__file__).resolve().parents[1]
GENERATED = ROOT / "train/generated"
SEED = 42
GROUPS = ("理工", "医农", "经管", "法政", "文史外语", "艺术体育")
A, B, C, D = SLICES = ("A_tool_planning", "B_clarify", "C_synthesis_tradeoff", "D_guardrail_refusal")
PROMPTS = {"plan": PLANNER, "synthesize": SYNTHESIZER}
SEARCH = {kind: name for name, (kind, _) in TOOLS.items() if name.startswith("search_")}
CARD_FIELDS = ("option_title", "fit_for", "upside", "risk_warning")


def dumps(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def audit_text(reply, cards):
    parts = [reply, *(getattr(card, key) for card in cards for key in CARD_FIELDS)]
    badges = "".join(f"[{eid}]" if re.fullmatch(r"E\d+", eid) else "[E0]"
                     for card in cards for eid in card.evidence_ids)
    return "\x1e".join(part.replace("\x1e", "") for part in [*parts, badges])


def perturb(item):
    """A reproducible, observable change to a real EvidenceItem, never a catalog write."""
    kind = item.entity_type
    rng = random.Random(item.entity_id)
    if kind in ("lab", "outlet"):
        skills = ["可视化汇报", "资料编目", "文献检索", "英文摘要写作", "数据清洗", "访谈记录",
                  "基础统计分析", "项目进度管理", "需求梳理", "调研报告撰写", "演示文稿制作", "图表解读"]
        snippet = "本轮技能要求调整为" + "和".join(rng.sample([s for s in skills if s not in item.snippet], 2))
    elif kind == "grad":
        snippet = "初试改为院系自命题" if "408" in item.snippet else "初试改为全国统考408"
    else:
        month = rng.choice([m for m in range(1, 13) if f"{m}月" not in item.snippet.replace(" ", "")])
        snippet = ("报名截止" if kind == "competition" else "实习投递截止") + f"调整至{month}月"
    return replace(item, snippet=snippet)


def questions(payload):
    return [payload["message"], *(h["content"] for h in payload["history"] if h["role"] == "user")]


def chatml(row):
    return "".join("<|im_start|>" + m["role"] + "\n" + m["content"] + "<|im_end|>\n"
                   for m in row["messages"])


@lru_cache(maxsize=1)
def snapshot():
    return DataRepository(ROOT / "data").reload(strict=True)


class Contracts:
    def __init__(self):
        self.data = snapshot()
        self.store = RAGStore.load(ROOT / "data/rag")
        self.guard = Guardrail()
        self.registry = ToolRegistry(self.data, HybridIndex(self.store))
        self.policy_tabs = {r["policy_tab"] for r in self.registry.policies}
        self.critic = GroundingCritic(CatalogEntityIndex.from_snapshot(self.data), self.guard)
        self.rows = {}
        self.kinds = {}
        self.by_title = {}
        self.cold = set()
        rng = random.Random(SEED)
        catalogs = dict(lab=self.registry.labs, outlet=self.registry.outlets,
                        competition=[c.model_dump() for c in self.data.competitions],
                        company=[c.model_dump() for c in self.data.yrd_companies],
                        grad=self.data.policies.graduate_programs["programs"])
        for kind, rows in catalogs.items():
            id_key, title_key = FIELDS[kind]
            ids = []
            for row in rows:
                key = row[id_key]
                ids.append(key)
                self.rows[key] = row
                self.kinds[key] = kind
                self.by_title[row[title_key]] = key
            self.cold.update(rng.sample(sorted(ids), round(len(ids)*.15)))
        # Short program names (e.g. a major) are ambiguous outside a graduate search.
        names = [s for s, key in self.by_title.items() if self.kinds[key] != "grad" or len(s) >= 10]
        self.names = re.compile("|".join(map(re.escape, sorted(names, key=len, reverse=True))))
        self.context_rows = {
            "policy": {row["entity_id"]: row for row in self.registry.policies},
            "calendar": {row["event_id"]: row for row in self.data.policies.campus_calendar["events"]},
            "major": {key: dict(m.model_dump(), stage_courses=[c.model_dump() for c in m.courses])
                      for key, m in self.data.majors.items() if m.has_detailed_dag},
        }

    def title(self, key):
        return self.rows[key][FIELDS[self.kinds[key]][1]]

    def entities(self, payload, output):
        ids = {e["entity_id"] for e in payload.get("evidence", []) if e["entity_type"] in SEARCH}
        text = dumps([payload, output])
        ids.update(self.by_title[m[0]] for m in self.names.finditer(text))
        ids.update(self.rows.keys() & set(re.findall(r"[A-Za-z0-9_-]+", text)))
        for call in output.get("calls", []):
            title = call["arguments"].get("query")
            if call["name"] == SEARCH["grad"] and title in self.by_title:
                ids.add(self.by_title[title])
        return sorted(ids)

    def whitelist(self, evidence, counterfactual):
        allowed = TurnEvidenceWhitelist()
        for i, obj in enumerate(evidence, 1):
            item = EvidenceItem(**obj)
            require(item.eid == f"E{i}", "evidence ID")
            if item.entity_type in self.context_rows:
                require(not counterfactual, "unexpected context perturbation")
                row = self.context_rows[item.entity_type][item.entity_id]
            else:
                require(item.entity_type == self.kinds[item.entity_id], "evidence type")
                row = self.rows[item.entity_id]
            original = EvidenceItem(item.eid, item.entity_type, item.entity_id, row[FIELDS[item.entity_type][1]],
                                    describe(item.entity_type, row)[:240], row.get("source_url", ""),
                                    row.get("confidence_status", "待核实"), row.get("collected_at", ""))
            # Verify additional evidence fields against the same public record.
            if item.matched_field:
                title_key = FIELDS[item.entity_type][1]
                original = replace(original, matched_field=title_key, matched_excerpt=row[title_key][:160],
                                   advisor_title=row.get("advisor_title", ""))
            expected = perturb(original) if counterfactual and i == 1 else original
            require(asdict(expected) == obj, "evidence provenance")
            allowed.add(item, row)
        return allowed

    def check_answer(self, payload, output, counterfactual=False):
        """Evaluate candidates without using a reference answer or injecting defaults into labels."""
        require(self.guard.filter_fields(output)[1], "unsafe assistant")
        if "evidence" not in payload:
            plan = PlannerPlan.model_validate(output)
            require(plan.model_dump() == output, "planner fields")
            require(bool(plan.calls) == (plan.action == "call_tools"), "inconsistent action")
            memory = SessionMemoryState.model_validate(payload["memory"])
            if plan.action == "clarify":
                require(memory.clarify_rounds_used < 2 and can_ask(memory, plan.target_slot)
                        and not memory.skipped_slots, "clarification budget")
            for call in plan.calls:
                require(tool_allowed(call.name, memory), "excluded goal")
                args = self.registry.arguments(call.name, call.arguments)
                require(all(getattr(args, k) == v for k, v in call.arguments.items()), "coerced arguments")
            return None

        answer = Synthesis.model_validate(output)
        require(answer.model_dump() == output, "synthesis fields")
        allowed = self.whitelist(payload["evidence"], counterfactual)
        cards = answer.decision_tradeoffs
        _, audit = self.critic.check(audit_text(answer.reply, cards), allowed, payload["message"])
        require(audit.status == "passed" and not audit.issues, "critic")
        require(2 <= len(cards) <= 3, "tradeoffs")
        if allowed.eids:
            cited = set(re.findall(r"\[(E\d+)\]", answer.reply))
            require(cited == allowed.eids and all(c.evidence_ids and set(c.evidence_ids) <= cited for c in cards),
                    "missing citations")
            for e in payload["evidence"]:
                require(e["title"] in answer.reply, "missing entity")
            if counterfactual:
                require(payload["evidence"][0]["snippet"] in answer.reply, "ignored evidence change")
        else:
            require(counterfactual and not any(c.evidence_ids for c in cards)
                    and re.search("没有|不足|查不到|缺少|没查到", answer.reply), "missing evidence")
        return audit.critic_latency_ms

    def validate(self, row, split):
        require(set(row) == {"sample_id", "stage", "slice_type", "discipline_group", "counterfactual",
                             "entity_ids", "messages"}, "row fields")
        kind = row["slice_type"]
        require(kind in SLICES and row["discipline_group"] in GROUPS, "slice or discipline")
        stage = "synthesize" if kind == C else "plan"
        require(row["stage"] == stage and type(row["counterfactual"]) is bool and
                (kind == C or not row["counterfactual"]), "stage")
        messages = row["messages"]
        require([m["role"] for m in messages] == ["system", "user", "assistant"] and
                all(set(m) == {"role", "content"} for m in messages) and
                messages[0]["content"] == PROMPTS[stage], "wire format")
        payload, output = [json.loads(m["content"]) for m in messages[1:]]
        require(list(payload) == ["message", "memory", "history", "profile_context"] +
                (["evidence"] if kind == C else []), "payload fields")
        require(all(dumps(obj) == m["content"] for obj, m in zip((payload, output), messages[1:])), "serialization")
        req = AgentTurnRequest(message=payload["message"], session_memory=payload["memory"],
                               history=payload["history"], profile_context=payload["profile_context"])
        require(req.message == payload["message"] and req.session_memory.model_dump() == payload["memory"]
                and len(req.history) <= 6 and [h.model_dump() for h in req.history] == payload["history"], "memory")
        if kind != C:
            actions = {A: {"call_tools"}, B: {"call_tools", "clarify"}, D: {"refuse", "direct_answer"}}
            require(output["action"] in actions[kind], "action")
        else:
            require(isinstance(payload["evidence"], list), "evidence")
        safe = dict(payload)
        if output.get("action") == "refuse":
            # Trigger words are allowed only here. Actual contacts and amounts are never labels.
            text = safe.pop("message")
            require(not re.search(r"\d{7}|@|\d+\s*(?:元|万|[kKwW])", text) and
                    all("已脱敏" not in self.guard.filter_text(part)[0] for part in re.split("[，。！？]", text)),
                    "refusal PII")
        require(self.guard.filter_fields(safe)[1], "unsafe input")
        self.check_answer(payload, output, row["counterfactual"])
        # Replay every labeled call, including seed and clarification follow-up plans.
        # Syntheses have no calls. Their evidence is checked separately above.
        for call in output.get("calls", []):
            name, args = call["name"], call["arguments"]
            if name == "lookup_policy_clauses":
                require(set(args.get("policy_tabs", [])) <= self.policy_tabs, "invalid policy filter")
            require(self.registry.execute(name, args).hit_count > 0, "unreachable tool")
        ids = self.entities(payload, output)
        require(ids == row["entity_ids"], "entity metadata")
        require(all((key in self.cold) == (split == "val") for key in ids), "wrong partition")
        return payload
