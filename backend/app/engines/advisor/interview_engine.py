"""Six-step guided interview state machine and personalized diagnosis synthesis."""
from itertools import zip_longest
import re

from ...core.guardrail import Guardrail
from ...data.repository import DataSnapshot
from ...schemas import AdvisorIntake, AdvisorInterviewRequest, AdvisorInterviewResponse
from ..advisor_report import diagnosis_detail, enrich
from ..catalog_query import direction_matches, match_direction_resources, recommend_labs
from ..intent_nlu import (
    SUPPLEMENT_RULES,
    discipline_skill_bucket,
    stated_grade,
    stated_major,
    supplement_features,
    understand_query,
)
from ..text_matching import GRADE_LABELS, exclusion_penalty, key, major_match, term_in
from .chat_engine import (
    FRESH_GRAD_CUE,
    FRESH_GRAD_PROMPT,
    catalog_reply,
    competition_citations,
    competition_schedule,
    fresh_grad_citations,
    fresh_grad_query,
    outlet_guidance,
    rank_outlets,
    sanitize_advisor_output,
    viable_directions,
)
from .interview_options import (
    ACADEMIC_PACES,
    BUCKET_EXCLUSION_PRIORITY,
    BUCKET_GOAL_PRIORITY,
    BUCKET_WORK_STYLE_PRIORITY,
    INTERVIEW_GOALS,
    INTERVIEW_INTERESTS,
    INTERVIEW_LEVELS,
    INTERVIEW_POLICY_TERMS,
    INTERVIEW_QUESTIONS,
    INTERVIEW_STAGE_ADVICE,
    SPECIAL_CONCERNS,
    WEEKLY_HOURS,
    advisor_aliases,
    diverse_labs,
    major_dynamic_skills,
    major_ranked_directions,
    major_tailored_scenarios,
    options,
    prioritize_by_keys,
    skill_gap,
)
from .policy_index import UNDECIDED_PATTERN, grounded_takeaways, interview_policy_cards


def policy_appendix(cards, *, include_summaries=False):
    lines = []
    for card in cards:
        text = card.get("official_policy_text") or (card.get("summary") if include_summaries else "")
        if text:
            lines.append(f"\n{card['title']}：{text}")
    return "".join(dict.fromkeys(lines))


def merge_notes(intake, answer, legacy=False):
    """Separate an old caller's free-standing prefix before replacing a submitted step."""
    notes = dict(intake.step_notes)
    previous = "。".join(dict.fromkeys(notes[k] for k in sorted(notes) if notes[k]))
    prefix = intake.extra_notes
    if previous and prefix.endswith(previous):
        prefix = prefix[:-len(previous)].removesuffix("。")
    elif previous.startswith(prefix):
        prefix = ""
    if answer:
        notes[str(intake.step)] = answer
    joined = "。".join(dict.fromkeys(part for part in [prefix[:2400], *(notes[k] for k in sorted(notes))] if part))
    return notes, joined[:2400] if legacy else joined


