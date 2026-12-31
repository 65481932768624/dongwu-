#!/usr/bin/env python3
"""
v9.0 Data validation gate for 东吴学途参谋 (SooPath Advisor).
Validates:
- Valid JSON syntax across data/{majors,labs,competitions,pathways,policies}
- Mandatory provenance fields (source_url, collected_at, confidence_status)
- Valid course prerequisite IDs inside majors/*.json
- Zero personal mobile phone numbers (1[3-9]xxxxxxxxx)
- Zero commercial salary terms or figures across all data files
- Complete competition timelines, policy decoder tabs, and interactive modules
"""

from __future__ import annotations

import json
import re
import sys
from datetime import date
from graphlib import CycleError, TopologicalSorter
from pathlib import Path
from typing import Any, List, Tuple
from unicodedata import normalize
from urllib.parse import urlsplit

from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.experience_validation import complete_experiences
from backend.app.career_sources import recruitment_source_links
from backend.app.catalog_privacy import catalog_academic_names, catalog_privacy_issues, is_student_catalog
from backend.app.data_loader import MAJOR_CATALOG
from backend.app.engines.advisor import policy_destination
from backend.app.llm.guardrail import EMAIL, OFFICIAL_AID_FILES, Guardrail, PHONE, SALARY_REDACTION
from backend.app.schemas import (
    AIImpactWarning, CareerPlaybooksResponse, FreshGradRequirements, GraduateProgramsResponse, YrdCompanyItem,
)

VALID_CONFIDENCE = {"已核实", "待核实", "未检索到"}
POLICY_DECODER_TABS = {
    "domestic_kaoyan", "postgrad_recommendation", "study_abroad", "public_exams", "xuandiao", "grassroots",
    "military_service", "party_youth_league", "student_work_and_volunteer_strategy", "financial_aid",
    "scholarships", "entrepreneurship", "all_advancement", "opc_startup",
}
KPI_TONES = {"dongwu", "lake", "pine", "ginkgo"}
CALENDAR_CATEGORIES = {"选课学业", "保研", "考研", "竞赛大创", "就业实习", "考公选调", "党团奖助", "征兵入伍", "国际留学"}
CALENDAR_URGENCIES = {"红线必办", "重点提前筹备", "常规关注"}
CALENDAR_POLICY_VIEWS = {tab: policy_destination(tab)["policy_view"] for tab in POLICY_DECODER_TABS}
CALENDAR_POLICY_VIEWS.update(credits="courses", gantt="competitions")
EXPERIENCE_MODULES = {
    "life_simulator": dict, "persona_quiz": dict, "crossroads_debates": list,
    "college_directory_and_campuses": list, "lab_outreach_coach": dict, "achievement_badges": list,
}
HARD_TECH_TRACKS = {
    "算法与程序设计", "硬件电路与智能车", "机器人与智能制造", "芯片与网络安全",
    "科研双创与数理建模", "医学人文艺体与专业技能",
}
REQUIRED_T0 = {
    "comp_siemens", "comp_nuedc", "comp_nuedc_even_ti", "comp_smartcar", "comp_robocup", "comp_matibei",
    "comp_baidu_star", "comp_smartcar_outdoor", "comp_robocon", "comp_embedded", "comp_cic", "comp_ciscn",
    "comp_gcxl", "comp_ccf_csp", "comp_sw_cup",
}
OUTLET_SHARDS = {
    "outlets_stem_med.json", "outlets_eng_med_specialized.json",
    "outlets_biz_law_arts.json", "outlets_edu_lang_social_arts.json",
}
OUTLET_TEXT_FIELDS = (
    "degree_preference", "degree_note", "cross_major_difficulty", "cross_major_bridge",
    "suzhou_ecosystem_fit", "suzhou_cluster_note",
)
OUTLET_LIST_FIELDS = (
    "daily_workflow", "resume_star_examples", "career_ladder", "reality_check_pitfalls", "portfolio_checklist",
)
CATALOG_MODULES = {
    "通识教育必修", "通识教育选修（含文化与艺术≥2学分）", "新生研讨课与导论",
    "学科基础与专业核心", "专业方向选修", "集中实践与双创（含劳育与毕业论文/设计）",
}
PLAN_MODULES_2025 = {"通识选修与新生研讨", "思政教育", "专项基础", "学科基础", "专业核心", "综合实践", "专业选修"}


