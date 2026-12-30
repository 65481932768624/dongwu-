"""Counselor anonymized governance insights: prerequisite bottlenecks, campus research gaps, governance spec."""
from __future__ import annotations

from collections import defaultdict
from functools import lru_cache
from typing import Any

from ..core.catalog_schemas import MajorPlan
from ..data.provenance import normalized_college
from ..data.repository import DataSnapshot
from .agent_tools.registry import lab_search_text
from .rag.hybrid_index import skill_matches

BOTTLENECK_LIMIT = 12
CAMPUSES = ("未来校区", "天赐庄校区", "独墅湖校区", "阳澄湖校区")

FRONTIER_RESEARCH_TRACKS: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
    ("3DGS", ("3dgs", "3d高斯泼溅", "高斯泼溅", "gaussian splatting"), ("三维重建", "实时渲染", "计算机视觉", "图形学")),
    ("NeRF", ("nerf", "神经辐射场"), ("3dgs", "3d高斯泼溅", "三维重建", "实时渲染", "计算机视觉")),
    ("VLA", ("vla", "视觉语言动作"), ("具身智能", "机器人", "多模态")),
    ("具身智能", ("具身智能", "embodied"), ("机器人", "多模态", "机器视觉", "自动化")),
    ("单细胞", ("单细胞", "单细胞测序", "single-cell"), ("生物信息", "转录组", "多组学", "细胞")),
    ("量化", ("量化", "量化金融", "量化交易"), ("金融工程", "金融科技", "随机过程", "风险管理")),
    ("计算法学", ("计算法学", "数字法学", "人工智能法"), ("法学", "知识产权", "数据合规", "法律")),
)


def compute_prerequisite_bottlenecks(
    data: DataSnapshot,
    selected_college_norm: str = "",
    *,
    simulated_per_major: int = 4,
    limit: int = BOTTLENECK_LIMIT,
) -> list[dict[str, Any]]:
    """Aggregate prerequisite courses with the deepest downstream dependency chain and highest blocked core courses."""
    catalog_colleges = {row.major_id: row.college for row in data.majors_catalog.majors}
    return rank_prerequisites(data.majors, catalog_colleges, selected_college_norm, simulated_per_major)[:limit]


def rank_prerequisites(
    plans: dict[str, MajorPlan], catalog_colleges: dict[str, str],
    selected_college_norm: str = "", simulated_per_major: int = 4,
) -> list[dict[str, Any]]:
    """Rank all qualifying courses before applying any dashboard display limit."""
    rows: list[dict[str, Any]] = []
    for major in plans.values():
        major_college = catalog_colleges.get(major.major_id, major.college)
        if selected_college_norm and normalized_college(major_college) != selected_college_norm:
            continue
        course_map = {c.course_id: c for c in major.courses}
        children: dict[str, list[str]] = defaultdict(list)
        for c in major.courses:
            for pre in c.prerequisites:
                if pre in course_map and pre != c.course_id:
                    children[pre].append(c.course_id)
        if not children:
            continue

        @lru_cache(maxsize=None)
        def traverse(cid: str, seen: frozenset[str] = frozenset()) -> tuple[frozenset[str], int]:
            descendants: set[str] = set()
            max_depth = 0
            for nxt in children.get(cid, ()):
                if nxt in seen:
                    continue
                sub_desc, sub_depth = traverse(nxt, seen | {cid, nxt})
                descendants.add(nxt)
                descendants.update(sub_desc)
                max_depth = max(max_depth, 1 + sub_depth)
            return frozenset(descendants), max_depth

        for pre_id, direct_list in children.items():
            pre_course = course_map[pre_id]
            descendants, depth = traverse(pre_id)
            if not descendants:
                continue
            core_blocked = [course_map[cid] for cid in descendants if course_map[cid].is_core]
            blocked_names = [
                course_map[cid].name
                for cid in sorted(descendants, key=lambda x: (not course_map[x].is_core, course_map[x].recommended_semester, x))
            ][:4]
            rows.append({
                "major_id": major.major_id,
                "major_name": major.major_name,
                "college": major_college,
                "course_id": pre_id,
                "course_name": pre_course.name,
                "recommended_semester": pre_course.recommended_semester,
                "credits": pre_course.credits,
                "direct_blocked_count": len(direct_list),
                "transitive_blocked_count": len(descendants),
                "core_blocked_count": len(core_blocked),
                "max_chain_depth": depth,
                "blocked_course_names": blocked_names,
                "simulated_sample_size": simulated_per_major,
                "collected_at": major.collected_at,
                "is_simulated": True,
                "note": "基于模拟场景与培养方案先修图聚合统计，不含真实学生成绩明细。",
            })

    rows.sort(key=lambda r: (
        -r["transitive_blocked_count"],
        -r["max_chain_depth"],
        -r["core_blocked_count"],
        -r["direct_blocked_count"],
        r["major_id"],
        r["course_id"],
    ))
    return rows