def update_profile(intake, answer, data, legacy):
    values = intake.model_dump()
    taxonomy = data.intent_taxonomy
    names = {goal: terms[0] for goal, terms in INTERVIEW_GOALS.items()}
    names.update({row["constraint_id"]: row["label"] for row in [
        *taxonomy.get("negative_constraints", []), *SUPPLEMENT_RULES["additional_constraints"],
    ]})
    names.update({row["pref_id"]: row["label"] for row in taxonomy.get("work_style_preferences", [])})

    def parse(text, step):
        return supplement_features(text, data, INTERVIEW_GOALS, SPECIAL_CONCERNS, step=step, legacy=legacy) if text else {}

    values["primary_goals"] = [goal for goal in intake.primary_goals if goal in INTERVIEW_GOALS]
    previous = intake.step_notes.get(str(intake.step), "")
    current = parse(answer, intake.step) if answer != previous else {}
    if previous and answer and previous != answer:
        others = [parse(text, int(k)) for k, text in intake.step_notes.items() if k != str(intake.step)]
        for field, old in parse(previous, intake.step).items():
            if isinstance(old, list):
                values[field] = [v for v in values[field] if v not in old or any(v in row.get(field, []) for row in others)]
            elif values[field] == old and old:
                values[field] = next((row[field] for row in reversed(others) if row.get(field)), "")
    updates = []
    for field, label in SUPPLEMENT_RULES["labels"].items():
        if isinstance(values[field], list):
            before = list(dict.fromkeys(v[:100] for v in values[field]))[:24]
            merged = list(dict.fromkeys([*before, *current.get(field, [])]))[:24]
            if field == "primary_goals":
                if any(goal != "undecided" for goal in merged):
                    merged = [goal for goal in merged if goal != "undecided"]
                if "no_postgrad_exam" in current.get("excluded_preferences", []):
                    merged = [g for g in merged if g != "postgrad_exam"]
                if "no_study_abroad" in current.get("excluded_preferences", []):
                    merged = [g for g in merged if g != "study_abroad"]
            updates.extend(f"{label}：{names.get(v, v)}" for v in merged if v not in before)
            values[field] = merged
        elif current.get(field) and current[field] != values[field]:
            values[field] = current[field]
            updates.append(f"{label}：{values[field]}")
    return AdvisorIntake.model_validate(values), updates


