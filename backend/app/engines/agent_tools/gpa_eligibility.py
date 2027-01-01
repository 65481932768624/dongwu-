"""Deterministic SUDA 4.0 parabolic GPA reverse-solver and four-track eligibility engine.

Pure L2_ENGINES module (zero external/network dependencies) kept strictly isomorphic
with frontend/src/lib/core/gpaEligibility.ts.
"""
from __future__ import annotations

from math import isfinite, sqrt
from typing import Any

ALL_TRACKS = ("postgrad", "scholarship", "transfer", "xuandiao")
FORMULA_NOTE = "苏大 4.0 分段抛物线公式：成绩 < 60 计 0；60–100 计 4 - 3 × (100 - 成绩)² / 1600。"
DISCLAIMER = "诊断结果基于公开规则确定性测算，不构成保研、获奖或转专业保证，具体以学校与学院当年正式通知为准。"


def suda_gpa_from_score(score: float) -> float:
    if not isfinite(score) or score < 60.0:
        return 0.0
    clamped = min(100.0, float(score))
    return round(4.0 - 3.0 * ((100.0 - clamped) ** 2) / 1600.0, 4)


def suda_score_from_gpa(gpa: float) -> float | None:
    if not isfinite(gpa) or gpa > 4.0:
        return None
    if gpa <= 1.0:
        return 60.0
    return round(100.0 - sqrt((4.0 - float(gpa)) * 1600.0 / 3.0), 2)


def _num(value: Any, low: float, high: float) -> float | None:
    if type(value) not in (int, float) or not isfinite(value):
        return None
    v = float(value)
    return v if low <= v <= high else None


def compute_gpa_projection(
    current_gpa: float | None,
    completed_credits: float | None,
    remaining_credits: float | None,
    target_gpa: float | None,
) -> dict[str, Any]:
    missing: list[str] = []
    if current_gpa is None:
        missing.append("当前累计 GPA")
    if completed_credits is None:
        missing.append("已修计绩学分")
    if remaining_credits is None or remaining_credits <= 0:
        missing.append("剩余计绩学分")
    if target_gpa is None:
        missing.append("目标累计 GPA")
    if missing:
        return {"has_projection": False, "missing_fields": missing}

    assert current_gpa is not None and completed_credits is not None
    assert remaining_credits is not None and target_gpa is not None
    total = completed_credits + remaining_credits
    required_gpa = (target_gpa * total - current_gpa * completed_credits) / remaining_credits
    max_possible = (current_gpa * completed_credits + 4.0 * remaining_credits) / total
    achievable = required_gpa <= 4.0 + 1e-9

    if current_gpa >= target_gpa or required_gpa <= 0:
        difficulty = "已达标"
        required_score: float | None = 60.0
    elif not achievable:
        difficulty = "需重修提分或下调目标"
        required_score = None
    elif required_gpa <= 3.3:
        difficulty = "稳妥可达"
        required_score = suda_score_from_gpa(max(1.0, required_gpa))
    elif required_gpa <= 3.7:
        difficulty = "发力冲刺"
        required_score = suda_score_from_gpa(required_gpa)
    else:
        difficulty = "高难度冲刺"
        required_score = suda_score_from_gpa(min(4.0, required_gpa))

    scenarios = []
    for avg_score in (85, 90, 95):
        future_gpa = suda_gpa_from_score(avg_score)
        projected = (current_gpa * completed_credits + future_gpa * remaining_credits) / total
        scenarios.append({
            "avg_score": avg_score,
            "future_gpa": round(future_gpa, 2),
            "projected_gpa": round(projected, 2),
            "reaches_target": projected + 1e-9 >= target_gpa,
        })

    return {
        "has_projection": True,
        "current_gpa": round(current_gpa, 2),
        "completed_gpa_credits": round(completed_credits, 2),
        "remaining_gpa_credits": round(remaining_credits, 2),
        "target_gpa": round(target_gpa, 2),
        "required_future_gpa": round(max(0.0, required_gpa), 2),
        "required_future_score": required_score,
        "max_possible_gpa": round(max_possible, 2),
        "achievable": achievable,
        "difficulty": difficulty,
        "scenarios": scenarios,
    }


def _track_result(track_id: str, title: str, met: list[str], unmet: list[str], unknown: list[str],
                  note: str, edge: bool = False) -> dict[str, Any]:
    if unmet:
        status = "暂不满足"
    elif edge:
        status = "冲刺边缘"
    elif unknown:
        status = "待核实前提"
    else:
        status = "高度匹配"
    return {
        "track_id": track_id, "title": title, "status": status,
        "met": met, "unmet": unmet, "unknown": unknown, "note": note,
    }


