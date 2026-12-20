import re
from collections import defaultdict
from difflib import SequenceMatcher
from functools import lru_cache
from unicodedata import normalize

import networkx as nx

from ..schemas import (
    AcademicEvaluateRequest, AcademicEvaluateResponse, CourseItem, CourseTreeNode, MajorPlan,
    ModuleGapItem, ProvenanceMixin, TransferDiffResult,
)

MODULE_PREFIXES = {
    "general": "通识教育", "basic": "学科基础", "core": "专业核心",
    "elective": "专业选修", "practice": "实践教学",
}
COURSE_STAGE = re.compile(r"(?:上|下|[a-z0-9]+|[一二三四五六七八九])$")


def completion_pct(completed: float, required: float) -> float:
    return round(min(100, 100 * completed / required), 1) if required > 0 else 0.0


def build_course_graph(plan: MajorPlan) -> nx.DiGraph:
    graph = nx.DiGraph()
    graph.add_nodes_from(course.course_id for course in plan.courses)
    graph.add_edges_from((prerequisite, course.course_id) for course in plan.courses
                         for prerequisite in course.prerequisites)
    if not nx.is_directed_acyclic_graph(graph):
        for component in list(nx.strongly_connected_components(graph)):
            graph.remove_edges_from(list(graph.subgraph(component).edges))
    return graph


def course_name(name: str) -> str:
    text = normalize("NFKC", name).casefold()
    text = re.sub(r"[（(](?:上册|第一册|第一学期|1|一|上)[)）]$", "上", text)
    text = re.sub(r"[（(](?:下册|第二册|第二学期|2|二|下)[)）]$", "下", text)
    return re.sub(r"[\W_]", "", text)


@lru_cache(maxsize=32768)
def name_match(left: str, right: str) -> int:
    a, b = course_name(left), course_name(right)
    if not a or not b:
        return 0
    if a == b:
        return 3
    stages = [match[0] if (match := COURSE_STAGE.search(name)) else "" for name in (a, b)]
    if stages[0] != stages[1]:
        return 0
    for family in (("高等数学", "工科高数", "工科数学", "高数"), ("大学英语", "公共英语"),
                   ("思想道德与法治", "思想道德修养与法律基础", "思修"),
                   ("马克思主义基本原理", "马原"), ("大学体育", "公共体育", "体育"),
                   ("线性代数",), ("中国近现代史纲要", "近代史纲要")):
        if all(any(name == prefix + suffix for prefix in family) for name, suffix in zip((a, b), stages)):
            return 2
    if min(len(a), len(b)) >= 5 and (a in b or b in a) and SequenceMatcher(None, a, b).ratio() >= 0.83:
        return 1
    return 0


@lru_cache(maxsize=8192)
def rule_name_match(name: str, course: str) -> bool:
    for option in re.split(r"\s*或\s*", name.removeprefix("同等级")):
        if name_match(option, course) >= 2:
            return True
        # A rule may name a subject without its semester, variant or explanatory note.
        template = re.sub(r"[（(](?:需[^）)]*|部分[^）)]*|上[/／]下)[）)]", "", option)
        course_base = re.split(r"[（(]", course, maxsplit=1)[0]
        if course_name(template) == course_name(course_base) and template.strip():
            return True
    return False


@lru_cache(maxsize=2048)
def term_stage(name: str) -> str:
    canonical = course_name(name)
    match = re.search(r"[上下]$", canonical)
    return match[0] if match else ""


