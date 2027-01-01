"""Compose three next actions from this turn, without additional model calls."""
import re

_SKILL = {
    "baoyan_checkup": "按首修成绩和发展素质分别列出我还能改善的项目。",
    "lab_outreach": "帮我把已有项目改写成两句适合联系导师的介绍。",
    "transfer_eval": "对比转入后和留在本专业的毕业时间与补修压力。",
    "credit_audit": "哪些必修课再推迟一学期会影响毕业？",
    "competition_gantt": "从报名截止日倒推组队和第一次模拟赛的时间。",
    "research_onboarding": "帮我选一个能在两周内完成的最小复现实验。",
    "public_sector": "列出选调报名时要向学院核实的资格材料。",
    "decision_compare": "如果优先降低时间成本，推荐顺序会怎样变化？",
}
_ACTIONS = {
    "weekly_plan": "把这份周计划压缩到考试周也能坚持的最低用时。",
    "outreach_email": "检查草稿里哪些经历还需要作品或数据支撑。",
    "academic_checklist": "按解锁后续课程的数量给补修任务排序。",
    "gpa_diagnostic": "对比剩余课程平均 85 分和 90 分时的最终绩点。",
    "decision_matrix": "把排名第一的方案拆成下周能执行的三个小任务。",
    "search_suda_labs": "按研究方向和入门技能筛出两个适合联系的课题组。",
    "query_major_plan": "帮我查下一学期核心课的先修要求。",
    "lookup_suda_policies": "把已查到的政策整理成申请条件、材料和时间节点。",
    "search_competitions_and_grad": "根据查到的报名条件列一份准备清单。",
    "search_career_and_companies": "对照岗位要求找出我最需要补的一项技能。",
}
_TOPICS = [
    (re.compile("推免|保研|绩点|GPA", re.I), "帮我列出测算目标绩点所需的首修成绩和学分数据。"),
    (re.compile("选课|转专业|学分", re.I), "哪些先修要求需要在选课前向学院确认？"),
    (re.compile("研究|论文|复现|实验", re.I), "帮我把第一篇论文拆成阅读、复现和验证三个步骤。"),
    (re.compile("求职|面试|实习", re.I), "给我一道能检验岗位核心技能的练习题。"),
    (re.compile("考试|考研|复习", re.I), "用三道小题帮我定位复习薄弱点。"),
    (re.compile("入门|学习|怎么学|如何学", re.I), "按先修知识、入门练习和验收标准列一个学习顺序。"),
]
_DEFAULTS = ["帮我选一个今天就能开始的小任务。", "结合我本学期的课程，哪些准备可以延后？", "怎样在一周后判断这个方向是否适合我？"]


def build_dynamic_followups(tool_names=(), artifacts=(), evidence=(), active_skill_id=None, message=""):
    actions = [_SKILL.get(active_skill_id)]
    actions.extend(_ACTIONS.get(a.kind) for a in artifacts)
    if evidence:
        actions.append(f"围绕「{evidence[0]['title'][:40]}」，我还需要核实哪些条件？")
    actions.extend(_ACTIONS.get(name) for name in tool_names)
    actions.extend(prompt for pattern, prompt in _TOPICS if pattern.search(message))
    return list(dict.fromkeys(filter(None, actions + _DEFAULTS)))[:3]