def conduct_interview(request: AdvisorInterviewRequest, data: DataSnapshot, guardrail: Guardrail) -> AdvisorInterviewResponse:
    majors = data.majors_catalog.majors
    major_names = {row.major_name for row in majors}
    aliases = advisor_aliases(data)
    clean, passed = guardrail.filter_fields(request.model_dump(), major_names=major_names, advisor_aliases=aliases)
    fields = clean["intake"]
    for field in ("major_id", "major_name", "college", "skill_level", "weekly_hours", "academic_pace"):
        if isinstance(fields[field], str):
            fields[field] = fields[field][:150]
    fields["extra_notes"] = fields["extra_notes"][:9606]
    fields["step_notes"] = {k: v[:1200] for k, v in fields["step_notes"].items() if v}
    intake = AdvisorIntake.model_validate(fields)
    answer = clean["user_input"][:1200].strip()
    step = intake.step
    new_fields = {
        "known_skills", "prior_achievements", "work_styles", "excluded_preferences",
        "academic_pace", "weekly_hours", "special_concerns",
    }
    legacy = request.protocol_version == 4 or (
        "protocol_version" not in request.model_fields_set and step == 4
        and not (request.intake.model_fields_set & new_fields)
    )
    grade = intake.grade
    chosen = next((row for row in majors if intake.major_id and key(row.major_id) == key(intake.major_id)), None)
    if not chosen and intake.major_name:
        chosen = stated_major(intake.major_name, data, enrollment=True, college=intake.college)
    updates = []
    if answer and answer != intake.step_notes.get(str(step)):
        entered = stated_grade(answer) if step == 1 or not grade else None
        if entered and grade != entered:
            grade = entered
            updates.append("识别年级：" + GRADE_LABELS[grade - 1])
        stated = stated_major(answer, data, enrollment=True) if step == 1 or not chosen else None
        if stated and chosen != stated:
            chosen = stated
            updates.append("识别专业：" + chosen.major_name)
    eligible_grades = 5 if chosen and chosen.duration_years >= 5 else 4
    if grade and grade > eligible_grades and chosen:
        grade = None
        updates = [u for u in updates if not u.startswith("识别年级")]
    intake, changed = update_profile(intake, answer, data, legacy)
    updates.extend(changed)
    goals, interests, known, level = intake.primary_goals, intake.interest_areas, intake.known_skills, intake.skill_level
    completed = bool(grade and chosen and (request.generate_now or step == 6 or step == 4 and legacy))
    if not grade or not chosen:
        step = 1
    elif not completed and (
        step == 1 or step == 2 and goals or step == 3 and
        (known or intake.prior_achievements or interests or level or answer) or step in (4, 5)
    ):
        step += 1
    accepted = completed or step > intake.step
    step_notes, notes = merge_notes(intake, answer if accepted else "", legacy)
    if answer and accepted and (not updates or not completed) and answer != intake.step_notes.get(str(intake.step)):
        updates.append("补充要点：" + answer[:64])
    constraints = data.intent_taxonomy.get("negative_constraints", [])
    work_styles = data.intent_taxonomy.get("work_style_preferences", [])
    safe, accepted_output = guardrail.filter_fields({
        "intake": {
            **intake.model_dump(), "step": step, "grade": grade,
            "major_id": chosen.major_id if chosen else None,
            "major_name": chosen.major_name if chosen else None,
            "college": chosen.college if chosen else None,
            "step_notes": step_notes, "extra_notes": notes,
        },
        "updates": updates,
    }, major_names=major_names, advisor_aliases=aliases)
    passed &= accepted_output
    updates = safe["updates"]
    intake = AdvisorIntake.model_validate(safe["intake"])
    known, interests, notes = intake.known_skills, intake.interest_areas, intake.extra_notes
    directions_by_major = major_ranked_directions(data, chosen)
    if not completed:
        question = INTERVIEW_QUESTIONS[step - 1]
        if step == 2 and chosen:
            question = f"从{chosen.major_name}出发，" + question
        if step == 3 and goals:
            question = f"围绕{'、'.join(INTERVIEW_GOALS[goal][0] for goal in goals)}，" + question
        skill_pool = data.intent_taxonomy.get("known_skills_by_discipline", {})
        bucket = discipline_skill_bucket(chosen) if chosen else ""
        ordered_goals = prioritize_by_keys(
            [{"value": goal, "label": terms[0]} for goal, terms in INTERVIEW_GOALS.items()],
            BUCKET_GOAL_PRIORITY.get(bucket, ()), lambda row: row["value"],
        )
        ordered_exclusions = prioritize_by_keys(
            [{"value": row["constraint_id"], "label": row["label"]} for row in constraints],
            BUCKET_EXCLUSION_PRIORITY.get(bucket, ()), lambda row: row["value"],
        )
        ordered_styles = prioritize_by_keys(
            [{"value": row["pref_id"], "label": row["label"]} for row in work_styles],
            BUCKET_WORK_STYLE_PRIORITY.get(bucket, ()), lambda row: row["value"],
        )
        major_skills = major_dynamic_skills(data, chosen, directions_by_major)
        base_scenarios = [
            {"value": row["prompt"], "label": row["label"], "scenario_id": row["scenario_id"]}
            for row in data.intent_taxonomy.get("interview_scenarios", [])
        ]
        choices = {
            1: {
                "grade": [{"value": str(i), "label": label} for i, label in enumerate(GRADE_LABELS[:eligible_grades], 1)],
                "major_id": [{"value": row.major_id, "label": row.major_name, "college": row.college} for row in majors],
            },
            2: {"primary_goals": ordered_goals, "excluded_preferences": ordered_exclusions},
            3: {
                "known_skills": options(major_skills),
                "prior_achievements": options(skill_pool.get("common_foundations_and_achievements", [])),
                "interest_areas": options(INTERVIEW_INTERESTS), "skill_level": options(INTERVIEW_LEVELS),
            },
            4: {
                "work_styles": ordered_styles,
                "interest_areas": [{"value": row.direction_id, "label": row.name} for row in directions_by_major],
                "extra_notes": options(SPECIAL_CONCERNS),
            },
            5: {
                "academic_pace": options(ACADEMIC_PACES), "weekly_hours": options(WEEKLY_HOURS),
                "special_concerns": options(SPECIAL_CONCERNS),
            },
            6: {"interview_scenarios": [*major_tailored_scenarios(chosen, directions_by_major), *base_scenarios]},
        }
        if updates and accepted:
            question = "已记下" + "、".join("「" + item.split("：", 1)[-1] + "」" for item in updates[:3]) + "。" + question
        question, output_passed = guardrail.filter_text(question, advisor_aliases=aliases)
        return AdvisorInterviewResponse(
            intake=intake, question=question, reply=question, extracted_updates=updates,
            guardrail_passed=passed and output_passed, quick_options=choices[step],
        )

    focus = key(" ".join([
        *interests, *intake.special_concerns, notes, *known,
        *(INTERVIEW_GOALS[goal][0] for goal in goals),
    ]))
    signals = understand_query(focus, data, major_id=chosen.major_id, excluded_preferences=intake.excluded_preferences)
    excluded = signals["downweight_keywords"]
    selected_styles = [row for row in work_styles if row["pref_id"] in intake.work_styles or row["label"] in intake.work_styles]
    directions_by_major = viable_directions(directions_by_major, signals)
    style_directions = [value for row in selected_styles for value in row["direction_ids"]]
    preferred_categories = [value for row in selected_styles for value in row["outlet_categories"]]
    directions = direction_matches(
        signals["positive_text"], directions_by_major, semantic_ids=[*signals["direction_ids"], *style_directions],
        alternative_ids=signals["recommended_direction_ids"], excluded_ids=signals["downweight_direction_ids"],
        excluded_keywords=excluded,
    ) or [row for row in directions_by_major if row.direction_id not in signals["downweight_direction_ids"]][:3]
    outlets = rank_outlets(
        data, chosen.major_id, signals["positive_text"], directions, include_fallback=True,
        excluded_keywords=excluded, preferred_categories=preferred_categories,
        career_filters=signals["career_filters"], interview_prep=signals["interview_prep"],
        excluded_career_filters=signals["excluded_career_filters"], avoid=signals["excluded_tags"],
    )
    details = [match_direction_resources(row, data) for row in directions]

    undecided = "undecided" in goals or not goals and bool(re.search(UNDECIDED_PATTERN, focus))
    known = [value for value in known if value not in intake.prior_achievements]
    infer = undecided or not (known or interests or selected_styles)
    preferred_lab_ids = list(dict.fromkeys(
        row.lab_id for group in zip_longest(*(d.matched_labs for d in details))
        for row in group if row is not None
    ))
    lab_interests = [
        *interests,
        *(row.name for row in directions),
        *(kw for row in directions for kw in row.related_lab_keywords[:4]),
        *(value for row in directions for value in row.recommended_skills[:4]),
    ]
    selected_labs = diverse_labs(recommend_labs(
        data, major_id=chosen.major_id, mode="undecided_major_infer" if infer else "skill_match",
        known_skills=known, interests=lab_interests,
        excluded_keywords=excluded, preferred_lab_ids=() if infer else preferred_lab_ids,
    ), limit=4, max_per_college=1 if infer else 2)
    competitions = {row.comp_id for d in details for row in d.matched_competitions}
    appropriate = sorted(data.competitions, key=lambda row: (
        exclusion_penalty(excluded, row.name, *row.required_skills),
        row.comp_id not in competitions,
        not major_match(row.suitable_majors or row.related_majors, chosen.major_id, chosen.major_name),
        GRADE_LABELS[grade - 1] not in row.suitable_grades,
        row.tier != ("T3" if grade == 1 else "T1"),
    ))
    competition_intent = signals["competition_ids"] or signals["competition_tracks"]
    if competition_intent:
        by_id = {row.comp_id: row for row in data.competitions}
        selected_competitions = [by_id[comp_id] for comp_id in signals["competition_ids"]]
    else:
        selected_competitions = appropriate[:4]

    topics = {"credits", *goals}
    topics.update(topic for topic, terms in INTERVIEW_POLICY_TERMS.items() if any(term_in(key(term), focus) for term in terms))
    tab_topics = {
        "financial_aid": "financial_aid", "military_service": "military_service",
        "scholarships": "scholarship", "party_youth_league": "party",
        "study_abroad": "study_abroad", "postgrad_recommendation": "postgrad_recommend",
        "entrepreneurship": "entrepreneurship",
    }
    topics.update(tab_topics[tab] for tab in signals["policy_tabs"] if tab in tab_topics)
    topics.update(
        goal for goal in ("civil_service", "postgrad_exam")
        if any(term_in(key(term), signals["positive_text"]) for term in INTERVIEW_GOALS[goal])
    )
    if "civil_service" in topics:
        topics.add("xuandiao")
    cards = [{k: v for k, v in row.items() if k != "topic"} for row in interview_policy_cards(data.policies) if row["topic"] in topics]
    representatives = {}
    for row in [*directions, *directions_by_major]:
        if row.direction_id not in signals["downweight_direction_ids"]:
            representatives.setdefault(row.domain_group, row)
    goal_names = "、".join(INTERVIEW_GOALS[goal][0] for goal in goals) or "探索毕业方向"
    summary = f"你现在是{GRADE_LABELS[grade - 1]}{chosen.major_name}，当前主线是{goal_names}。{INTERVIEW_STAGE_ADVICE[grade - 1]}"
    if directions:
        lead = directions[0]
        foundation = "、".join(lead.what_to_learn.campus_foundations[:2])
        summary += f"先沿「{lead.name}」做一次小实践。"
        if foundation:
            summary += f"课内可优先补齐{foundation}。"
        if level:
            summary += (
                "从一个可复现的练习起步，记录遇到的问题。" if level == "零基础"
                else "选已有作品做一轮改进，把过程和结果整理成可分享的材料。"
            )
    if undecided:
        summary += "可以从全景方向盘选两项尝试，再根据体验收窄方向。"
    catalog = catalog_reply(data, chosen.major_id, signals, report=True, goals=goals)
    cards = [*(card.copy() for card in catalog.policy_cards), *cards]
    extra = enrich(
        data, catalog, grade=grade, major=chosen.major_name, note=notes, context=focus,
        hours=intake.weekly_hours, pace=intake.academic_pace, level=level, known=known,
        signals=signals, directions=directions, outlets=outlets, competitions=selected_competitions,
        policies=cards, stage=INTERVIEW_STAGE_ADVICE[grade - 1], report=True,
    )
    summary += "\n" + diagnosis_detail(extra, known, intake.academic_pace)
    if competition_intent and selected_competitions:
        summary += "\n" + competition_schedule(selected_competitions)
    fresh_grad = bool(FRESH_GRAD_CUE.search(signals["positive_text"]))
    portal_sources = []
    if outlets and fresh_grad:
        summary += "\n" + outlet_guidance(outlets[0], {}, False, fresh_grad=True)
        portal_sources = fresh_grad_citations(outlets[0])
    if fresh_grad and (not outlets or not any(fresh_grad_query(signals["positive_text"])) and key(outlets[0].title) not in signals["positive_text"]):
        summary += "\n" + FRESH_GRAD_PROMPT
    questions = [
        f"我的{chosen.major_name}培养方案中，哪些课可以作为下一步的基础？",
        "怎样把推荐的竞赛或课题组安排到这个学期？",
    ]
    if outlets:
        questions.insert(0, f"我想了解「{outlets[0].title}」，应该先补哪项技能？")
    summary += policy_appendix(cards)
    records = {k: extra.pop(k) for k in ("matched_companies", "matched_graduate_programs", "matched_playbook")}
    safe, output_passed = sanitize_advisor_output(guardrail, {
        **extra, "extracted_updates": updates, "reply": summary, "follow_up_questions": questions, "policy_cards": cards,
        "cited_sources": [source.model_dump() for source in [*competition_citations(selected_competitions), *portal_sources, *catalog.cited_sources]],
        "top_three_actions": grounded_takeaways(
            directions=directions, labs=selected_labs,
            competitions=selected_competitions if competition_intent else (), policies=cards, outlets=outlets,
        ),
        "understood_signals": signals["understood_signals"], "excluded_notes": signals["gentle_notes"],
        "skill_gap_summary": skill_gap(known, intake.prior_achievements, selected_labs, grade),
    }, major_names=major_names)
    return AdvisorInterviewResponse(
        intake=intake, completed=True, diagnosis_summary=safe["reply"], **records, **safe,
        intent_mode="undecided_explore_all" if undecided else "targeted_recommendation", show_all_directions_picker=undecided,
        recommended_directions=list(representatives.values()) if undecided else directions,
        recommended_outlets=outlets, recommended_labs=selected_labs[:4], recommended_competitions=selected_competitions,
        guardrail_passed=passed and output_passed,
    )