def compute_campus_research_gaps(
    data: DataSnapshot,
    selected_college_norm: str = "",
    selected_college_label: str = "",
) -> list[dict[str, Any]]:
    """Measure direct vs. adjacent campus research evidence coverage across frontier tracks."""
    scoped_labs = [
        lab for lab in data.labs
        if not selected_college_norm or normalized_college(lab.college) == selected_college_norm
    ]
    latest_date = max((lab.collected_at for lab in data.labs if lab.collected_at), default="2026-12-26")
    lab_texts = {
        lab.lab_id: (lab.lab_name + " " + lab_search_text(lab.model_dump())).lower()
        for lab in data.labs
    }
    campus_labs: dict[str, list] = {c: [] for c in CAMPUSES}
    for lab in scoped_labs:
        locs = [lab.campus, *lab.secondary_campuses]
        for c in CAMPUSES:
            if c in locs:
                campus_labs[c].append(lab)

    gaps: list[dict[str, Any]] = []
    for direction, exact_terms, adj_terms in FRONTIER_RESEARCH_TRACKS:
        univ_direct = sum(
            1 for lab in data.labs
            if any(skill_matches(term, lab_texts[lab.lab_id]) for term in exact_terms)
        )
        for campus in CAMPUSES:
            labs_here = campus_labs[campus]
            if selected_college_norm and not labs_here:
                continue
            direct_ids = {
                lab.lab_id for lab in labs_here
                if any(skill_matches(term, lab_texts[lab.lab_id]) for term in exact_terms)
            }
            adj_ids = {
                lab.lab_id for lab in labs_here
                if lab.lab_id not in direct_ids
                and any(skill_matches(term, lab_texts[lab.lab_id]) for term in adj_terms)
            }
            has_gap = len(direct_ids) == 0
            gap_status = (
                "校内已有直接命中"
                if not has_gap
                else "缺本区直接命中（有邻近过渡组）"
                if adj_ids
                else "缺本区直接命中（建议跨校区/跨院协同）"
            )
            gaps.append({
                "campus": campus,
                "direction": direction,
                "direct_hit_count": len(direct_ids),
                "adjacent_hit_count": len(adj_ids),
                "university_direct_hit_count": univ_direct,
                "has_direct_gap": has_gap,
                "gap_status": gap_status,
                "collected_at": latest_date,
                "is_simulated": True,
                "college_scope": selected_college_label or "全校公开目录",
            })

    gaps.sort(key=lambda r: (
        not r["has_direct_gap"],
        r["direct_hit_count"],
        -r["adjacent_hit_count"],
        r["campus"],
        r["direction"],
    ))
    return gaps


def build_governance_spec() -> dict[str, Any]:
    return {
        "data_mode": "public_simulated_aggregate",
        "is_simulated": True,
        "public_pages_notice": (
            "当前公开/Pages 演示版仅展示脱敏模拟聚合数据与校内公开目录统计，"
            "不含任何真实学生个人身份信息、聊天原文或成绩明细。"
        ),
        "real_deployment_requirements": {
            "authentication": "对接苏州大学「数智学工」前须启用服务端统一身份认证（CAS / OIDC）与短期签名会话，禁止浏览器直连免鉴权接口。",
            "role_and_college_isolation": "服务端按辅导员角色及所属学院/年级执行 RBAC 行级权限隔离，禁止跨学院越权查询或横向越权。",
            "k_anonymity_threshold": 5,
            "small_sample_suppression": "任意统计分组样本量 k < 5 时自动抑制为「<5（已隐藏）」，并限制多重交叉筛选防止差分重识别。",
            "prohibited_uploads": [
                "学生对话原文与自由文本咨询记录",
                "单科成绩明细、绩点排名原文与挂科名单",
                "学号、姓名、手机号、私人邮箱等直接或间接身份标识",
            ],
            "consent_and_opt_in": "真实学情汇总仅在学生知情同意后按脱敏指标聚合入库。",
            "export_audit": "所有看板查询与报表导出须写入不可篡改服务端审计日志（记录操作人角色、学院范围、时间与筛选条件）。",
        },
    }
