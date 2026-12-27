"""Typed tool boundary. Only catalog rows may introduce evidence or citations."""
from dataclasses import dataclass, field, replace
import re
from time import perf_counter
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from ...data.repository import DataSnapshot
from ..academic_graph import transfer_candidates
from ..advisor import policy_index
from ..catalog_query import filter_competitions, filter_graduate_programs, filter_yrd_companies
from ..intent_nlu import stated_major
from ..rag.hybrid_index import HybridIndex


class MajorArgs(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", str_strip_whitespace=True, str_max_length=1200)
    major_id: str = ""


class PlanArgs(MajorArgs):
    major_query: str = ""
    target_transfer_major_id: str = ""
    current_semester: int | None = Field(None, ge=1, le=10)


class SearchArgs(MajorArgs):
    query: str = Field(default="", max_length=1200)
    top_k: int = Field(3, ge=1, le=5)


class LabArgs(SearchArgs):
    college: str = ""
    campus: str = ""
    known_skills: list[str] = Field(default_factory=list, max_length=24)
    excluded_keywords: list[str] = Field(default_factory=list, max_length=24)
    open_to_cross_majors: bool | None = None


class OutletArgs(SearchArgs):
    degree_preference: str = ""
    suzhou_ecosystem_fit: str = ""
    exclude_high_ai_risk: bool = False
    exclude_heavy_coding: bool = False
    exclude_hardware: bool = False
    interview_prep: bool = False


class CompanyArgs(SearchArgs):
    city: str = ""
    industry_sector: str = ""


class CompetitionArgs(SearchArgs):
    tier: Literal["T0", "T1", "T2", "T3", ""] = ""
    hard_tech_track: str = ""
    only_84_whitelist: bool = False


class GraduateArgs(SearchArgs):
    college: str = ""
    uses_408: bool | None = None
    degree_type: Literal["学术学位", "专业学位", ""] = ""
    math_level: str = ""


class PolicyArgs(SearchArgs):
    top_k: int = Field(3, ge=1, le=4)
    policy_tabs: list[str] = Field(default_factory=list, max_length=24)


class CalendarArgs(MajorArgs):
    grade: int | None = Field(None, ge=1, le=5)
    month: int | None = Field(None, ge=1, le=12)
    urgency: Literal["红线必办", "重点提前筹备", "常规关注", ""] = ""
    include_playbook: bool = False
    topic: str = ""


TOOLS = {
    "query_major_plan": ("major", PlanArgs),
    "search_labs_hybrid": ("lab", LabArgs),
    "search_outlets_hybrid": ("outlet", OutletArgs),
    "search_companies_hybrid": ("company", CompanyArgs),
    "search_competitions_hybrid": ("competition", CompetitionArgs),
    "search_grad_programs": ("grad", GraduateArgs),
    "lookup_policy_clauses": ("policy", PolicyArgs),
    "check_gpa_and_calendar": ("calendar", CalendarArgs),
}
FIELDS = {
    "lab": ("lab_id", "lab_name"), "outlet": ("outlet_id", "title"),
    "company": ("company_id", "company_name"), "grad": ("program_id", "program_name"),
    "competition": ("comp_id", "name"), "policy": ("entity_id", "title"),
    "major": ("major_id", "major_name"), "calendar": ("event_id", "title"),
    "playbook": ("playbook_id", "title"), "direction": ("direction_id", "name"),
}
NUMBER = re.compile(
    r"(?:GPA|绩点|学分|排名|分数线|比例|门槛|阈值|保研|推免|申请条件|最低要求)\s*(?:至少|最低|不低于|达到|必须|要求|前|为|约|[≥>=:：]){0,5}\s*"
    r"\d+(?:\.\d+)?[%％]?|\d+(?:,\d{3})*(?:\.\d+)?\s*(?:学分|万元|元(?:/年)?|[%％]|绩点|GPA|月|年|分|名|人|天)"
    r"|(?<!\d)(?:408|84)(?!\d)", re.I)


def numbers(text):
    return {re.sub(r"[\s,]", "", m[0]).lower().replace("％", "%") for m in NUMBER.finditer(text)}


@dataclass(frozen=True)
class EvidenceItem:
    eid: str
    entity_type: str
    entity_id: str
    title: str
    snippet: str
    source_url: str
    confidence_status: str
    collected_at: str


@dataclass
class TurnEvidenceWhitelist:
    labs: set[str] = field(default_factory=set)
    advisors: set[str] = field(default_factory=set)
    emails: set[str] = field(default_factory=set)
    urls: set[str] = field(default_factory=set)
    eids: set[str] = field(default_factory=set)
    entities: set[str] = field(default_factory=set)
    snippets: set[str] = field(default_factory=set)
    numbers: set[str] = field(default_factory=set)

    def add(self, item, row):
        self.eids.add(item.eid)
        self.urls.add(item.source_url)
        self.entities.add(item.title)
        self.snippets.add(item.snippet)
        self.numbers.update(numbers(item.title + " " + item.snippet))
        if item.entity_type == "lab":
            self.labs.add(item.title)
            self.advisors.add(row["advisor_name"])
            if row["public_email"].lower().endswith("@suda.edu.cn"):
                self.emails.add(row["public_email"].lower())


@dataclass
class EvidenceBundle:
    tool_name: str = ""
    items: list[dict] = field(default_factory=list)
    evidence: list[EvidenceItem] = field(default_factory=list)
    whitelist_delta: TurnEvidenceWhitelist = field(default_factory=TurnEvidenceWhitelist)
    latency_ms: int = 0

    @property
    def hit_count(self):
        return len(self.evidence)

    def append(self, e, row):
        e = replace(e, eid=f"E{self.hit_count+1}")
        self.evidence.append(e)
        self.items.append(row)
        self.whitelist_delta.add(e, row)

    def extend(self, other):
        for e, row in zip(other.evidence, other.items):
            self.append(e, row)


def describe(kind, r):
    if kind == "lab":
        return f"{r['college']} · {r['advisor_name']} · " + "、".join(r["research_directions"][:4] + r["required_skills"]["core_tech"][:3])
    if kind == "outlet":
        if r.get("interview_prep") and r["interview_rounds"]:
            return " · ".join(f"{stage['round']}，{stage['focus']}" for stage in r["interview_rounds"])
        return "、".join(r["must_have_skills"][:4]) + " · " + r["degree_preference"] + " · " + r["category"]
    if kind == "competition":
        return r["tier"] + " · " + "、".join(r["aliases"][:4]) + " · " + r["registration_window"]
    if kind == "company":
        return " · ".join([r["city"], r["industry_sector"], *r["typical_intern_roles"][:3], *r["application_windows"][:1]])
    if kind == "grad":
        return " · ".join([r["college"], r["degree_type"], *r["preliminary_subjects"]])
    if kind == "major":
        if r.get("transfer_target") and r["transfer_rules"]:
            return f"转入{r['transfer_target']}，" + r["transfer_rules"]["assessment_method"]
        return f"培养方案参考 {r['total_credits_required']:g} 学分，" + "、".join(c["name"] for c in r["stage_courses"][:5])
    if kind == "calendar":
        return f"{r['month']}月 · {r['urgency']} · {r['action_summary']}"
    if kind == "direction":
        return r["tagline"]
    return r.get("summary") or r.get("subtitle", "")


def add_row(result, kind, row, snippet=None):
    key, title = FIELDS[kind]
    result.append(EvidenceItem("", kind, row[key], row[title], (snippet or describe(kind, row))[:240],
                               row.get("source_url", ""), row.get("confidence_status", "待核实"),
                               row.get("collected_at", "")), row)


class ToolRegistry:
    def __init__(self, data: DataSnapshot, index: HybridIndex):
        self.data, self.index = data, index
        self.policies = [dict(row, entity_id=f"policy_{i}") for i, row in enumerate(policy_index(data.policies))]
        self.labs = [row.model_dump() for row in data.labs]
        self.outlets = [row.model_dump() for row in data.outlets]
        self.texts = {r["lab_id"]: describe("lab", r) for r in self.labs}
        self.skill_texts = {r["lab_id"]: " ".join(
            w for values in r["required_skills"].values() if isinstance(values, list) for w in values).lower()
            for r in self.labs}

    def arguments(self, name, args):
        if name not in TOOLS or not isinstance(args, dict):
            raise ValueError("Invalid tool call")
        args = dict(args)
        if "top_k" in args and type(args["top_k"]) is int:
            args["top_k"] = min(4 if name == "lookup_policy_clauses" else 5, max(1, args["top_k"]))
        validated = TOOLS[name][1].model_validate(args)
        for key in ("major_id", "target_transfer_major_id"):
            value = getattr(validated, key, "")
            if value and value not in self.data.majors:
                major = stated_major(value, self.data, enrollment=True)
                if not major:
                    raise ValueError("Unknown major")
                setattr(validated, key, major.major_id)
        for field_name in ("known_skills", "excluded_keywords", "policy_tabs"):
            if any(not w for w in getattr(validated, field_name, ())):
                raise ValueError("Empty filter")
        return validated

    def execute(self, name, args, embedding=None):
        start = perf_counter()
        a = self.arguments(name, args)
        kind = TOOLS[name][0]
        result = EvidenceBundle(name)
        rows = getattr(self, name)(a)
        key, title = FIELDS[kind]
        candidates = {r[key]: r for r in rows}
        texts = {i: (r[title], self.texts[i] if kind == "lab" else describe(kind, r)) for i, r in candidates.items()}
        query = getattr(a, "query", getattr(a, "topic", ""))
        # Only filters applied to this particular catalog count as structural hits.
        filters = a.model_dump(exclude_defaults=True, exclude_none=True,
                               exclude={"query", "topic", "top_k", "include_playbook"})
        if kind in ("calendar", "policy"):
            filters.pop("major_id", None)
        structured = bool(filters) or kind == "major"
        for i, score in self.index.rank(query, kind, texts, getattr(a, "top_k", 3), embedding,
                                        structured=structured):
            r = candidates[i]
            if kind == "lab":
                r = dict(r, match_score=min(100, round(score*2200)), match_reason=self.texts[i],
                         matched_skills=[w for w in a.known_skills if w.lower() in self.skill_texts[i]])
            add_row(result, kind, r)
        if kind == "calendar":
            self.add_calendar_context(result, a)
        result.latency_ms = round((perf_counter()-start)*1000)
        return result

    def query_major_plan(self, a):
        major = stated_major(a.major_query, self.data, enrollment=True) if a.major_query else None
        if a.major_query and not major:
            return
        plan = self.data.majors.get(major.major_id if major else a.major_id)
        if plan:
            r = plan.model_dump()
            r["stage_courses"] = [c for c in r["courses"] if not a.current_semester or c["recommended_semester"] == a.current_semester]
            r["core_skills"] = plan.major_core_skills
            target = self.data.majors.get(a.target_transfer_major_id)
            if target:
                r["transfer_target"] = target.major_name
                r["source_url"] = target.source_url
                r["confidence_status"] = target.confidence_status
                r["collected_at"] = target.collected_at
                r["transfer_rules"] = target.transfer_rules.model_dump() if target.transfer_rules else {}
                r["equivalences"] = list(transfer_candidates(plan, target, plan.courses))
            yield r

    def search_labs_hybrid(self, a):
        major = self.data.majors.get(a.major_id)
        for r in self.labs:
            if a.college and a.college not in r["college"] or a.campus and a.campus not in [r["campus"], *r["secondary_campuses"]]:
                continue
            if a.open_to_cross_majors is not None and r["open_to_cross_majors"] != a.open_to_cross_majors:
                continue
            if major and major.major_name not in r["related_majors"] and not r["open_to_cross_majors"]:
                continue
            skills = self.skill_texts[r["lab_id"]]
            text = (r["lab_name"] + self.texts[r["lab_id"]]).lower() + skills
            if a.known_skills and not any(w.lower() in skills for w in a.known_skills):
                continue
            if not any(w.lower() in text for w in a.excluded_keywords):
                yield r

    def search_outlets_hybrid(self, a):
        major = self.data.majors.get(a.major_id)
        for r in self.outlets:
            if major and major.major_name not in r["related_majors"]:
                continue
            if a.degree_preference and a.degree_preference not in r["degree_preference"]:
                continue
            if a.suzhou_ecosystem_fit and a.suzhou_ecosystem_fit not in r["suzhou_ecosystem_fit"]:
                continue
            if a.exclude_high_ai_risk and (r.get("ai_impact_warning") or {}).get("risk_score", 0) >= 4:
                continue
            text = r["title"] + describe("outlet", r)
            if a.exclude_heavy_coding and re.search("Java|C\\+\\+|编程|后端|前端|算法|代码|软件开发", text, re.I):
                continue
            if a.exclude_hardware and re.search("硬件|电路|嵌入式|单片机|芯片", text):
                continue
            if not a.interview_prep or r["interview_rounds"]:
                yield dict(r, interview_prep=True) if a.interview_prep else r

    def search_companies_hybrid(self, a):
        return [r.model_dump() for r in filter_yrd_companies(self.data, city=a.city, industry_sector=a.industry_sector,
                                                             major_id=a.major_id, strict_major=True)]

    def search_competitions_hybrid(self, a):
        return [r.model_dump() for r in filter_competitions(self.data, a.tier, a.major_id, hard_tech_track=a.hard_tech_track)
                if not a.only_84_whitelist or r.in_84_whitelist]

    def search_grad_programs(self, a):
        return [dict(r, uses_408=r["uses_national_408"]) for r in filter_graduate_programs(
            self.data, college=a.college, degree_type=a.degree_type, major_id=a.major_id,
            uses_408=a.uses_408, math_level=a.math_level, strict_major=not a.query)]

    def lookup_policy_clauses(self, a):
        return [dict(r, eligibility_thresholds=sorted(numbers(r["summary"])),
                     official_policy_text=r.get("official_policy_text", "")) for r in self.policies
                if not a.policy_tabs or r["policy_tab"] in a.policy_tabs]

    def check_gpa_and_calendar(self, a):
        return [r for r in self.data.policies.campus_calendar.get("events", [])
                if (not a.month or r["month"] == a.month) and (not a.urgency or r["urgency"] == a.urgency)
                and (not a.grade or "大"+"一二三四五"[a.grade-1] in r["target_grades"])]

    def add_calendar_context(self, result, a):
        books = self.data.career_playbooks
        book_id = books.get("major_to_playbook_map", {}).get(a.major_id)
        book = next((r for r in books.get("playbooks", []) if r["playbook_id"] == book_id), None) if a.include_playbook else None
        rules = self.data.policies.curriculum_credit_rules.get("graduation_and_credit_system", {})
        events = list(result.items)
        for i, event in enumerate(events):
            result.items[i] = dict(event, upcoming_events=events, matched_playbook=book, credit_rules_summary=rules)
        if book:
            add_row(result, "playbook", book)
        if rules and re.search("绩点|学分|挂科|gpa", a.topic, re.I):
            key = "academic_warning_rules" if re.search("挂科|预警", a.topic) else "degree_awarding_reference"
            summary = rules.get(key) or rules.get("credit_system", "")
            if isinstance(summary, dict):
                summary = " ".join(str(v) for v in summary.values() if isinstance(v, str))
            add_row(result, "policy", {**rules, "entity_id": "credit_rules", "title": rules["section_title"],
                                       "summary": str(summary), "policy_tab": "curriculum_credit_rules",
                                       "policy_view": "courses", "policy_section_id": key})
