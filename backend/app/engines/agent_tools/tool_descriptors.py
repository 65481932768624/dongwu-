"""MCP-style tool & action plugin schemas, safety annotations and descriptor builders (L2_ENGINES)."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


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
                "overwrite_existing_requires_confirm": {"type": "boolean"},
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
                "on_full": {"type": "string", "enum": ["prompt_replace"]},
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