def transfer_candidates(source: MajorPlan, target: MajorPlan, completed: list[CourseItem]):
    all_rules = [rule for plan_rules in (target.transfer_rules, source.transfer_rules) if plan_rules
                 for rule in plan_rules.common_equivalences]
    for i, prior in enumerate(completed):
        prior_term = term_stage(prior.name)
        for j, course in enumerate(target.courses):
            quality = name_match(prior.name, course.name)
            ratio = 1.0
            target_term = term_stage(course.name)
            same_stage = not (prior_term and target_term) or prior_term == target_term
            for rule in all_rules:
                same_source = (rule.source_course_id == prior.course_id if rule.source_course_id
                               else rule_name_match(rule.source_course_name, prior.name))
                same_target = (rule.target_course_id == course.course_id if rule.target_course_id
                               else rule_name_match(rule.target_course_name, course.name))
                reversed_rule = (any(arrow in rule.note for arrow in ("⇄", "⇔"))
                                 and not (rule.source_course_id or rule.target_course_id)
                                 and rule_name_match(rule.target_course_name, prior.name)
                                 and rule_name_match(rule.source_course_name, course.name))
                if (same_source and same_target or reversed_rule) and (same_stage or rule.source_course_id or rule.target_course_id):
                    quality, ratio = 4, rule.credit_ratio
                    break
            credit = round(min(course.credits, prior.credits * max(0, ratio)), 2)
            if quality and credit > 0:
                yield i, j, quality * 10000 + round(credit * 100), credit


def maximum_weight_assignment(weights: list[list[int]]) -> list[int]:
    """Match rows to distinct columns with the Hungarian algorithm. Zero-weight cells allow unmatched courses."""
    if not weights:
        return []
    rows, columns = len(weights), len(weights[0])
    row_potential = [0] * (rows + 1)
    column_potential = [0] * (columns + 1)
    assignment = [0] * (columns + 1)
    predecessor = [0] * (columns + 1)
    for row in range(1, rows + 1):
        assignment[0] = row
        column = 0
        distance = [float("inf")] * (columns + 1)
        seen = [False] * (columns + 1)
        while True:
            seen[column] = True
            active_row = assignment[column]
            delta, next_column = float("inf"), 0
            for candidate in range(1, columns + 1):
                if seen[candidate]:
                    continue
                cost = -weights[active_row - 1][candidate - 1] - row_potential[active_row] - column_potential[candidate]
                if cost < distance[candidate]:
                    distance[candidate], predecessor[candidate] = cost, column
                if distance[candidate] < delta:
                    delta, next_column = distance[candidate], candidate
            for candidate in range(columns + 1):
                if seen[candidate]:
                    row_potential[assignment[candidate]] += delta
                    column_potential[candidate] -= delta
                else:
                    distance[candidate] -= delta
            column = next_column
            if not assignment[column]:
                break
        while column:
            previous = predecessor[column]
            assignment[column] = assignment[previous]
            column = previous
    return assignment[1:]


def transfer_diff(source: MajorPlan, target: MajorPlan, completed: list[CourseItem]) -> TransferDiffResult:
    target_rules = target.transfer_rules
    if not (source.has_detailed_dag and target.has_detailed_dag):
        return TransferDiffResult(
            target_major_id=target.major_id, target_major_name=target.major_name,
            gpa_requirement=target_rules.gpa_requirement if target_rules else "未检索到公开信息",
            assessment_method=target_rules.assessment_method if target_rules else "未检索到公开信息",
            tips=["目录专业提供参考课程与学分，请对照两份执行培养方案确认置换学分与补修课程。",
                  *(target_rules.tips if target_rules else [])],
        )
    # Use course order to resolve equal-weight matches in both runtime modes.
    weights = [[0] * max(len(target.courses), len(completed)) for _ in completed]
    credits = {}
    for source_index, target_index, weight, credit in transfer_candidates(source, target, completed):
        weights[source_index][target_index] = weight
        credits[source_index, target_index] = credit

    recognized = {index: credits[row - 1, index] for index, row in enumerate(maximum_weight_assignment(weights))
                  if (row - 1, index) in credits}
    makeup = [course for i, course in enumerate(target.courses)
              if course.is_core and recognized.get(i, 0) < course.credits]
    tips = ["置换结果为估算，请携带成绩单与课程大纲向接收学院确认课程及学分认定。"]
    if target_rules:
        tips.extend(target_rules.tips)
    return TransferDiffResult(
        target_major_id=target.major_id, target_major_name=target.major_name,
        gpa_requirement=target_rules.gpa_requirement if target_rules else "未检索到公开信息",
        assessment_method=target_rules.assessment_method if target_rules else "未检索到公开信息",
        recognized_courses=[course.name for i, course in enumerate(target.courses) if i in recognized],
        recognized_credits=round(sum(recognized.values()), 2), required_makeup_courses=[course.name for course in makeup],
        makeup_credits=round(sum(course.credits - recognized.get(i, 0) for i, course in enumerate(target.courses)
                                 if course.is_core and recognized.get(i, 0) < course.credits), 2), tips=tips,
    )