def evaluate_gpa_and_eligibility(args: dict[str, Any], grade: int, duration_years: int = 4) -> dict[str, Any]:
    current_gpa = _num(args.get("current_gpa"), 0.0, 4.0)
    completed_credits = _num(args.get("completed_gpa_credits"), 0.0, 300.0)
    remaining_credits = _num(args.get("remaining_gpa_credits"), 0.0, 300.0)
    target_gpa = _num(args.get("target_gpa"), 1.0, 4.0)
    rank_pct = _num(args.get("rank_pct"), 1.0, 100.0)
    comp_rank_pct = _num(args.get("comprehensive_rank_pct"), 1.0, 100.0)
    cet4 = _num(args.get("cet4_score"), 0, 710)
    cet6 = _num(args.get("cet6_score"), 0, 710)
    has_failed = args.get("has_failed_course") if isinstance(args.get("has_failed_course"), bool) else None
    volunteer_hours = _num(args.get("volunteer_hours"), 0.0, 2000.0)

    raw_tracks = args.get("focus_tracks")
    if isinstance(raw_tracks, list) and raw_tracks:
        selected = [t for t in raw_tracks if t in ALL_TRACKS]
        focus_tracks = list(dict.fromkeys(selected)) or list(ALL_TRACKS)
    else:
        focus_tracks = list(ALL_TRACKS)

    projection = compute_gpa_projection(current_gpa, completed_credits, remaining_credits, target_gpa)
    tracks: list[dict[str, Any]] = []

    if "postgrad" in focus_tracks:
        met, unmet, unknown = [], [], []
        edge = False
        if has_failed is False:
            met.append("无不及格课程记录")
        elif has_failed is True:
            unmet.append("存在不及格课程（需核对学院重修后是否允许推免）")
        else:
            unknown.append("是否全部课程合格且无学术不端/违纪")
        if rank_pct is not None:
            if rank_pct <= 15:
                met.append(f"学业排名约前 {rank_pct:g}%（处于推免核心竞争力区间）")
            elif rank_pct <= 35:
                edge = True
                met.append(f"学业排名约前 {rank_pct:g}%（处于保研边缘，建议冲刺并同步备考研）")
            else:
                unmet.append(f"学业排名约前 {rank_pct:g}%（距常规推免线差距较大，建议同步准备考研或就业）")
        else:
            unknown.append("专业学业成绩排名百分比")
        if cet6 is not None and cet6 >= 425:
            met.append(f"英语六级 {int(cet6)} 分（满足多数学院外语基准）")
        elif cet4 is not None and cet4 >= 425:
            unknown.append(f"已过四级 {int(cet4)} 分，请核对本学院是否要求六级达标")
        else:
            unknown.append("外语水平（四六级或其他认可成绩）是否满足学院当年推免细则")
        if grade < duration_years:
            met.append(f"当前大{grade}，可在毕业前持续提升绩点与科研竞赛成果")
        else:
            unknown.append("确认已修满毕业要求总学分的 75% 及核心必修课")
        tracks.append(_track_result(
            "postgrad", "普通推免保研诊断", met, unmet, unknown,
            "苏大教〔2025〕50号实行500分制，首修 GPA×100 占 400 分/80%，发展素质占 100 分/20%，严禁破格。评奖、推免和转专业看首修成绩，重修不替代首次修读成绩。普通本科生学位外语看公共外语课平均绩点 ≥ 2.3，四六级不是学位硬门槛。推免名额与外语要求以学院当年细则为准。", edge=edge,
        ))

    if "scholarship" in focus_tracks:
        met, unmet, unknown = [], [], []
        edge = False
        if grade >= 2:
            met.append(f"当前大{grade}（符合大二及以上参评年级要求）")
        else:
            unmet.append("大一新生常规次年参评国家及校设综合奖学金")
        if has_failed is False:
            met.append("上一学年无不及格课程")
        elif has_failed is True:
            unmet.append("存在不及格课程（影响国奖/校奖参评资格）")
        else:
            unknown.append("上一学年无不及格课程且已修满规定学分")
        if rank_pct is not None and comp_rank_pct is not None:
            worst = max(rank_pct, comp_rank_pct)
            if worst <= 10:
                met.append(f"学业前 {rank_pct:g}%、综测前 {comp_rank_pct:g}%（达国奖双前 10% 常规线）")
            elif worst <= 30:
                edge = True
                met.append(f"双排名均在前 30%（可冲校设学习/综合奖，或凭突出成果申请国奖破格）")
            else:
                unmet.append(f"学业/综测排名超出前 30%（建议优先冲刺专项或双创类奖项）")
        elif rank_pct is not None:
            if rank_pct <= 10:
                met.append(f"学业排名约前 {rank_pct:g}%")
            elif rank_pct <= 30:
                edge = True
                met.append(f"学业排名约前 {rank_pct:g}%（双排名在前 30% 具冲奖机会）")
            else:
                unmet.append(f"学业排名约前 {rank_pct:g}%（超出常规前 30% 区间）")
            unknown.append("综合测评排名百分比")
        else:
            unknown.append("学业成绩排名与综合测评排名百分比")
        if volunteer_hours is not None:
            if volunteer_hours >= 36:
                met.append(f"累计认证志愿 {volunteer_hours:g} 小时（满足 36 小时基准）")
            else:
                unmet.append(f"累计志愿 {volunteer_hours:g} 小时（常规校奖/国奖建议补足至 36 小时）")
        else:
            unknown.append("累计认证志愿时长（常规基准 36 小时）与体测/德育等级")
        tracks.append(_track_result(
            "scholarship", "国家奖学金与校奖资格", met, unmet, unknown,
            "评奖、推免和转专业看首修成绩，重修不替代首次修读成绩。普通本科生学位外语看公共外语课平均绩点 ≥ 2.3，四六级不是学位硬门槛。国家奖学金与国家励志奖学金同学年互斥不可兼得，具体评审口径以校学工部当年通知为准。", edge=edge,
        ))

    if "transfer" in focus_tracks:
        met, unmet, unknown = [], [], []
        edge = False
        if grade <= 2:
            met.append(f"当前大{grade}（处于校内转专业主流申请窗口期）")
        else:
            unmet.append(f"当前大{grade}（通常已过常规大一/大二转专业窗口，请核对特殊政策）")
        if has_failed is False:
            met.append("无挂科记录，利于满足转入学院学业门槛")
        elif has_failed is True:
            edge = True
            unknown.append("存在挂科记录，请核对目标学院是否允许存在不及格课程")
        else:
            unknown.append("是否无违纪处分及无不及格课程")
        if current_gpa is not None:
            if current_gpa >= 3.3:
                met.append(f"当前 GPA {current_gpa:.2f}（热门工科/经管类转专业更具竞争力）")
            else:
                edge = True
                unknown.append(f"当前 GPA {current_gpa:.2f}，热门专业建议核对往年笔试面试与绩点竞争线")
        else:
            unknown.append("目标学院的绩点排名与加试要求（建议同步生成学分核对单测算补修课）")
        tracks.append(_track_result(
            "transfer", "校内转专业快测", met, unmet, unknown,
            "评奖、推免和转专业看首修成绩，重修不替代首次修读成绩。普通本科生学位外语看公共外语课平均绩点 ≥ 2.3，四六级不是学位硬门槛。转专业考核方式、名额与是否需降级补修由转入学院当年方案确定。", edge=edge,
        ))

    if "xuandiao" in focus_tracks:
        met, unmet, unknown = [], [], []
        if has_failed is False:
            met.append("学业无挂科，符合基础学业要求")
        elif has_failed is True:
            unmet.append("存在不及格记录（需核对选调生/公考报考对学业与按期毕业要求）")
        else:
            unknown.append("学业无挂科且能按期取得毕业证与学位证")
        unknown.append("中共党员（含预备党员）、学生干部任职满 1 年或校级以上表彰条件（选调生核心门槛）")
        tracks.append(_track_result(
            "xuandiao", "江苏名校优生选调 / 党团路线", met, unmet, unknown,
            "苏州大学入围江苏省名校优生选调高校名单，具体专业目录与资格条件以当年组织部门公告为准。",
        ))

    inputs = {
        "current_gpa": current_gpa, "completed_gpa_credits": completed_credits,
        "remaining_gpa_credits": remaining_credits, "target_gpa": target_gpa,
        "rank_pct": rank_pct, "comprehensive_rank_pct": comp_rank_pct,
        "cet4_score": int(cet4) if cet4 is not None else None,
        "cet6_score": int(cet6) if cet6 is not None else None,
        "has_failed_course": has_failed, "volunteer_hours": volunteer_hours,
        "grade": grade,
    }
    return {
        "inputs": inputs,
        "gpa_projection": projection,
        "tracks": tracks,
        "formula_note": FORMULA_NOTE,
        "disclaimer": DISCLAIMER,
    }