def scan_text_compliance(path: Path, data: Any, errors: List[str], *, major_names=None) -> None:
    rel = path.relative_to(ROOT)
    if is_student_catalog(path) or path.parent.name == "labs":
        if path.parent.name in {"pathways", "policies"}:
            if major_names is None:
                major_names = read_major_names()
        else:
            major_names = None
        errors.extend(f"[{category}] {rel}.{location}: {message}"
                      for location, category, message in catalog_privacy_issues(data, major_names=major_names,
                          preserve_scholarship=path.name in OFFICIAL_AID_FILES,
                          scan_names=path.parent.name in {"pathways", "policies"},
                          verified_labs=(path.parent.name, path.name) == ("labs", "labs_suda.json"),
                          catalog_name=path.name))
        return
    guardrail = Guardrail()
    official_aid = path.parent == DATA_DIR / "policies" and path.name in OFFICIAL_AID_FILES

    def scan(value, location):
        if isinstance(value, dict):
            for key, child in value.items():
                if key != "salary_policy":
                    scan(key.replace("_", " "), location)
                scan(child, f"{location}.{key}")
        elif isinstance(value, list):
            for i, child in enumerate(value):
                scan(child, f"{location}[{i}]")
        elif isinstance(value, (str, int)):
            text = str(value)
            normalized = normalize("NFKC", text)
            if PHONE.search(normalized):
                errors.append(f"[PRIVACY] {rel}.{location}: 发现疑似个人手机号")
            if EMAIL.search(normalized):
                errors.append(f"[PRIVACY] {rel}.{location}: 发现疑似私人邮箱")
            clean, _ = guardrail.filter_text(text, audit=False, free_text=False,
                                              preserve_scholarship=official_aid)
            if clean != text and SALARY_REDACTION in clean:
                errors.append(f"[SALARY] {rel}.{location}: 发现禁用薪资表述")

    scan(data, "$")


def check_provenance(obj: dict, label: str, errors: List[str]) -> None:
    for field in ("source_url", "collected_at", "confidence_status"):
        if field not in obj or not str(obj.get(field, "")).strip():
            errors.append(f"[PROVENANCE] {label}: 缺少必填溯源字段 '{field}'")
    status = obj.get("confidence_status")
    if status and status not in VALID_CONFIDENCE:
        errors.append(f"[PROVENANCE] {label}: 非法 confidence_status='{status}'")


def validate_major(path: Path, data: Any, errors: List[str]) -> int:
    if not isinstance(data, dict):
        errors.append(f"[SCHEMA] {path.name}: 根节点必须是 JSON 对象")
        return 0
    check_provenance(data, path.name, errors)
    courses = data.get("courses", [])
    if not isinstance(courses, list) or not courses:
        errors.append(f"[SCHEMA] {path.name}: courses 不能为空")
        return 0
    if any(not isinstance(course, dict) or not course.get("course_id") for course in courses):
        errors.append(f"[DAG] {path.name}: 课程缺少 course_id")
        return 0
    ids = {c["course_id"] for c in courses}
    if len(ids) != len(courses):
        errors.append(f"[DAG] {path.name}: course_id 重复")
    dependencies = {}
    for c in courses:
        cid = c["course_id"]
        prerequisites = c.get("prerequisites", [])
        if not isinstance(prerequisites, list) or not all(isinstance(pre, str) for pre in prerequisites):
            errors.append(f"[DAG] {path.name}: {cid} 的 prerequisites 格式无效")
            continue
        dependencies[cid] = prerequisites
        for pre in prerequisites:
            if pre not in ids:
                errors.append(f"[DAG] {path.name}: 课程 {cid} 引用了不存在的先修课 '{pre}'")
    try:
        tuple(TopologicalSorter(dependencies).static_order())
    except CycleError as exc:
        errors.append(f"[DAG] {path.name}: 先修关系存在环 {exc.args[1]}")
    return len(courses)


