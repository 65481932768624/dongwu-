"""Native function contracts shared by the ReAct loop and the proxy allowlist."""


def _object(properties, required=()):
    return {"type": "object", "properties": properties, "required": list(required),
            "additionalProperties": False}


def _tool(name, description, fields, required=()):
    return {"type": "function", "function": {
        "name": name, "description": description, "parameters": _object(fields, required),
    }}


_TEXT = {"type": "string"}
_TEXTS = {"type": "array", "items": _TEXT}
_SEARCH = {"query": _TEXT, "top_k": {"type": "integer", "minimum": 1, "maximum": 5}}
_PLAN = {"major_id": _TEXT, "target_transfer_major_id": _TEXT,
         "current_semester": {"type": "integer", "minimum": 1, "maximum": 10}}
_TASK = _object({
    "title": _TEXT, "category": _TEXT, "minutes": {"type": "integer", "minimum": 0},
    "day_hint": _TEXT, "deliverable": _TEXT, "evidence_id": _TEXT,
}, ("title", "category", "minutes", "deliverable"))

_RATING = {"type": "integer", "minimum": 1, "maximum": 5}
_QUESTION = _object({
    "id": _TEXT, "question": _TEXT, "multi_select": {"type": "boolean"},
    "options": {**_TEXTS, "minItems": 2, "maxItems": 6},
}, ("id", "question", "multi_select", "options"))
_CRITERION = _object({"key": _TEXT, "label": _TEXT, "weight": _RATING}, ("key", "label", "weight"))
_OPTION = _object({
    "name": _TEXT, "tagline": _TEXT, "fit_for": _TEXT,
    "scores": {"type": "object", "additionalProperties": _RATING},
    "pros": _TEXTS, "cons": _TEXTS, "risks": _TEXTS, "evidence_ids": _TEXTS,
}, ("name", "tagline", "fit_for", "scores", "pros", "cons", "risks", "evidence_ids"))

V22_OPENAI_TOOLS = [
    _tool("search_suda_labs", "按方向或导师查苏大课题组。细分方向可附邻近检索词。", {
        **_SEARCH, "campus": {"type": "string", "enum": ["未来校区", "天赐庄校区", "独墅湖校区", "阳澄湖校区"]},
        "college": _TEXT, "expanded_queries": {**_TEXTS, "maxItems": 3},
    }, ("query",)),
    _tool("query_major_plan", "查专业培养方案、分学期课程、先修和转专业要求。",
          {**_PLAN, "major_query": _TEXT}),
    _tool("lookup_suda_policies", "查苏大政策、推免、奖助、征兵、选调与校历。", {
        "query": _TEXT, "month": {"type": "integer", "minimum": 1, "maximum": 12},
        "grade": {"type": "integer", "minimum": 1, "maximum": 5},
    }, ("query",)),
    _tool("search_competitions_and_grad", "查学科竞赛白名单或研究生招生目录及考试科目。", {
        **_SEARCH, "scope": {"type": "string", "enum": ["competition", "grad", "both"]},
        "tier": {"type": "string", "enum": ["T0", "T1", "T2", "T3"]}, "uses_408": {"type": "boolean"},
    }, ("scope", "query")),
    _tool("search_career_and_companies", "查职业方向、岗位能力和长三角实习企业。", {
        **_SEARCH, "scope": {"type": "string", "enum": ["outlet", "company", "both"]}, "city": _TEXT,
    }, ("scope", "query")),
    _tool("upsert_weekly_plan", "创建或修订周计划。提交完整任务列表，分钟合计应等于每周小时数乘 60。", {
        "title": _TEXT, "weekly_hours": {"type": "number", "exclusiveMinimum": 0, "maximum": 168},
        "focus_summary": _TEXT, "tasks": {"type": "array", "items": _TASK, "minItems": 1, "maxItems": 64},
        "revision_note": _TEXT,
    }, ("title", "weekly_hours", "focus_summary", "tasks")),
    _tool("draft_outreach_email", "结合学生经历和已核实方向撰写或润色完整套磁信草稿，仅供确认。", {
        "lab_id": _TEXT, "advisor_name": _TEXT, "lab_name": _TEXT, "subject": _TEXT, "body": _TEXT,
        "prep_checklist": _TEXTS, "revision_note": _TEXT,
    }, ("advisor_name", "lab_name", "subject", "body", "prep_checklist")),
    _tool("build_academic_checklist", "按已修课程重算学分、先修缺口和转专业补修，附上建议与行动。", {
        **_PLAN, "advisor_notes": _TEXT, "priority_actions": _TEXTS, "revision_note": _TEXT,
    }, ("advisor_notes", "priority_actions")),
    _tool("evaluate_gpa_and_eligibility", "按苏大4.0抛物线绩点公式反推目标GPA所需均分，并确定性诊断推免、奖助、转专业与选调资格，生成或更新诊断画布。", {
        "current_gpa": {"type": "number", "minimum": 0, "maximum": 4},
        "completed_gpa_credits": {"type": "number", "minimum": 0, "maximum": 300},
        "remaining_gpa_credits": {"type": "number", "minimum": 0, "maximum": 300},
        "target_gpa": {"type": "number", "minimum": 1, "maximum": 4},
        "rank_pct": {"type": "number", "minimum": 1, "maximum": 100},
        "comprehensive_rank_pct": {"type": "number", "minimum": 1, "maximum": 100},
        "cet4_score": {"type": "integer", "minimum": 0, "maximum": 710},
        "cet6_score": {"type": "integer", "minimum": 0, "maximum": 710},
        "has_failed_course": {"type": "boolean"},
        "volunteer_hours": {"type": "number", "minimum": 0, "maximum": 2000},
        "focus_tracks": {"type": "array", "items": {"type": "string", "enum": ["postgrad", "scholarship", "transfer", "xuandiao"]}, "maxItems": 4},
        "advisor_notes": _TEXT, "priority_actions": _TEXTS, "revision_note": _TEXT,
    }, ("advisor_notes", "priority_actions")),
    _tool("request_student_clarification", "关键条件缺失且猜测会影响规划时，提出可跳过的单选或多选问题。禁止索取隐私。", {
        "title": _TEXT, "reason": _TEXT,
        "questions": {"type": "array", "items": _QUESTION, "minItems": 1, "maxItems": 3},
    }, ("title", "reason", "questions")),
    _tool("build_decision_matrix", "比较多个方案，生成可调权重的决策矩阵草稿。只引用本轮证据，不估计录取概率。", {
        "title": _TEXT, "decision_question": _TEXT,
        "criteria": {"type": "array", "items": _CRITERION, "minItems": 2, "maxItems": 6},
        "options": {"type": "array", "items": _OPTION, "minItems": 2, "maxItems": 4},
        "recommendation_summary": _TEXT, "revision_note": _TEXT,
    }, ("title", "decision_question", "criteria", "options", "recommendation_summary")),
]

V22_TOOL_NAMES = tuple(tool["function"]["name"] for tool in V22_OPENAI_TOOLS)
V22_READ_TOOLS = frozenset(V22_TOOL_NAMES[:5])
V22_ARTIFACT_TOOLS = frozenset(V22_TOOL_NAMES[5:]) - {"request_student_clarification"}
