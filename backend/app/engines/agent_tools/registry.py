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
from ..rag.hybrid_index import HybridIndex, approved_bridges, skill_matches, lab_subjects, literal_hit


class MajorArgs(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", str_strip_whitespace=True, str_max_length=1200)
    major_id: str = ""


class PlanArgs(MajorArgs):
    major_query: str = ""
    target_transfer_major_id: str = ""
    current_semester: int | None = Field(None, ge=1, le=10)


class SearchArgs(MajorArgs):
    query: str = Field(default="", max_length=1200)
    expanded_queries: list[str] = Field(default_factory=list, max_length=3)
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
TOOL_ANNOTATIONS: dict[str, dict] = {
    "query_major_plan": {
        "title": "查询培养方案与转专业课程折抵",
        "description": "查询苏大 143 个本科专业培养方案、分学期课程、毕业学分与转专业课程对照。",
        "requires_confirmation": False,
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
    "search_labs_hybrid": {
        "title": "检索苏大科研课题组",
        "description": "按研究方向、导师姓名、学院、校区及已有技能软匹配检索苏大 1,105 个公开课题组，支持两跳邻近扩展。",
        "requires_confirmation": False,
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
    "search_outlets_hybrid": {
        "title": "检索就业岗位与能力画像",
        "description": "按专业、AI 风险、学历偏好与面试轮次检索 306 个无薪资合规岗位画像。",
        "requires_confirmation": False,
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
    "search_companies_hybrid": {
        "title": "检索长三角实习企业",
        "description": "按城市、行业与专业适配度检索 235+ 长三角公开校招/实习企业。",
        "requires_confirmation": False,
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
    "search_competitions_hybrid": {
        "title": "检索分级学科竞赛与 84 白名单",
        "description": "按 T0–T3 分级、硬核赛道及 84 项白名单检索 175 项学科竞赛及时间窗。",
        "requires_confirmation": False,
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
    "search_grad_programs": {
        "title": "检索苏大研招专业目录",
        "description": "按学院、学硕/专硕、是否统考 408 及数学级别检索苏大 29 院研招目录。",
        "requires_confirmation": False,
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
    "lookup_policy_clauses": {
        "title": "查询校内学业与奖助政策条款",
        "description": "检索保研推免、考研、考公选调、奖助学金、征兵入伍与创新创业公开政策条款。",
        "requires_confirmation": False,
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
    "check_gpa_and_calendar": {
        "title": "查询学业红线日历与学分绩点规则",
        "description": "按年级、月份与紧急度查询苏大校历红线节点、毕业学分规则及分学科求职攻略。",
        "requires_confirmation": False,
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
}

ACTION_PLUGIN_ANNOTATIONS: dict[str, dict] = {
    "weekly_plan": {
        "title": "每周学习计划（整数分钟核算）",
        "description": "按每周时长预算严格以整数分钟分配任务，支持单项修改后确定性重算守恒，覆盖已有计划前需确认。",
        "requires_confirmation": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "major_id": {"type": "string"},
                "grade": {"type": "integer", "minimum": 1, "maximum": 5},
                "weekly_hours": {"type": ["integer", "null"], "minimum": 1, "maximum": 84},
                "total_minutes": {"type": ["integer", "null"]},
            },
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": False,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        },
    },
    "outreach_email": {
        "title": "课题组套磁信草稿（仅预览）",
        "description": "基于已核验 lab_id、目录原文研究方向与公开邮箱生成脱敏自荐信草稿，默认称谓「老师」，禁止自动发送。",
        "requires_confirmation": True,
        "inputSchema": {
            "type": "object",
            "required": ["lab_id"],
            "properties": {
                "lab_id": {"type": "string"},
                "student_major": {"type": "string"},
                "student_grade": {"type": "integer", "minimum": 1, "maximum": 5},
                "student_skills": {"type": "array", "items": {"type": "string"}},
                "completed_courses": {"type": "array", "items": {"type": "string"}},
                "auto_send": {"type": "boolean", "const": False},
            },
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": True,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        },
    },
    "credit_checklist": {
        "title": "培养方案学分与先修缺口核对表",
        "description": "严格依据已勾选 completed_course_ids 核算已修/缺口学分与先修阻塞；未勾选时交付待勾选核心课清单。",
        "requires_confirmation": True,
        "inputSchema": {
            "type": "object",
            "required": ["major_id"],
            "properties": {
                "major_id": {"type": "string"},
                "current_semester": {"type": "integer", "minimum": 1, "maximum": 10},
                "completed_course_ids": {"type": "array", "items": {"type": "string"}},
                "target_transfer_major_id": {"type": ["string", "null"]},
            },
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": True,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        },
    },
    "competition_ics": {
        "title": "竞赛与校园日程导出 (.ics)",
        "description": "导出 RFC 5545 标准日历文件；精确日期标截止事件，仅有月份标筹备提醒并注明以当年正式通知为准。",
        "requires_confirmation": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "filename": {"type": "string"},
                "event_count": {"type": "integer", "minimum": 1},
            },
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": True,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        },
    },
    "compare_add": {
        "title": "课题组对比托盘（幂等加入）",
        "description": "将已核验 lab_id 加入对比托盘，重复点击不误取消，满 2 项时提示用户替换。",
        "requires_confirmation": False,
        "inputSchema": {
            "type": "object",
            "required": ["item_type", "items"],
            "properties": {
                "item_type": {"type": "string", "enum": ["lab"]},
                "items": {"type": "array", "items": {"type": "object"}},
                "idempotent": {"type": "boolean"},
                "max_compare_items": {"type": "integer", "const": 2},
            },
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": False,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        },
    },
    "tool_shortcut": {
        "title": "白名单站内工具直达",
        "description": "仅允许白名单视图枚举与已核验目录实体 ID 的安全站内跳转，严禁自由拼外链。",
        "requires_confirmation": False,
        "inputSchema": {
            "type": "object",
            "required": ["shortcuts"],
            "properties": {
                "shortcuts": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "required": ["view", "entity_id", "label"],
                        "properties": {
                            "view": {"type": "string"},
                            "entity_id": {"type": "string"},
                            "label": {"type": "string"},
                        },
                    },
                },
            },
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": True,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        },
    },
}


def _compact_input_schema(model_cls: type[BaseModel]) -> dict:
    raw = model_cls.model_json_schema()
    props = {}
    for field_name, spec in raw.get("properties", {}).items():
        clean_spec = {k: v for k, v in spec.items() if k in ("type", "anyOf", "enum", "items", "minimum", "maximum", "maxItems", "maxLength", "default")}
        props[field_name] = clean_spec
    return {
        "type": "object",
        "properties": props,
        "additionalProperties": False,
    }


def tool_descriptors() -> list[dict]:
    """Return lightweight MCP-compatible tool summaries with shared inputSchema and confirmation metadata."""
    items = []
    for name, (entity_type, model_cls) in TOOLS.items():
        meta = TOOL_ANNOTATIONS[name]
        items.append({
            "name": name,
            "entity_type": entity_type,
            "title": meta["title"],
            "description": meta["description"],
            "requires_confirmation": meta["requires_confirmation"],
            "inputSchema": _compact_input_schema(model_cls),
            "annotations": {
                "readOnlyHint": meta["readOnlyHint"],
                "destructiveHint": meta["destructiveHint"],
                "idempotentHint": meta["idempotentHint"],
                "openWorldHint": meta["openWorldHint"],
            },
        })
    return items


def action_plugin_descriptors() -> list[dict]:
    """Return versioned Action-Proposal plugin descriptors with inputSchema and confirmation metadata."""
    return [
        {
            "name": kind,
            "kind": kind,
            "title": meta["title"],
            "description": meta["description"],
            "requires_confirmation": meta["requires_confirmation"],
            "inputSchema": meta["inputSchema"],
            "annotations": dict(meta["annotations"]),
        }
        for kind, meta in ACTION_PLUGIN_ANNOTATIONS.items()
    ]


FIELDS = {
    "lab": ("lab_id", "lab_name"), "outlet": ("outlet_id", "title"),
    "company": ("company_id", "company_name"), "grad": ("program_id", "program_name"),
    "competition": ("comp_id", "name"), "policy": ("entity_id", "title"),
    "major": ("major_id", "major_name"), "calendar": ("event_id", "title"),
    "playbook": ("playbook_id", "title"), "direction": ("direction_id", "name"),
}
NUMBER = re.compile(
    r"(?:GPA|绩点|学分|排名|分数线|比例|门槛|阈值|保研|推免|申请条件|最低要求)\s*(?:至少|最低|不低于|达到|必须|要求|前|为|约|[≥>=:：]){0,5}\s*"
    r"\d+(?:\.\d+)?[%％]?|\d+(?:,\d{3})*(?:\.\d+)?\s*(?:学分|万元|元(?:/年)?|[%％]|绩点|GPA|月|年|分(?!钟)|名|人|天|分钟|个?小时)"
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
        if r.get("transfer_target") and r["transfer_rules"]:
            return f"转入{r['transfer_target']}，" + r["transfer_rules"]["assessment_method"]
        return f"培养方案参考 {r['total_credits_required']:g} 学分，" + "、".join(c["name"] for c in r["stage_courses"][:5])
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
    result.append(EvidenceItem("", kind, row[key], row[title], (snippet or describe(kind, row))[:240],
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

    def execute(self, name, args, embedding=None):
        start = perf_counter()
        a = self.arguments(name, args)
        kind = TOOLS[name][0]
        result = EvidenceBundle(name)
        rows = getattr(self, name)(a)
        key, title = FIELDS[kind]
        candidates = {r[key]: r for r in rows}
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
        if kind == "lab":
            specified = {r["lab_id"] for r in self.labs if r["lab_id"] in query.split() or r["lab_name"] == query}
            if specified:
                named = {r["advisor_name"] for r in self.labs if r["lab_id"] in specified}
                candidates = {i:r for i,r in candidates.items() if i in specified}
                texts = {i:texts[i] for i in candidates}
        if named:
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