def validate_list_or_wrapped(
    path: Path, data: Any, key_hint: str, errors: List[str]
) -> int:
    items: List[Any] = []
    if isinstance(data, list):
        items = data
    elif isinstance(data, dict):
        for candidate in (key_hint, "items", "labs", "competitions", "outlets", "scholarships"):
            if isinstance(data.get(candidate), list):
                items = data[candidate]
                break
        if not items:
            # Structured policy object (e.g. advancement_policies.json / entrepreneurship_suda.json)
            if "source_url" in data or "confidence_status" in data:
                check_provenance(data, path.name, errors)
            return 1
    else:
        errors.append(f"[SCHEMA] {path.name}: 必须是对象或数组")
        return 0

    for idx, item in enumerate(items):
        if isinstance(item, dict):
            if "source_url" in item or "confidence_status" in item or key_hint in ("labs", "competitions", "outlets"):
                check_provenance(item, f"{path.name}[{idx}]", errors)
    return len(items)


def nonempty_text(value) -> bool:
    return isinstance(value, str) and bool(value.strip())


def nonempty_text_list(value, minimum: int = 1) -> bool:
    return isinstance(value, list) and len(value) >= minimum and all(map(nonempty_text, value))


def has_rows(rows, minimum: int) -> bool:
    return isinstance(rows, list) and len(rows) >= minimum and all(isinstance(row, dict) and row for row in rows)


def validate_competitions(rows: Any, errors: List[str]) -> None:
    if not isinstance(rows, list) or len(rows) != 175:
        errors.append("[COMPETITIONS] 竞赛库必须包含 175 条赛事")
        return
    top_tier = {row["comp_id"] for row in rows
                if isinstance(row, dict) and row.get("tier") == "T0" and nonempty_text(row.get("comp_id"))}
    if len(top_tier) < 26 or not REQUIRED_T0 <= top_tier:
        errors.append(f"[COMPETITIONS] T0 赛事 {len(top_tier)}/26，缺少 {sorted(REQUIRED_T0 - top_tier)}")
    for index, row in enumerate(rows):
        label = f"core_competitions.json[{index}]"
        if not isinstance(row, dict):
            errors.append(f"[COMPETITIONS] {label}: 无效赛事条目")
            continue
        track = row.get("hard_tech_track")
        if not nonempty_text(track) or track not in HARD_TECH_TRACKS or not nonempty_text(row.get("tier_reason")):
            errors.append(f"[COMPETITIONS] {label}: 缺少有效的硬核赛道或定级依据")
        for window in ("registration_window", "school_selection_window", "preliminary_window", "final_window", "frequency"):
            if not isinstance(row.get(window), str) or not row[window].strip():
                errors.append(f"[COMPETITIONS] {label}: 缺少 {window}")
        timeline = row.get("timeline_months")
        if (not isinstance(timeline, dict) or not {"reg", "prep", "prelim", "final"} <= timeline.keys()
                or any(not isinstance(months, list) or not months
                       or any(type(month) is not int or not 1 <= month <= 12 for month in months)
                       for months in timeline.values())):
            errors.append(f"[COMPETITIONS] {label}: timeline_months 必须为各阶段列出 1–12 的月份")


def validate_outlet_rows(rows: Any, label: str, errors: List[str]) -> list[str]:
    if not has_rows(rows, 1):
        errors.append(f"[OUTLETS] {label}: 缺少有效岗位条目")
        return []
    ids = []
    for row in rows:
        if nonempty_text(row.get("outlet_id")):
            ids.append(row["outlet_id"])
        item = f"{label}/{row.get('outlet_id')}"
        for field in ("outlet_id", *OUTLET_TEXT_FIELDS):
            if not nonempty_text(row.get(field)):
                errors.append(f"[OUTLETS] {item}: 缺少 {field}")
        for field in OUTLET_LIST_FIELDS:
            values = row.get(field)
            if not nonempty_text_list(values):
                errors.append(f"[OUTLETS] {item}: 缺少有效 {field}")
        fresh_grad = row.get("fresh_grad_requirements")
        if not isinstance(fresh_grad, dict):
            errors.append(f"[OUTLETS] {item}: 缺少 fresh_grad_requirements")
        else:
            for field, spec in FreshGradRequirements.model_fields.items():
                if field == "recruitment_source_links":
                    links = fresh_grad.get(field)
                    labels = fresh_grad.get("recruitment_sources")
                    if links is not None and (not nonempty_text_list(labels) or links != recruitment_source_links(labels)):
                        errors.append(f"[OUTLETS] {item}: 招聘链接必须匹配已核验官方入口")
                    continue
                valid = nonempty_text if spec.annotation is str else nonempty_text_list
                if not valid(fresh_grad.get(field)):
                    errors.append(f"[OUTLETS] {item}: 缺少有效 fresh_grad_requirements.{field}")
            cohort_scope = fresh_grad.get("cohort_scope")
            if isinstance(cohort_scope, str) and not (
                re.search(r"2025\s*[–—-]\s*2028", cohort_scope)
                or all(str(year) in cohort_scope for year in range(2025, 2029))
            ):
                errors.append(f"[OUTLETS] {item}: cohort_scope 必须覆盖 2025–2028 届")
        try:
            warning = AIImpactWarning.model_validate(row.get("ai_impact_warning"))
            if not all(map(nonempty_text, (warning.summary, warning.fresh_grad_action, warning.evidence_source))) or not all(
                map(nonempty_text_list, (warning.replaceable_tasks, warning.human_moat, warning.ai_augmented_skills))
            ):
                raise ValueError("blank warning field")
        except ValueError:
            errors.append(f"[OUTLETS] {item}: 缺少有效 ai_impact_warning")
        rounds = row.get("interview_rounds")
        if not has_rows(rounds, 3) or len(rounds) != 3 or any(
            not all(nonempty_text(stage.get(field)) for field in ("round", "focus"))
            or not has_rows(stage.get("sample_questions"), 2)
            or any(not all(nonempty_text(question.get(field)) for field in ("q", "tip"))
                   for question in stage["sample_questions"])
            for stage in rounds
        ):
            errors.append(f"[OUTLETS] {item}: 必须包含 3 轮结构化面试，每轮至少 2 道题及答题思路")
    return ids


