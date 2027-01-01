"""Accept only reconstructible academic facts. Never repair a rejected fact."""
import re
from unicodedata import category, normalize

from pydantic import ValidationError

from ...core.agent_schemas import MemoryFactInput, PROJECT_DOMAINS, SKILL_TAGS
from ...core.guardrail import Guardrail
from ..text_matching import GOAL_LABELS
from .redline_guardrail import clean_input

_GOALS = {**GOAL_LABELS, **{v: v for v in GOAL_LABELS.values()},
          "留学": "海外留学", "考公": "考公与选调", "进组": "科研进组",
          "奖学金": "奖学金与综测", "双创": "创新创业", "直接就业": "就业"}
_CAMPUSES = {"未来校区", "天赐庄校区", "独墅湖校区", "阳澄湖校区"}
_DEFAULT_IGNORABLE = re.compile(
    r"[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f"
    r"\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufff8"
    r"\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]"
)
_ID_DIGITS = re.compile(
    r"[0-9]{8}|1[3-9]\d(?:[-_]?\d){8}|(?:19|20)\d{2}[-_]?\d{4,8}|\d{6}[-_]?\d{8}[-_]?\d{3}[0-9x]",
    re.ASCII,
)
_ID_TOKENS = re.compile(
    r"salary|wage|(?:^|[_-])(?:pay|phone|secret|token|password|passwd|\d+[kw])(?:$|[_-])",
    re.ASCII,
)


def _canonical(kind, text):
    if kind == "academic":
        gpa = re.fullmatch(r"(当前|目标)? *GPA *:? *([0-4](?:\.[0-9]{1,4})?)", text, re.I | re.ASCII)
        if gpa:
            label, value = gpa[1] or "当前", float(gpa[2])
            if value <= 4 and (label != "目标" or value >= 1):
                return f"{label} GPA {gpa[2]}", ("target_gpa" if label == "目标" else "current_gpa")
        credits = re.fullmatch(r"已修计绩学分 *:? *([0-9]{1,3}(?:\.[0-9]{1,2})?)", text)
        if credits and float(credits[1]) <= 300:
            return f"已修计绩学分 {credits[1]}", "completed_gpa_credits"
    elif kind == "preference":
        hours = re.fullmatch(r"每周可用 *:? *([1-9][0-9]?) *小时", text)
        if hours and int(hours[1]) <= 84:
            return f"每周可用 {hours[1]} 小时", "weekly_hours"
        campus = text.removeprefix("偏好").strip()
        if campus in _CAMPUSES:
            return "偏好" + campus, "campus"
    elif kind == "goal":
        goal = _GOALS.get(re.sub(r"^目标 *:? *", "", text))
        if goal:
            return goal, "goal"
    elif kind == "experience":
        skill = text.removeprefix("掌握").strip()
        if skill in SKILL_TAGS:
            return "掌握 " + skill, "skill:" + skill
        domain = text.removeprefix("参加").strip()
        if domain in PROJECT_DOMAINS:
            return "参加" + domain, "experience:" + domain
    return None


def validate_memory_facts(facts, guardrail: Guardrail) -> list[dict]:
    if not isinstance(facts, (list, tuple)) or len(facts) > 12:
        return []
    seen, slots, result = set(), set(), []
    for raw in facts:
        try:
            fact = MemoryFactInput.model_validate(raw)
        except ValidationError:
            continue
        if fact.id in seen:
            continue
        seen.add(fact.id)
        text = normalize("NFKC", fact.text)
        if (len(text) > 120 or _DEFAULT_IGNORABLE.search(text)
                or any(category(c) in {"Cc", "Cf", "Zl", "Zp"} for c in text)):
            continue
        id_sep = re.sub(r"[_-]+", "-", fact.id)
        if (clean_input(text, guardrail) != text or clean_input(fact.id, guardrail) != fact.id
                or clean_input(id_sep, guardrail) != id_sep
                or _ID_DIGITS.search(fact.id) or _ID_TOKENS.search(fact.id)):
            continue
        parsed = _canonical(fact.category, text.strip())
        if parsed and len(parsed[0]) <= 120 and parsed[1] not in slots:
            slots.add(parsed[1])
            result.append({"id": fact.id, "category": fact.category, "text": parsed[0]})
    return result
