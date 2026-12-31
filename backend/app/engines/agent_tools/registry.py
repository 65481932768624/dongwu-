"""Typed tool boundary. Only catalog rows may introduce evidence or citations."""
from dataclasses import dataclass, field, replace
import re
from time import perf_counter

from ...data.repository import DataSnapshot
from ..academic_graph import transfer_candidates
from ..advisor import policy_index
from ..catalog_query import filter_competitions, filter_graduate_programs, filter_yrd_companies
from ..intent_nlu import stated_major
from ..rag.hybrid_index import HybridIndex, approved_bridges, lab_subjects, literal_hit, skill_matches
from .tool_descriptors import (
    ACTION_PLUGIN_ANNOTATIONS,
    CalendarArgs,
    CompanyArgs,
    CompetitionArgs,
    GraduateArgs,
    LabArgs,
    MajorArgs,
    OutletArgs,
    PlanArgs,
    PolicyArgs,
    SearchArgs,
    TOOLS,
    TOOL_ANNOTATIONS,
    action_plugin_descriptors,
    tool_descriptors,
)

FIELDS = {
    "lab": ("lab_id", "lab_name"), "outlet": ("outlet_id", "title"),
    "company": ("company_id", "company_name"), "grad": ("program_id", "program_name"),
    "competition": ("comp_id", "name"), "policy": ("entity_id", "title"),
    "major": ("major_id", "major_name"), "calendar": ("event_id", "title"),
    "playbook": ("playbook_id", "title"), "direction": ("direction_id", "name"),
}
NUMBER = re.compile(
    r"(?:GPA|绩点|学分|排名|分数线|比例|门槛|阈值|保研|推免|申请条件|最低要求)\s*(?:至少|最低|不低于|达到|必须|要求|前|为|约|[≥>=:：]){0,5}\s*"
    r"\d+(?:\.\d+)?[%％]?|\d+(?:,\d{3})*(?:\.\d+)?\s*(?:学分|万元|元(?:/年)?|[%％]|绩点|GPA|月|年|分(?!钟|天|次|组|步|块|阶段|段|为|成|配|类|析|享|离|支|别|散|布|一|二|三|四|五|六|七|八|九|十)|名|人|天|分钟|个?小时)"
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
    match_level: str = "exact"
    retrieval_hop: int = 1
    matched_field: str = ""
    matched_excerpt: str = ""
    advisor_title: str = ""


@dataclass
class TurnEvidenceWhitelist:
    labs: set[str] = field(default_factory=set)
    advisor_titles: dict[str, set[str]] = field(default_factory=dict)
    advisors: set[str] = field(default_factory=set)
    emails: set[str] = field(default_factory=set)
    urls: set[str] = field(default_factory=set)
    eids: set[str] = field(default_factory=set)
    entities: set[str] = field(default_factory=set)
    context_entities: set[str] = field(default_factory=set)
    weekly_hours_budget: int | None = None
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
            name = row["advisor_name"]
            self.advisors.add(name)
            self.advisor_titles.setdefault(name, set()).update(
                re.findall(r"(?<![副助理])(?:副教授|教授|副研究员|研究员|副研究馆员|研究馆员|讲师|助理研究员)", row.get("advisor_title", "")))
            if row["public_email"].lower().endswith("@suda.edu.cn"):
                self.emails.add(row["public_email"].lower())


@dataclass
class EvidenceBundle:
    tool_name: str = ""
    items: list[dict] = field(default_factory=list)
    evidence: list[EvidenceItem] = field(default_factory=list)
    whitelist_delta: TurnEvidenceWhitelist = field(default_factory=TurnEvidenceWhitelist)
    latency_ms: int = 0
    hop2_queries: list[str] = field(default_factory=list)
    hop2_added: int = 0
    hop2_latency_ms: int = 0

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
        parts = [
            *r["research_directions"][:5],
            *r["required_skills"]["core_tech"][:4],
            *r["required_skills"].get("programming_and_tools", [])[:3],
        ]
        return f"{r['college']} · {r['advisor_name']} · " + "、".join(dict.fromkeys(p for p in parts if p))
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
        if r.get("course_focus"):
            return r["course_focus"]
        if r.get("transfer_target") and r["transfer_rules"]:
            return f"转入{r['transfer_target']}，" + r["transfer_rules"]["assessment_method"]
        reqs = r.get("curriculum_requirements") or {}
        parts = [
            r.get("credits_note") or f"培养方案参考 {r['total_credits_required']:g} 学分",
            reqs.get("software_proficiency_test", "") if isinstance(reqs, dict) else "",
            reqs.get("graduation_thesis_requirement", "") if isinstance(reqs, dict) else "",
            ("核心课：" + "、".join(c["name"] for c in r["stage_courses"][:5])) if r.get("stage_courses") else "",
        ]
        return " ".join(p for p in parts if isinstance(p, str) and p.strip())
    if kind == "calendar":
        return f"{r['month']}月 · {r['urgency']} · {r['action_summary']}"
    if kind == "direction":
        return r["tagline"]
    return r.get("summary") or r.get("subtitle", "")


def lab_search_text(r):
    skills = r.get("required_skills") or {}
    parts = [
        r.get("college", ""),
        r.get("campus", ""),
        r.get("advisor_name", ""),
        *r.get("research_directions", []),
        *skills.get("core_tech", []),
        *skills.get("programming_and_tools", []),
        *skills.get("nice_to_have", []),
        *(a[:80] for a in (r.get("achievements") or [])[:2] if isinstance(a, str)),
    ]
    return " ".join(p for p in parts if p)


def add_row(result, kind, row, snippet=None, match_level="exact"):
    key, title = FIELDS[kind]
    max_len = 360 if kind == "major" else 240
    result.append(EvidenceItem("", kind, row[key], row[title], (snippet or describe(kind, row))[:max_len],
                               row.get("source_url", ""), row.get("confidence_status", "待核实"),
                               row.get("collected_at", ""), match_level=match_level,
                               retrieval_hop=row.get("retrieval_hop", 2 if match_level=="adjacent" else 1),
                               matched_field=row.get("matched_field", title),
                               matched_excerpt=row.get("matched_excerpt", row[title])[:160],
                               advisor_title=row.get("advisor_title", "")), row)


def lab_fields(row):
    yield "lab_name", row["lab_name"]
    yield "advisor_name", row["advisor_name"]
    for field in ("research_directions", "achievements"):
        for value in row[field]:
            yield field, value
    for key, values in row["required_skills"].items():
        if isinstance(values, list):
            for value in values:
                yield "required_skills." + key, value


class ToolRegistry:
    def __init__(self, data: DataSnapshot, index: HybridIndex):
        self.data, self.index = data, index
        self.policies = [dict(row, entity_id=f"policy_{i}") for i, row in enumerate(policy_index(data.policies))]
        self.labs = [row.model_dump() for row in data.labs]
        self.lab_fields = {r["lab_id"]: list(lab_fields(r)) for r in self.labs}
        self.outlets = [row.model_dump() for row in data.outlets]
        self.texts = {r["lab_id"]: describe("lab", r) for r in self.labs}
        self.search_texts = {r["lab_id"]: lab_search_text(r) for r in self.labs}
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
        for field_name in ("known_skills", "excluded_keywords", "policy_tabs", "expanded_queries"):
            if any(not w for w in getattr(validated, field_name, ())):
                raise ValueError("Empty filter")
        return validated

    def execute(self, name, args, embedding=None, *, exact_id=None):
        start = perf_counter()
        # Controlled policy searches share the published policy tool's validator and index.
        tool_name = name
        if name == "search_policy_hybrid" and exact_id:
            name = "lookup_policy_clauses"
        a = self.arguments(name, args)
        kind = TOOLS[name][0]
        result = EvidenceBundle(tool_name)
        rows = getattr(self, name)(a)
        key, title = FIELDS[kind]
        candidates = {r[key]: r for r in rows}
        if exact_id and kind == "major":
            for row in candidates.values():
                row["stage_courses"] = [c for c in row["stage_courses"] if c["course_id"] == exact_id]
            candidates = {i: r for i, r in candidates.items() if r["stage_courses"]}
            for row in candidates.values():
                selected = row["stage_courses"][0]
                names = {c["course_id"]: c["name"] for c in row["courses"]}
                prior = [names[p] for p in selected["prerequisites"] if p in names]
                downstream = [c["name"] for c in row["courses"] if exact_id in c["prerequisites"]]
                row["course_focus"] = (f"「{selected['name']}」 · 先修课：{'、'.join(prior) or '目录未列出'}"
                                       f" · 直接依赖本课的后续课程：{'、'.join(downstream) or '目录未列出'}")
        elif exact_id:
            candidates = {i: r for i, r in candidates.items() if i == exact_id}
        texts = {i: (r[title], self.search_texts[i] if kind == "lab" else describe(kind, r)) for i, r in candidates.items()}
        query = getattr(a, "query", getattr(a, "topic", ""))
        top_k = getattr(a, "top_k", 3)
        # Only filters applied to this particular catalog count as structural hits.
        filters = a.model_dump(exclude_defaults=True, exclude_none=True,
                               exclude={"query", "expanded_queries", "topic", "top_k", "include_playbook"})
        if kind in ("calendar", "policy"):
            filters.pop("major_id", None)
        filters.pop("known_skills", None)
        structured = bool(filters) or kind == "major"
        boosts = None
        advisors = None
        named = {r["advisor_name"] for r in self.labs if len(r["advisor_name"]) >= 2 and r["advisor_name"] in query} if kind == "lab" else set()
        if kind == "lab" and not exact_id:
            specified = {r["lab_id"] for r in self.labs if r["lab_id"] in query.split() or r["lab_name"] == query}
            if specified:
                named = {r["advisor_name"] for r in self.labs if r["lab_id"] in specified}
                candidates = {i:r for i,r in candidates.items() if i in specified}
                texts = {i:texts[i] for i in candidates}
        if named and not exact_id:
            colleges = {r["college"] for r in self.labs if r["college"] in query}
            candidates = {i: r for i, r in candidates.items() if r["advisor_name"] in named
                          and (not colleges or r["college"] in colleges)}
            texts = {i: texts[i] for i in candidates}
        if kind == "lab":
            advisors = {i: r["advisor_name"] for i, r in candidates.items()}
            if a.known_skills:
                n_skills = len(a.known_skills)
                boosts = {}
                for i in candidates:
                    matched_n = sum(1 for w in a.known_skills if skill_matches(w, self.skill_texts[i]))
                    if matched_n:
                        boosts[i] = 0.006 * (matched_n / n_skills)
        elif kind == "competition" and query.strip():
            q_low = query.lower()
            comp_boosts = {}
            for i, row in candidates.items():
                if row["name"].lower() in q_low or any(
                    len(alias.strip()) >= 2 and alias.strip().lower() in q_low for alias in (row.get("aliases") or ())
                ):
                    comp_boosts[i] = 0.08
            if comp_boosts:
                boosts = comp_boosts

        seen = set()
        subjects = lab_subjects(query) if kind == "lab" and not named else []
        exact = {}
        if kind == "lab":
            for i, row in candidates.items():
                if row["lab_name"] in query:
                    exact[i] = ("lab_name", row["lab_name"])
                elif named:
                    exact[i] = ("advisor_name", row["advisor_name"])
                elif hit := literal_hit(self.lab_fields[i], subjects):
                    exact[i] = hit

        def emit_hit(i, score, hop, hit=None):
            seen.add(i)
            row = candidates[i]
            level = "exact" if hop == 1 else "adjacent"
            if kind == "lab":
                if i in exact:
                    level = "exact"
                    field_name, excerpt = exact[i]
                elif hit:
                    level = "adjacent"
                    field_name, excerpt = hit
                else:
                    level = "filter_only"
                    field_name = next((k for k in ("campus", "college", "open_to_cross_majors") if k in filters), "lab_name")
                    excerpt = str(row[field_name])
                row = dict(row, match_score=min(100, round(score*2200)), match_reason=self.texts[i],
                           matched_skills=[w for w in a.known_skills if skill_matches(w, self.skill_texts[i])],
                           match_mode=level, retrieval_hop=hop, matched_field=field_name, matched_excerpt=excerpt[:160])
            elif not query.strip() and structured:
                level = "filter_only"
            add_row(result, kind, row, match_level=level)

        if exact_id:
            for i in candidates:
                if kind == "lab":
                    exact[i] = ("lab_name", candidates[i]["lab_name"])
                emit_hit(i, 1 / 61, 1)
            result.latency_ms = round((perf_counter() - start) * 1000)
            return result

        first = texts
        if kind == "lab":
            if named or subjects:
                first = {i: texts[i] for i in exact}
            elif structured or not query.strip():
                query = ""
            else:
                return result
        for i, score in self.index.rank(query, kind, first, top_k, embedding,
                                        structured=structured, boosts=boosts, advisors=advisors):
            emit_hit(i, score, 1)

        # A planner may order reviewed bridges. It cannot introduce an unrelated subject.
        if not named and query.strip() and result.hit_count < top_k and kind not in ("major", "calendar"):
            queries = approved_bridges(query, a.expanded_queries, getattr(a, "excluded_keywords", ()),
                                       self.index.store.synonyms)
            start2 = perf_counter()
            for eq in queries:
                if result.hit_count >= top_k:
                    break
                remaining = {i: t for i, t in texts.items() if i not in seen}
                if not remaining:
                    break
                result.hop2_queries.append(eq)
                adjacent = {}
                if kind == "lab":
                    adjacent = {i: hit for i in remaining if (hit := literal_hit(self.lab_fields[i], eq.split()))}
                    remaining = {i: remaining[i] for i in adjacent}
                for i, score in self.index.rank(eq, kind, remaining, top_k - result.hit_count, boosts=boosts):
                    emit_hit(i, score, 2, adjacent.get(i))
                    result.hop2_added += 1
            if result.hop2_queries:
                result.hop2_latency_ms = round((perf_counter() - start2) * 1000)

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
            text = (r["lab_name"] + self.search_texts[r["lab_id"]]).lower() + skills
            if not any(skill_matches(w, text) for w in a.excluded_keywords):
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
        rows = [r.model_dump() for r in filter_competitions(self.data, a.tier, a.major_id, hard_tech_track=a.hard_tech_track)
                if not a.only_84_whitelist or r.in_84_whitelist]
        if a.query and a.major_id:
            q_low = a.query.lower()
            seen_ids = {r["comp_id"] for r in rows}
            for r in filter_competitions(self.data, a.tier, "", hard_tech_track=a.hard_tech_track):
                if r.comp_id in seen_ids or (a.only_84_whitelist and not r.in_84_whitelist):
                    continue
                if r.name.lower() in q_low or any(
                    len(alias.strip()) >= 2 and alias.strip().lower() in q_low for alias in r.aliases
                ):
                    rows.append(r.model_dump())
                    seen_ids.add(r.comp_id)
        return rows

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


__all__ = [
    "MajorArgs", "PlanArgs", "SearchArgs", "LabArgs", "OutletArgs",
    "CompanyArgs", "CompetitionArgs", "GraduateArgs", "PolicyArgs", "CalendarArgs",
    "TOOLS", "TOOL_ANNOTATIONS", "ACTION_PLUGIN_ANNOTATIONS",
    "tool_descriptors", "action_plugin_descriptors",
    "FIELDS", "NUMBER", "numbers",
    "EvidenceItem", "TurnEvidenceWhitelist", "EvidenceBundle",
    "describe", "lab_search_text", "add_row", "lab_fields", "ToolRegistry",
]