def validate_policy_decoders(data: Any, errors: List[str]) -> None:
    guides = data.get("guides") if isinstance(data, dict) else None
    if not isinstance(guides, dict) or guides.keys() != POLICY_DECODER_TABS:
        errors.append("[POLICIES] policy_decoder_guides.json 必须包含全部 14 个政策标签")
        return
    if data.get("version") != "9.0":
        errors.append("[POLICIES] policy_decoder_guides.json 版本必须为 9.0")
    for tab, guide in guides.items():
        if not isinstance(guide, dict):
            errors.append(f"[POLICIES] {tab}: 无效政策解读条目")
            continue
        if (guide.get("tab_id") != tab or not guide.get("headline")
                or not isinstance(guide.get("plain_tldr"), dict) or not guide["plain_tldr"]
                or any(not isinstance(guide.get(field), list) or not guide[field]
                       for field in ("by_persona", "journey_steps", "top_five_pitfalls"))):
            errors.append(f"[POLICIES] {tab}: 缺少政策解读层")
        cards = guide.get("kpi_cards")
        if not has_rows(cards, 4) or len(cards) != 4 or any(
            not all(nonempty_text(card.get(field)) for field in ("label", "value", "note", "tone"))
            or card["tone"] not in KPI_TONES for card in cards
        ):
            errors.append(f"[POLICIES] {tab}: kpi_cards 必须包含 4 张有效卡片")
        table = guide.get("comparison_table")
        if not isinstance(table, dict) or not nonempty_text(table.get("title")):
            errors.append(f"[POLICIES] {tab}: comparison_table 缺少标题或表格")
        else:
            columns, rows = table.get("columns"), table.get("rows")
            if (not nonempty_text_list(columns) or not isinstance(rows, list) or not rows
                    or any(not nonempty_text_list(row) or len(row) != len(columns) for row in rows)):
                errors.append(f"[POLICIES] {tab}: comparison_table 的每行必须与列宽一致")
        if not nonempty_text_list(guide.get("required_materials_checklist"), 4):
            errors.append(f"[POLICIES] {tab}: required_materials_checklist 至少需 4 项")
        for field, minimum, keys in (
            ("deep_faq", 4, ("q", "a")),
            ("jargon_buster", 7, ("term", "plain_meaning")),
            ("eligibility_conditions_matrix", 1, (
                "condition_name", "exact_requirement", "quantitative_threshold", "veto_or_note", "applies_to")),
            ("sub_policies_encyclopedia", 1, (
                "sub_policy_title", "official_basis", "core_benefit_or_goal", "exact_conditions",
                "key_numbers_or_quota", "how_to_apply", "common_trap")),
            ("plain_language_scenarios", 3, ("student_profile", "can_apply_verdict", "step_by_step_explanation")),
        ):
            rows = guide.get(field)
            if not has_rows(rows, minimum) or any(not all(nonempty_text(row.get(key)) for key in keys) for row in rows):
                errors.append(f"[POLICIES] {tab}: {field} 至少需 {minimum} 条完整记录")