def module_credit_totals(modules, courses):
    exact_modules = {name: index for index, requirement in enumerate(modules)
                     for name in (requirement.module_id, requirement.module_name) if name}
    prefixes = [MODULE_PREFIXES.get(requirement.module_id, re.split(r"[（(]", requirement.module_name)[0])
                for requirement in modules]
    credits_by_module = defaultdict(float)
    for course in {row.course_id: row for row in courses}.values():
        index = exact_modules.get(course.module)
        if index is None and course.module:
            candidates = [(len(prefix), i) for i, prefix in enumerate(prefixes)
                          if prefix and course.module.startswith(prefix)]
            if not candidates:
                candidates = [(len(course.module), i) for i, prefix in enumerate(prefixes)
                              if prefix.startswith(course.module)]
            candidates.sort(reverse=True)
            if len(candidates) == 1 or len(candidates) > 1 and candidates[0][0] > candidates[1][0]:
                index = candidates[0][1]
        if index is not None:
            credits_by_module[index] += course.credits
    return [round(credits_by_module[index], 2) for index in range(len(modules))]


def evaluate_academic(request: AcademicEvaluateRequest, plan: MajorPlan,
                      target: MajorPlan | None = None) -> AcademicEvaluateResponse:
    graph = build_course_graph(plan)
    course_map = {course.course_id: course for course in plan.courses}
    completed_ids = set(request.completed_course_ids) & course_map.keys()
    completed = [course for course in plan.courses if course.course_id in completed_ids]
    nodes = []
    for course_id in nx.lexicographical_topological_sort(
        graph, key=lambda key: (course_map[key].recommended_semester if key in course_map else 0, key)
    ):
        if course_id not in course_map:
            continue
        course = course_map[course_id]
        # Retain cyclic or unresolved prerequisite references as blockers in invalid source data.
        missing = [key for key in course.prerequisites if key not in completed_ids]
        status = "completed" if course_id in completed_ids else "locked_by_prereq" if missing else "unlocked"
        nodes.append(CourseTreeNode(**course.model_dump(exclude={"description"}), status=status,
                                    missing_prereqs=missing if status != "completed" else []))

    credits_by_module = module_credit_totals(plan.modules, completed)
    gaps = []
    for index, requirement in enumerate(plan.modules):
        earned = round(credits_by_module[index], 2)
        required = requirement.required_credits
        gaps.append(ModuleGapItem(module_name=requirement.module_name, required_credits=required,
                                  completed_credits=earned, remaining_credits=round(max(0, required - earned), 2),
                                  completion_pct=completion_pct(earned, required)))
    credits = round(sum(course.credits for course in completed), 2)
    return AcademicEvaluateResponse(
        major_id=plan.major_id, major_name=plan.major_name, college=plan.college,
        current_semester=request.current_semester, total_credits_required=plan.total_credits_required,
        completed_credits=credits, completion_pct=completion_pct(credits, plan.total_credits_required),
        course_nodes=nodes, module_gaps=gaps,
        unlocked_next_courses=[node for node in nodes if node.status == "unlocked"
                               and node.recommended_semester <= request.current_semester + 1],
        acquired_skills=list(dict.fromkeys(skill for course in completed for skill in course.skills_gained)),
        has_detailed_dag=plan.has_detailed_dag,
        has_credit_table=bool(plan.modules and plan.courses),
        major_core_skills=plan.major_core_skills, curriculum_highlights=plan.curriculum_highlights,
        transfer_diff=transfer_diff(plan, target, completed) if target else None,
        provenance=ProvenanceMixin.model_validate(plan.model_dump()),
    )
