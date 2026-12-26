"""Evidence summaries shared by interviews and contextual chat."""

import re

from .intent_nlu import SUPPLEMENT_RULES
from .recommender import GRADE_LABELS, key, term_in


def situation_responses(data, note, context, major, direction, outlet):
    ranked = []
    for play in data.intent_taxonomy.get("supplement_situation_playbooks", []):
        pattern = SUPPLEMENT_RULES["situations"].get(play["playbook_id"])
        for priority, text in enumerate((note, context)):
            text_key = key(text)
            terms = [word for word in play["trigger_phrases"] if term_in(key(word), text_key)]
            match = re.search(pattern, text_key) if pattern else None
            if not terms and not match:
                continue
            keyword = key(max(terms, key=len)) if terms else match[0]
            cue = next((part.strip() for part in re.split(r"[,，。；;!！?？\n]", text)
                        if keyword in key(part)), keyword)
            ranked.append((priority, -len(terms), -len(keyword), {
                **{k: v for k, v in play.items() if k != "trigger_phrases"}, "user_cue": cue[:100],
            }))
            break
    if ranked:
        return [row for *_, row in sorted(ranked, key=lambda row: row[:3])[:3]]
    if not note:
        return []
    cue = re.sub(r"\[(?:已脱敏[^]]*|相关内容已隐藏)\]", "", note).strip(" ，,。；;\n")[-100:]
    if not cue:
        cue = "个人情况已脱敏"
    subject = direction.name if direction else major or "本专业"
    task = direction.what_to_do[0] if direction and direction.what_to_do else "整理一份课程作业，写下方法、结果和遇到的问题。"
    checkpoint = f"对照「{outlet.title}」的必备技能" if outlet else "对照培养方案的核心课程"
    return [{
        "playbook_id": "custom_note_synthesis", "topic": "你的补充与下一步", "user_cue": cue,
        "diagnosis_angle": f"你提到「{cue}」。先从「{subject}」中选一个能验证这个想法的小任务。",
        "concrete_advice": f"{task} 完成后{checkpoint}，记下一个优势和一个需要补齐的环节。",
        "immediate_step": f"本周用 30 分钟把「{cue}」写成一个可核对的问题，再用 30 分钟收集一份课堂或项目证据。",
        "recommended_module": "directions" if direction else "courses",
    }]


def enrich(data, catalog, *, grade, major, note, context, hours, pace, level, known, signals, directions,
           outlets, competitions, policies, stage, report=False, plan=False):
    direction = next(iter(directions), None)
    outlet = next(iter(outlets), None)
    responses = situation_responses(data, note, context, major, direction, outlet)
    programs, companies = catalog.matched_graduate_programs, catalog.matched_companies
    subject = direction.name if direction else outlet.title if outlet else major or "本专业"
    if competitions and signals["competition_ids"]:
        subject = competitions[0].name
    elif programs and not direction:
        subject = programs[0].program_name
    elif companies and not direction and not outlet:
        subject = companies[0].short_name + "的实习要求"
    budget = "每周 " + (hours or "先试 3 小时")
    blocks = {"3 小时以内": "两次 30 分钟", "3–6 小时": "两次 60 分钟",
              "7–12 小时": "三次 90 分钟", "12 小时以上": "四次 90 分钟"}.get(hours, "两次 45 分钟")
    if pace == "先稳住课程与绩点":
        blocks = "一次 30 分钟"
    start = "跟做一个入门示例" if level == "零基础" or not known else f"用{known[0]}做一次小练习"
    deliverable = "一份可复现的练习记录" if grade <= 2 else "一份可用于申请的作品和复盘"
    if pace == "想加速探索" and hours not in ("", "3 小时以内"):
        deliverable += "，并请同伴做一次评审"
    watch = policies[0]["title"] if policies else "必修学分和考试周"
    if any(p["policy_tab"] == "military_service" for p in policies):
        watch = "征兵报名与学籍保留手续"
    elif responses and responses[0]["playbook_id"] == "failed_course_gpa_recovery":
        watch = "补考、重修与先修依赖"
    roadmap = []
    if report or plan or hours:
        roadmap = [
            {"horizon": "本周起步", "time_budget": budget, "title": f"试做「{subject}」",
             "detail": f"安排{blocks}，{start}。写下一个卡点，预留其余时间给课业。"},
            {"horizon": "本月交付", "time_budget": budget, "title": "留下可验证的成果",
             "detail": f"围绕「{subject}」完成{deliverable}。每周末记录进度和下一步。"},
            {"horizon": "本学期主攻", "time_budget": budget, "title": f"{GRADE_LABELS[grade-1]} · {pace or '按部就班'}",
             "detail": stage + (f"对照「{outlet.title}」检查作品里的技能证据。" if outlet else "")},
            {"horizon": "关键红线盯防", "time_budget": "从预算中留出 15 分钟复核", "title": watch,
             "detail": "按当年校院通知核对资格、材料和截止日。遇到考试周先保核心课，暂停新增任务。"},
        ]
    trace = [
        "画像解析：" + " · ".join(filter(None, (GRADE_LABELS[grade-1], major, pace, budget if hours else "", level))),
        f"自由补充识别：{len(responses)} 条回应，{len(signals['excluded_tags'])} 项规避偏好。",
        f"检索范围：{len(data.directions.directions)} 方向 / {len(data.outlets)} 岗位 / {len(data.labs)} 课题组 / "
        f"{len(data.competitions)} 竞赛 / {len(data.yrd_companies)} 企业 / {len(data.policies.graduate_programs.get('programs', []))} 研招。",
    ]
    if direction:
        trace.append(f"方向匹配：结合专业、兴趣词和排除偏好，首选「{direction.name}」。")
    if companies:
        trace.append(f"企业匹配：按专业相关度排序，首个结果位于{companies[0].city}。")
    if programs:
        trace.append("研招匹配：按本科专业相关度排序" + ("，限定全国统考 408。" if "408" in signals["positive_text"] else "。"))
    return {
        **catalog.model_dump(include={"module_links", "matched_playbook", "matched_companies", "matched_graduate_programs"}),
        "supplement_responses": responses, "action_roadmap": roadmap, "reasoning_trace": trace,
    }


def diagnosis_detail(extra, known, pace):
    lines = []
    if known:
        lines.append("你已经掌握" + "、".join(known[:3]) + "，先用现有技能做出第一版，再根据能力差距补课。")
    if extra["supplement_responses"]:
        item = extra["supplement_responses"][0]
        lines.append(f"针对你补充的「{item['user_cue']}」：{item['immediate_step']}")
    start = extra["action_roadmap"][0]
    lines.append(f"按「{pace or '按部就班'}」的节奏，{start['time_budget']}。{start['detail']}")
    if extra["matched_companies"]:
        company = extra["matched_companies"][0]
        lines.append(f"实习可从{company['city']}的{company['short_name']}开始，先在官方招聘入口核对岗位、地点和开放时间。")
    if extra["matched_graduate_programs"]:
        program = extra["matched_graduate_programs"][0]
        exam = "考 408" if program["uses_national_408"] else "不考 408"
        lines.append(f"升学可对照{program['college']}的「{program['program_name']}」，目录标注{exam}，数学要求为{program['math_level']}。以当年招生简章为准。")
    return "\n".join(lines)