def https_url(value) -> bool:
    if not isinstance(value, str) or not value.startswith("https://") or any(char.isspace() for char in value):
        return False
    try:
        return bool(urlsplit(value).hostname and Guardrail().filter_url(value, audit=False)[1])
    except ValueError:
        return False


def validate_catalog_provenance(row, label, errors):
    check_provenance(row, label, errors)
    if not https_url(row.get("source_url")):
        errors.append(f"[PROVENANCE] {label}: source_url 必须为有效 HTTPS URL")
    try:
        value = row.get("collected_at")
        if date.fromisoformat(value).isoformat() != value:
            raise ValueError
    except (TypeError, ValueError):
        errors.append(f"[PROVENANCE] {label}: collected_at 必须为 ISO 日期")


def validate_v9_catalog(data, collection, model, id_field, minimum, errors, *, major_ids=()):
    label = f"[V9] {collection}"
    rows = data.get(collection) if isinstance(data, dict) else None
    if not has_rows(rows, minimum):
        errors.append(f"{label}: 至少需 {minimum} 条有效记录")
        return 0
    if data.get("version") != "9.0":
        errors.append(f"{label}: 版本必须为 9.0")
    ids = {row[id_field] for row in rows if nonempty_text(row.get(id_field))}
    if len(ids) != len(rows):
        errors.append(f"{label}: {id_field} 必须有效且唯一")
    if collection == "companies":
        for index, row in enumerate(rows):
            try:
                model.model_validate(row)
            except ValidationError:
                errors.append(f"{label}[{index}]: 企业字段结构无效")
            if not https_url(row.get("official_careers_url")):
                errors.append(f"{label}[{index}]: official_careers_url 必须为有效 HTTPS URL")
    else:
        try:
            model.model_validate(data)
        except ValidationError as exc:
            errors.extend(f"{label}: {'.'.join(map(str, error['loc']))} 字段结构无效" for error in exc.errors())
        validate_catalog_provenance(data, label, errors)
    for index, row in enumerate(rows):
        validate_catalog_provenance(row, f"{label}[{index}]", errors)
    if collection == "programs":
        if len({row["college"] for row in rows if nonempty_text(row.get("college"))}) != 29:
            errors.append(f"{label}: 必须覆盖 29 个学院")
        if not has_rows(data.get("doctoral_disciplines_overview"), 35):
            errors.append(f"{label}: 缺少 35 个博士学位授权点")
    if collection == "playbooks":
        mapping = data.get("major_to_playbook_map")
        if (len(rows) != 6 or not isinstance(mapping, dict) or set(mapping) != set(major_ids)
                or len(mapping) != 143 or not all(map(nonempty_text, mapping.values())) or set(mapping.values()) != ids):
            errors.append(f"{label}: 6 个求职攻略须覆盖全部 143 个专业")
    return len(rows)


