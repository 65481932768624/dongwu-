"""Pure credit accounting utilities shared across Data and Engine layers."""
import re
from collections import defaultdict

MODULE_PREFIXES = {
    "general": "通识教育",
    "basic": "学科基础",
    "core": "专业核心",
    "elective": "专业选修",
    "practice": "实践教学",
}


def completion_pct(completed: float, required: float) -> float:
    return round(min(100, 100 * completed / required), 1) if required > 0 else 0.0


def module_credit_totals(modules, courses):
    exact_modules = {
        name: index
        for index, requirement in enumerate(modules)
        for name in (requirement.module_id, requirement.module_name)
        if name
    }
    prefixes = [
        MODULE_PREFIXES.get(requirement.module_id, re.split(r"[（(]", requirement.module_name)[0])
        for requirement in modules
    ]
    credits_by_module = defaultdict(float)
    for course in {row.course_id: row for row in courses}.values():
        index = exact_modules.get(course.module)
        if index is None and course.module:
            candidates = [
                (len(prefix), i)
                for i, prefix in enumerate(prefixes)
                if prefix and course.module.startswith(prefix)
            ]
            if not candidates:
                candidates = [
                    (len(course.module), i)
                    for i, prefix in enumerate(prefixes)
                    if prefix.startswith(course.module)
                ]
            candidates.sort(reverse=True)
            if len(candidates) == 1 or len(candidates) > 1 and candidates[0][0] > candidates[1][0]:
                index = candidates[0][1]
        if index is not None:
            credits_by_module[index] += course.credits
    return [round(credits_by_module[index], 2) for index in range(len(modules))]