def validate_campus_calendar(data: Any, errors: List[str]) -> None:
    events = data.get("events") if isinstance(data, dict) else None
    if not has_rows(events, 96):
        errors.append("[CALENDAR] campus_calendar_suda.json 必须包含至少 96 条事件")
        return
    if data.get("version") != "8.0" or data.get("total") != len(events):
        errors.append("[CALENDAR] 校园日历版本必须为 8.0，total 必须与事件数一致")
    categories = data.get("categories")
    if (not nonempty_text_list(categories) or len(categories) != len(CALENDAR_CATEGORIES)
            or set(categories) != CALENDAR_CATEGORIES
            or {event["category"] for event in events if nonempty_text(event.get("category"))} != CALENDAR_CATEGORIES):
        errors.append("[CALENDAR] 标签及事件必须覆盖全部 9 个类别")
    seen_ids = set()
    for index, event in enumerate(events):
        label = f"[CALENDAR] events[{index}]"
        event_id = event.get("event_id")
        if not isinstance(event_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]+", event_id) or event_id in seen_ids:
            errors.append(f"{label}: event_id 必须有效且唯一")
        if isinstance(event_id, str):
            seen_ids.add(event_id)
        month = event.get("month")
        if type(month) is not int or not 1 <= month <= 12:
            errors.append(f"{label}: month 必须为 1 到 12 的整数")
        if "occurrence_date" in event:
            try:
                raw_date = event["occurrence_date"]
                occurrence = date.fromisoformat(raw_date)
                if occurrence.isoformat() != raw_date or occurrence.month != month:
                    raise ValueError("Invalid occurrence date")
            except (TypeError, ValueError):
                errors.append(f"{label}: occurrence_date 必须为该月的有效 ISO 日期")
        for value in [event.get(key) for key in ("period_label", "title", "action_summary")]:
            if not nonempty_text(value) or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", value):
                errors.append(f"{label}: 日程文字为空或包含控制字符")
        for field, options in (("category", CALENDAR_CATEGORIES), ("urgency", CALENDAR_URGENCIES)):
            if not nonempty_text(event.get(field)) or event[field] not in options:
                errors.append(f"{label}: 无效 {field}")
        lead = event.get("prep_lead_days")
        if type(lead) is not int or lead <= 0:
            errors.append(f"{label}: prep_lead_days 必须为正整数")
        tab = event.get("policy_tab")
        if not nonempty_text(tab) or tab not in CALENDAR_POLICY_VIEWS or event.get("policy_view") != CALENDAR_POLICY_VIEWS[tab]:
            errors.append(f"{label}: 无效 policy_view / policy_tab 跳转目标")
        checklist = event.get("checklist_items")
        if not nonempty_text_list(checklist) or any(re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", item) for item in checklist):
            errors.append(f"{label}: checklist_items 不能为空或包含控制字符")


def read_major_names() -> frozenset[str]:
    try:
        catalog = json.loads((DATA_DIR / "majors" / MAJOR_CATALOG).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        catalog = {}
    return catalog_academic_names(catalog)


def main() -> int:
    errors: List[str] = []
    stats: List[Tuple[str, int]] = []
    catalog_dags = set()
    detail_dags = set()
    deep_outlet_ids = []
    major_names = read_major_names()
    major_ids = set()

    json_files = sorted(DATA_DIR.rglob("*.json"))
    if not json_files:
        print("[FAIL] E:\\dongwu_xuetu\\data 下未找到任何 JSON 文件。")
        return 1
    for name in ("competitions/core_competitions.json", "policies/military_service_suda.json",
                 "policies/policy_decoder_guides.json", "policies/campus_calendar_suda.json", "interactive/v6_experiences.json",
                 "policies/suda_graduate_programs.json", "pathways/yrd_internship_companies.json",
                 "pathways/discipline_career_playbooks.json",
                 *[f"pathways/{name}" for name in sorted(OUTLET_SHARDS)]):
        if DATA_DIR / name not in json_files:
            errors.append(f"[SCHEMA] 缺少 v9.0 数据文件 {name}")

    for jf in json_files:
        rel = jf.relative_to(DATA_DIR)
        raw = jf.read_text(encoding="utf-8-sig")
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            errors.append(f"[JSON] {rel}: 解析失败 {exc}")
            continue
        scan_text_compliance(jf, parsed, errors, major_names=major_names)

        top = rel.parts[0] if len(rel.parts) > 1 else ""
        if top == "majors":
            if jf.name == "suda_all_majors_catalog.json":
                count = validate_list_or_wrapped(jf, parsed, "majors", errors)
                majors = parsed.get("majors", []) if isinstance(parsed, dict) else []
                major_ids = {row.get("major_id") for row in majors if isinstance(row, dict)}
                if len(major_ids - {None}) != 143 or count != 143:
                    errors.append("[CATALOG] 目录必须包含 143 个唯一专业")
                for row in majors:
                    if not isinstance(row, dict):
                        errors.append("[CATALOG] 无效专业条目")
                        continue
                    if row.get("has_detailed_dag"):
                        catalog_dags.add(row.get("major_id"))
                    courses = row.get("semester_course_plan")
                    modules = row.get("module_credits")
                    verified = row.get("has_detailed_dag") and row.get("confidence_status") == "已核实"
                    expected = PLAN_MODULES_2025 if verified else CATALOG_MODULES
                    if (not isinstance(courses, list) or not courses
                            or not isinstance(modules, dict) or modules.keys() != expected):
                        errors.append(f"[CATALOG] {row.get('major_id')}: 缺少分学期课程或培养方案模块不匹配")
                        continue
                    if verified and (not all(isinstance(n, (int, float)) and n >= 0 for n in modules.values())
                                     or sum(modules.values()) != row.get("total_credits_required")
                                     or row.get("total_credits_required") != row.get("total_credits_reference")):
                        errors.append(f"[CATALOG] {row.get('major_id')}: 核实方案模块学分与目录总学分不一致")
                    if any(not isinstance(course, dict) or course.get("module") not in modules
                           or not course.get("course_id") or not isinstance(course.get("credits"), (int, float))
                           for course in courses):
                        errors.append(f"[CATALOG] {row.get('major_id')}: 课程标识、学分或模块无效")
                    elif len({course["course_id"] for course in courses}) != len(courses):
                        errors.append(f"[CATALOG] {row.get('major_id')}: course_id 重复")
            else:
                count = validate_major(jf, parsed, errors)
                if isinstance(parsed, dict):
                    if parsed.get("major_id") in detail_dags:
                        errors.append(f"[DAG] {jf.name}: major_id 重复")
                    detail_dags.add(parsed.get("major_id"))
        elif top == "labs":
            count = validate_list_or_wrapped(jf, parsed, "labs", errors)
        elif top == "competitions":
            count = validate_list_or_wrapped(jf, parsed, "competitions", errors)
            if jf.name == "core_competitions.json":
                validate_competitions(parsed.get("competitions") if isinstance(parsed, dict) else None, errors)
        elif top == "pathways":
            if jf.name == "yrd_internship_companies.json":
                count = validate_v9_catalog(parsed, "companies", YrdCompanyItem, "company_id", 235, errors)
            elif jf.name == "discipline_career_playbooks.json":
                count = validate_v9_catalog(parsed, "playbooks", CareerPlaybooksResponse, "playbook_id", 6, errors,
                                            major_ids=major_ids)
            else:
                count = validate_list_or_wrapped(jf, parsed, "outlets", errors)
            if jf.name in OUTLET_SHARDS:
                rows = parsed.get("outlets") if isinstance(parsed, dict) else parsed
                deep_outlet_ids.extend(validate_outlet_rows(rows, jf.name, errors))
        elif top == "directions":
            count = validate_list_or_wrapped(jf, parsed, "directions", errors)
        elif top == "policies":
            count = validate_list_or_wrapped(jf, parsed, "scholarships", errors)
            if jf.name == "policy_decoder_guides.json":
                validate_policy_decoders(parsed, errors)
                count = len(parsed["guides"]) if isinstance(parsed, dict) and isinstance(parsed.get("guides"), dict) else 0
            elif jf.name == "suda_graduate_programs.json":
                count = validate_v9_catalog(parsed, "programs", GraduateProgramsResponse, "program_id", 227, errors)
            elif jf.name == "campus_calendar_suda.json":
                validate_campus_calendar(parsed, errors)
                if isinstance(parsed, dict) and isinstance(parsed.get("events"), list):
                    count = len(parsed["events"])
        elif top == "interactive" and jf.name == "v6_experiences.json":
            count = len(EXPERIENCE_MODULES) if complete_experiences(parsed) else 0
            if not count:
                errors.append("[EXPERIENCES] v6_experiences.json 缺少完整的 v7.0 互动模块")
            if isinstance(parsed, dict):
                check_provenance(parsed, jf.name, errors)
        else:
            count = 1
        stats.append((str(rel), count))

    if len(detail_dags - {None}) != 28 or detail_dags != catalog_dags:
        errors.append("[DAG] 目录标记必须与 28 个详细培养方案逐一对应")
    if len(deep_outlet_ids) < 300 or len(set(deep_outlet_ids)) != len(deep_outlet_ids):
        errors.append("[OUTLETS] 四个岗位库分片必须合计包含至少 300 条唯一岗位")
    print("=== 东吴学途参谋 v9.0 数据合规与结构校验报告 ===")
    for name, count in stats:
        print(f"  - {name}: {count} 条")

    if errors:
        print(f"\n[FAIL] 发现 {len(errors)} 个问题：")
        for err in errors[:50]:
            print(f"  * {err}")
        if len(errors) > 50:
            print(f"  ... 另有 {len(errors) - 50} 个问题")
        return 1

    print(f"\n[PASS] 共校验 {len(json_files)} 个 JSON 文件，0 个错误。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
