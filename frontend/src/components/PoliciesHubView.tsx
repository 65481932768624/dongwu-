"use client";

import { useContext, useEffect, useState } from "react";
import { BookOpenCheck } from "lucide-react";
import { api } from "@/lib/api";
import { redactPhone, safeStudentText } from "@/lib/privacy";
import { httpUrl, safeText, useRemote } from "@/lib/workspace";
import type { PolicyBundleKey, PolicyTab } from "@/types/api";
import { AchievementContext, BookmarkButton, BulletList, DataNote, Empty, External, Failure, Loading, PageHeading, Source } from "./WorkspaceUI";

import { PolicyDecoder } from "./PolicyDecoder";
import { GraduateProgramsView } from "./GraduateProgramsView";
import { policyDisplayText, policySections, type PolicySection } from "@/lib/policyNavigation";

export type { PolicySection } from "@/lib/policyNavigation";
const labels: Record<string, string> = {
  academic_vs_professional_choice: "学硕与专硕选择", adjustment_tactics: "复试调剂策略", anti_disconnect_checklist: "防组织关系失联核对清单",
  application_operations_guide: "海外申请实操指南", aps_note: "APS 审核说明", autumn: "秋季征兵",
  conflict_management: "时间与课程冲突应对", content_focus: "内容重点", core_rule: "核心规则", count_and_mix: "推荐信数量与组合",
  cross_major_red_lines: "跨考专业红线", deposit_and_offer_decision: "留位费与 Offer 决策", edge_case_dual_track: "保研边缘双线策略",
  exam_and_adjustment_strategy: "初试与调剂策略", execution_details: "实施细则", format_requirements: "格式规范",
  frequency: "提交频率", fresh_grad_identity_and_social_insurance_redline: "应届生身份与社保红线", grade_and_gpa_handling: "成绩与绩点折算",
  item: "核查项目", lead_time: "建议提前周期", medical_exam_standards_matrix: "征兵体检核心标准表",
  national_408_vs_self_proposition: "全国统考 408 与自命题对比", national_tm_system: "全国推免服务系统（九推）",
  phase: "阶段", post_return_deadline: "返校后办理截止", pre_recommendation: "预推免阶段", prep_timing: "筹备节点",
  prep_tip: "实操建议", recommendation_letters: "推荐信准备", red_line: "红线警示", reexam_weight_and_prep: "复试权重与准备",
  requirement: "标准要求", social_insurance_warning: "社保缴纳红线提示", spring: "春季征兵", submission_rule: "递交规范",
  summer_camp: "夏令营阶段", syllabus_matching_standard: "课程大纲匹配标准", thought_report_guidelines: "思想汇报写作与提交规范",
  three_stage_execution_guide: "推免三阶段实操指南", transcript_and_wes_authentication: "成绩单与 WES 认证",
  two_season_timeline_table: "春秋两季征兵时间表", wes_scope: "WES 适用范围", xuandiao_preparation_note: "选调准备提示",
  checklist_items: "办理清单", policy_tab: "政策专题", policy_view: "政策入口", prep_lead_days: "筹备天数", urgency: "紧迫度",
  registration_and_schedule: "征兵报名与春秋时间表", academic_and_transfer_benefits: "保留学籍与退役复学转专业",
  postgrad_and_baoyan_benefits: "考研专项、加分与推免优待", financial_and_tuition_benefits: "学费补偿与退役资助",
  career_and_civil_service_benefits: "就业与定向招录", student_vs_graduate_routes: "在校生与毕业生入伍路线",
  female_student_enlistment: "女大学生应征入伍",
  policy_highlights: "政策重点速览", detailed_summary: "政策详细总结", required_materials: "所需材料清单",
  pitfalls_and_tips: "常见误区与避坑提示", system_boundary_note: "官方办理渠道", hardship_recognition: "家庭经济困难认定",
  national_grants: "国家助学金", national_encouragement_link: "国家励志奖学金", student_loans: "国家助学贷款",
  green_channel: "入学绿色通道", work_study: "校内勤工助学", temporary_aid_and_warmth: "临时困难补助与暖心帮扶",
  military_and_grassroots_waiver: "兵役与基层就业学费补偿", amount_or_standard: "资助金额与标准", application_timeline: "申请时间",
  process_steps: "申请办理流程", base_thresholds_and_gpa: "基本参评门槛与绩点", national_standard_update_2024_2026: "国家奖助标准更新（2024–2026）",
  stacking_matrix: "奖助项目兼得规则", four_year_decision_compass: "四年升学与发展规划", official_verification: "官方核验渠道",
  tag: "主题", key_point: "政策要点", deadline_or_cycle: "申请时间与周期", module_title: "资助项目",
  consistency_note: "口径说明", cross_file_references: "关联政策", suda_jwc: "苏大教务处", suda_yjs: "苏大研究生院",
  ncss: "国家大学生就业服务平台", jiangsu_xuandiao: "江苏选调公告", postgrad_recommendation: "推免政策",
  postgrad_entrance_exam: "考研初试", civil_service_and_xuandiao: "考公与选调", student_work_and_volunteer_strategy: "学生工作与志愿服务",
  closing_and_acceptance_standards: "结项与验收标准", credit_note: "学分说明", cxcy_portal: "苏大创新创业学院",
  entry_conditions_reference: "申请条件参考", grade_by_grade_checklist: "分年级行动清单", incubation_ref: "孵化项目参考",
  jwc_portal: "苏大教务处", scope: "适用范围", substitution_reference_matrix: "学分折抵对照",
  chsi_yz: "中国研究生招生信息网", scs_guokao: "国家公务员局", common_pitfalls: "常见误区",
  document_archive_checklist: "档案材料清单", graduation_transfer_guide: "毕业组织关系转接",
  jiangsu_xuandiao_source: "江苏选调来源", league_relation: "团组织关系", party_relation: "党组织关系",
  party_rules_source: "入党规则来源", suda_portal: "苏州大学官方入口", warning: "注意事项",
  youth_league_portal: "共青团官方入口", cost_and_budget_notes: "费用与预算说明", csc: "国家留学基金委",
  master_checklist: "申请材料总清单", suda_aff: "苏大师生网上事务中心", suda_international: "苏大国际合作交流处",
  can_stack: "可否同时获得", pair: "项目组合", rule: "适用规则", rules: "具体规定",
  moe_policy_source: "教育部政策来源", national_aid_portal: "全国学生资助管理中心",

  academic_subjects: "学硕科目", professional_subjects: "专硕科目", key_diff: "报考差异", subject: "考试科目",
  subjects: "考试科目", academic_threshold: "排名与学业门槛", amount_reference: "奖学金标准参考",
  basic_eligibility: "基本门槛", eligibility: "适用条件", bonus_requirements: "综测、志愿与成果要求",
  stacking_rules: "兼得规则", typical_schedule: "申报时间", category: "类别", name: "名称",
  authority: "主管单位", university: "适用学校", note: "备注", best_for: "适合学生", pros: "主要收益",
  cadre_role_comparison: "学生干部与社团岗位对比", role: "岗位", time_cost: "投入时间",
  college: "学院", college_ratio_note: "学院比例说明", college_reference_ranges: "各学院推免比例参考",
  overall_ratio_reference: "全校推免比例参考", reference_range: "参考范围", foreign_language_threshold: "外语门槛",
  moral_score_and_volunteer_rules: "综测德育分及志愿时长", platform: "记录平台", structure: "综测构成",
  scholarship_volunteer_threshold: "评奖志愿时长", star_volunteer_note: "志愿记录说明",
  scoring_framework: "综合评价与加分框架", research_and_competition_rules: "科研与竞赛加分",
  key_advice: "准备建议", timeline: "推免与夏令营时间轴", prep_timeline: "全年备考时间轴",
  party_membership_timeline: "入党申请与培养阶段", period: "时间", stage: "阶段", timing: "时间节点",
  step: "流程", actions: "阶段行动", action: "办理动作", detail: "实施细节",
  subjects_by_major: "六专业初试科目对照", major: "专业", tracks: "招录方向与报考条件",
  university_eligibility: "院校资格", hard_requirements: "硬性条件",
  dachuang_program: "大创申报与结题", levels: "立项层级", types: "项目类型", priority_domains: "重点支持领域",
  workflow: "申报与验收流程", innovation_credits: "双创学分认定与置换", max_credits: "最高学分",
  eligible_activities: "可认定成果", substitution_rules: "选修课置换规则", application_cycles: "申报周期",
  incubation_and_spaces: "创业孵化与校内空间", platforms: "孵化平台", type: "类型", support: "支持内容",
  brand_competitions_link: "赛事与孵化衔接", micro_major: "创新创业微专业", target_audience: "选拔对象",
  modules: "培养模块", credit_recognition: "学分互认", closed_loop_pathway: "大一至大四双创路径",
  impact_chain: "综测与发展路径", items: "政策条目",
  title: "政策专题", institution: "适用学校", sections: "政策通道", overview: "实施概览", description: "项目内容",
  baoyan_tuimian: "保研推免全通道", domestic_kaoyan: "国内考研全通道", campus_elevation_and_selection: "校内学业跃升与二次选拔",
  hk_macau_tw_and_joint_master: "港澳台与境外升学", public_sector_and_grassroots: "体制内与基层服务",
  academic_baseline_and_graduation: "学业底线与毕业学位", policy_basis: "政策依据", regulation_basis: "制度依据",
  channels: "推免通道", national_timeline_rules: "全国推免时间轴", key_rules: "关键规则", quota_detail_status: "名额核验状态",
  annual_class_list_status: "班级清单核验状态", window: "时间窗口", official_platform: "官方平台", registration_portal: "报名入口",
  followup_policy_benefits: "后续政策衔接", project_breakdown: "项目对比", key_tip: "要点", key_warnings: "注意事项",
  red_lines: "学位授予红线", thresholds: "学业门槛", nuance: "适用范围与区别",
  youth_league: "入团申请与团内推优", party_membership: "入党五阶段流程", freshman_timeline: "本科各年级党团准备",
  career_and_campus_impact: "校园与升学就业影响", eligibility_conditions: "资格条件", application_process: "申请流程",
  zhihui_tuanjian_transfer: "智慧团建与组织关系转接", platform_url: "申请平台", steps: "操作步骤",
  honors_and_push_to_party: "团内评优与推优入党", core_role: "政策作用", key_process: "主要流程", campus_honors: "团内荣誉",
  detail_note: "学院细则", five_stages: "发展党员阶段", stage_name: "阶段名称", stage_number: "阶段序号",
  key_requirements: "核心要求", typical_duration: "时间参考", suda_specific_note: "苏大院系实施说明",
  college_quota_status: "学院名额核验状态", why_apply_in_freshman_fall: "大一准备说明", milestones: "各年级里程碑",
  grade: "年级", recommended_actions: "建议行动", scenario: "适用场景", impact: "影响",
  official_portals: "官方入口", url: "官方网站", responsibility: "职责", suda_exchange_programs: "苏大校际交换与研修",
  program_types: "交流项目类型", typical_grade: "适合年级", general_selection_criteria: "选拔条件",
  credit_transfer_policy: "课程认定与学分转换", regulation_name: "管理办法", principles: "转换原则",
  funding_and_csc: "交流资助与 CSC 公派", csc_programs: "CSC 公派项目", application_mode: "申请方式",
  eligibility_summary: "资格条件", duration_and_scope: "交流期限与范围", funding_coverage: "资助范围",
  suda_funding_overview: "苏大交流资助", eligibility_overview: "资助条件", evaluation_method: "评定方式",
  tier_categories: "资助等级", exact_amount_note: "金额核对说明", latest_amount_status: "金额核验状态",
  overseas_grad_tracks: "地区与申研路线对比", region: "地区", degree_types: "学位类型", core_dimensions: "申请要点",
  gpa: "绩点", language: "语言要求", standardized_tests: "标准化考试", soft_background: "实践与科研经历",
  admission_mechanism: "录取机制", prep_timeline_by_grade: "留学准备时间轴", focus: "准备重点",
  total_credits_required: "最低修读学分", total_credits_note: "学分计算规则", summary: "概要",
  ideological_and_political_courses: "思想政治理论课", college_foreign_language: "大学外语",
  scholarships_note: "奖学金适用口径", policy_name: "政策名称", section_title: "章节标题",
  scope_note: "学分规则适用范围", freshman_seminar: "新生研讨课", general_education_electives: "通识教育选修课",
  general_education_required: "通识教育必修课", innovation_and_practice: "双创与实践环节",
  graduation_and_credit_system: "毕业与学分制", curriculum_credit_rules: "培养与修读规则",
  action_summary: "本期办理事项", campus_calendar: "学年校园日历", target_grades: "适用年级",
  categories: "日程专题", months: "覆盖月份", month: "月份", period_label: "办理时段", events: "日程清单",
  semester_segments: "学期阶段", segment: "阶段区间", by_category: "专题分布", by_month: "月份分布",
  stats: "日程统计", total: "总数", metadata: "来源与核验记录", advancement: "升学发展手册",
  all_advancement: "升学与校内选拔", entrepreneurship: "创新创业", financial_aid: "家庭困难与学生资助",
  party_youth_league: "党团发展", scholarships: "奖学金项目", scholarships_meta: "奖学金共通规则",
  study_abroad: "国际交流与留学",
  physical_education_and_health: "体育与健康", military_and_national_defense: "军事与国防教育",
  mental_health_career_safety: "心理健康、生涯与安全教育", computing_and_ai_literacy: "计算机与人工智能素养",
  labor_education: "劳动教育", hours_structure: "学时安排", exemption_and_cet_rules: "外语免修与四六级规则",
  mandatory_category_requirements: "通识选修类别要求", category_name: "类别", rule_detail: "规则说明",
  min_credits: "最低学分", is_hard_requirement: "硬性要求", official_example_courses: "官方课程示例",
  cross_disciplinary_restrictions: "跨学科选课规则", online_and_offline_course_notes: "线上与线下课程说明",
  pitfall_avoidance_guide: "选课提示", typical_credits: "参考学分", credit_cap_and_placement: "学分上限与安排",
  teaching_features: "教学安排", assessment_and_exam_rules: "考核与缓考", research_mentor_strategy: "导师与科研衔接",
  innovation_and_entrepreneurship_credits: "创新创业学分", maximum_convertible_credits: "最高可折抵学分",
  credit_conversion_rules: "学分折抵规则", concentrated_practice_components: "集中实践环节",
  second_and_third_classroom_note: "第二、第三课堂说明", credit_system: "学分制",
  total_credits_reference_by_discipline: "各学科毕业学分参考", semester_credit_load_rules: "每学期修读学分",
  degree_awarding_reference: "学位授予", retake_and_conflict_waiver: "补考、重修与冲突免听",
  academic_warning_rules: "学业预警", major_transfer_and_minor_recognition: "转专业与辅修学分认定",
  courses: "课程", course_name: "课程名称", credits: "学分", total_credits: "合计学分",
  module_name: "模块", reference_credits: "参考学分", reference_hours: "参考学时", recommended_semester: "建议学期",
  total_reference_credits_range: "总学分参考范围", teaching_mode: "教学方式", reference_credits_range: "学分参考范围",
  recommended_semesters: "建议学期", semester_distribution: "学期分布", fitness_and_extracurricular_requirements: "体测与课外锻炼",
  module_placement: "所属模块", practice_forms: "实践形式", minimum_graduation_requirement: "毕业最低要求",
  thesis_substitution_pilot: "毕业论文置换试点", component: "实践环节", typical_timing: "时间参考",
  colleges: "开设学院", policy_decoders: "政策图解指南",
  humanities_and_social_sciences: "人文社科", science_and_math: "理学", engineering_and_new_engineering: "工学与新工科",
  pharmacy: "药学", clinical_medicine_5yr: "五年制临床医学",
  eligibility_conditions_matrix: "硬性申报条件与门槛总表", condition_name: "条件项目", exact_requirement: "具体要求",
  quantitative_threshold: "量化硬门槛", veto_or_note: "一票否决或例外提示", applies_to: "适用人群",
  sub_policies_encyclopedia: "细分政策全覆盖百科", sub_policy_title: "子政策名称", official_basis: "政策依据",
  core_benefit_or_goal: "核心目标与资助或作用", exact_conditions: "必须满足的条件",
  key_numbers_or_quota: "核心数字与名额口径", how_to_apply: "申请办理方式", common_trap: "高频避坑点",
  plain_language_scenarios: "大白话真实情境对照", student_profile: "学生情境",
  can_apply_verdict: "情境判定", step_by_step_explanation: "逐步判定依据",
  age_note: "年龄计算说明", age_policy_update_2026: "2026 年报考年龄调整", detailed_rule_notes: "详细规则说明",
  law_master_mutex: "法律硕士报考互斥规则", math_1: "数学一", math_2: "数学二", math_3: "数学三",
  math_and_english_guide: "数学与英语科目选择", public_exams_conditions_matrix: "公务员报考条件总表",
  special_plans_and_rules: "专项计划与报考规则", special_tracks_encyclopedia: "专项通道百科",
  xuandiao_conditions_matrix: "选调报考条件总表", grassroots_conditions_matrix: "基层项目报考条件总表",
  grassroots_sub_policies_encyclopedia: "基层服务子政策百科",
  academic_leave_and_flexible_system: "休学创业与弹性修业", campus_startup_support: "苏大校内创业扶持",
  caveat: "适用限制", city_student_startup_subsidies: "苏州市大学生创业补贴", dimension: "核对维度",
  disbursement_note: "资金发放说明", disclaimer: "政策核验说明", eligibility_and_rules: "申请资格与规则",
  eligibility_and_workflow: "申请条件与流程", entry_requirement: "准入条件", full_name: "政策或项目全称",
  funding_and_awards: "立项经费与竞赛奖励", funding_reference: "经费参考", incubator_and_space_ecosystem: "校内孵化与创业空间",
  jshrss_portal: "江苏省人力资源和社会保障厅", key_policy_documents: "核心政策文件", location: "所在地点",
  mentorship_and_registration_guidance: "导师指导与商事注册", national: "国家级", opc_overview: "苏州 OPC 一人公司概览",
  opc_pitfalls_and_compliance: "OPC 合规与避坑", opc_space_compute_and_tools: "OPC 工位、算力及工具扶持",
  points: "政策要点", policy_detail: "政策细则", policy_positioning: "政策定位", provincial: "省级",
  sipac_portal: "苏州工业园区管理委员会", spaces: "孵化空间", standard_reference: "补贴标准参考",
  suzhou_gov: "苏州市人民政府", suzhou_opc_and_city_policies: "苏州 OPC 与市级创业政策", suzhou_rsj: "苏州市人社局",
  key_rule: "核心规则", step_no: "办理步骤", twenty_five_steps_complete: "发展党员 25 步完整流程", veto_conditions: "一票否决条件",
  a: "解答", q: "问题", approver: "审核部门", by_persona: "按学生情况解读", columns: "对照维度", rows: "对照内容",
  comparison_table: "多轨对比表", deep_faq: "高频深问", deliverables: "须提交的材料", dont_worry_yet: "暂缓事项",
  fix_action: "应对行动", gatekeeper: "关口要求", grassroots: "基层服务与军队文职", guides: "政策指南",
  headline: "专题标题", jargon_buster: "政策术语解读", journey_steps: "办理路线", kpi_cards: "关键指标",
  label: "项目名称", latest_start_time: "最晚启动时间", military_service: "征兵入伍与退役优待", myth: "常见误解",
  opc_startup: "校内创业与苏州 OPC 一人公司", plain_meaning: "白话释义", plain_tldr: "政策速览",
  public_exams: "国考与江苏省考", reality: "实际规则", required_materials_checklist: "必备材料清单",
  term: "政策术语", three_hard_lines: "三条硬红线", tone: "提示类型", top_3_actions: "优先行动",
  top_five_pitfalls: "高频避坑点", value: "指标值", verdict: "判定", what_is_it: "政策说明",
  who_should_aim: "适合人群", xuandiao: "江苏名校优生与乡镇选调",
  graduate_programs: "苏大研究生招生专业全库", academic_tuition_standard: "学术学位学费标准",
  professional_tuition_note: "专业学位学费说明", baoyan_general_note: "推免与直博通用说明",
  cross_major_requirements: "跨专业报考要求", degree_type: "学位类型", discipline_category: "学科门类",
  discipline_code: "学科代码", discipline_name: "学科名称", doctoral_disciplines_overview: "博士学位授权点总览",
  duration_general_note: "学制通用说明", duration_years: "学制", exemption_baoyan_note: "推免与直博说明",
  math_level: "数学科目", preliminary_subjects: "初试科目", program_code: "专业代码", program_name: "专业名称",
  programs: "硕士招生方向", recent_scoreline_note: "近期分数线说明", reexam_general_note: "复试通用说明",
  reexam_subjects_or_focus: "复试科目与重点", related_undergrad_majors: "相关本科专业", research_directions: "研究方向",
  study_mode: "学习方式", tuition_note: "学费说明", uses_national_408: "是否考 408 全国统考",
  source_url: "资料来源", official_url: "官方入口", collected_at: "采集日期", confidence_status: "核验状态",
  stale_warning: "时效提醒", version: "版本", channel_id: "通道编号", event_id: "日程编号", item_id: "条目编号",
  persona_id: "学生情境编号", policy_id: "政策编号", program_id: "招生方向编号", scholarship_id: "奖学金编号",
  tab_id: "专题编号", track_id: "升学路径编号",
};

const metadata = new Set(["policy_highlights", "module_title", "version", "source_url", "official_url", "collected_at", "confidence_status", "stale_warning", "policy_name"]);
const timelines = new Set(["process_steps", "timeline", "prep_timeline", "party_membership_timeline", "workflow", "five_stages", "milestones",
  "prep_timeline_by_grade", "national_timeline_rules", "application_process", "key_process", "steps"]);
const tables = new Set(["subjects_by_major", "college_reference_ranges", "cadre_role_comparison", "overseas_grad_tracks",
  "career_and_campus_impact", "official_portals", "medical_exam_standards_matrix",
  "two_season_timeline_table", "stacking_matrix", "anti_disconnect_checklist"]);
const warningTones: Record<string, string> = { red_line: "crimson", red_lines: "crimson", cross_major_red_lines: "crimson",
  social_insurance_warning: "amber", warning: "amber", key_warnings: "amber" };
type PolicyObject = Record<string, unknown>;
type PolicySource = Parameters<typeof Source>[0]["value"];

function asRecord(value: unknown): PolicyObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as PolicyObject : undefined;
}

function policySource(value: PolicyObject, parent?: PolicySource): PolicySource {
  const field = (key: string) => typeof value[key] === "string" && value[key] ? String(value[key]) : undefined;
  return {
    confidence_status: field("confidence_status") ?? parent?.confidence_status,
    source_url: [field("source_url"), field("official_url"), parent?.source_url].find((url) => httpUrl(url)),
    collected_at: field("collected_at") ?? parent?.collected_at,
    stale_warning: typeof value.stale_warning === "boolean" ? value.stale_warning : field("collected_at") ? undefined : parent?.stale_warning,
  };
}

function fieldLabel(key: string) {
  return labels[key] ?? (/^[a-z][a-z0-9_]*$/i.test(key) ? "政策说明" : redactPhone(key));
}

function values(record: PolicyObject) {
  return Object.entries(record).filter(([key, value]) => !metadata.has(key) && !key.endsWith("_id") && value !== null && value !== "");
}

const officialAidTabs = new Set<PolicyTab>(["financial_aid", "scholarships", "military_service", "entrepreneurship", "opc_startup"]);

export function RecordFields({ record, source, omit, sectionIds, officialAid = false }: {
  record: PolicyObject; source: PolicySource; omit?: string; sectionIds?: boolean; officialAid?: boolean;
}) {
  return <dl className="policy-fields">{values(record).filter(([key]) => key !== omit).map(([key, value]) =>
    <div className={warningTones[key] ? "policy-complex policy-warning studio-callout " + warningTones[key]
      : typeof value === "object" ? "policy-complex" : "policy-line"} key={key} id={sectionIds ? `policy-${key}` : undefined}>
      <dt>{fieldLabel(key)}</dt><dd><PolicyValue value={value} source={source} field={key} officialAid={officialAid} /></dd>
    </div>)}</dl>;
}

export function OfficialAidAmount({ value }: { value: unknown }) {
  const levels = asRecord(value);
  if (levels) return <dl className="policy-fields">{values(levels).map(([label, amount]) =>
    <div className="policy-line" key={label}><dt>{fieldLabel(label)}</dt><dd><OfficialAidAmount value={amount} /></dd></div>)}</dl>;
  if (Array.isArray(value)) return <ul className="list-disc pl-4">{value.map((amount, index) =>
    <li key={index}><OfficialAidAmount value={amount} /></li>)}</ul>;
  if (typeof value === "number" || typeof value === "string") return <span>{safeStudentText(String(value), undefined, true, true)}</span>;
  return null;
}

export function ScholarshipList({ items, source, sectionId, expanded }: {
  items: PolicyObject[]; source?: PolicySource; sectionId?: string; expanded?: boolean;
}) {
  return <div className="divide-y divide-stone">{items.map((item, index) => {
    const id = String(item.scholarship_id ?? index);
    const provenance = policySource(item, source);
    return <details key={id} id={`policy-${id}`} open={expanded ?? (sectionId ? id === sectionId : index === 0)}>
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-4 font-semibold">
        <span className="studio-tag studio-tag-ginkgo">{safeText(String(item.category ?? "奖学金"))}</span>
        {safeText(String(item.name ?? "奖学金条目"))}
      </summary>
      <div className="space-y-3 px-4 pb-4">
        <RecordFields record={Object.fromEntries(values(item).filter(([key]) => key !== "category"))}
          source={provenance} omit="name" officialAid />
        <BookmarkButton item={{ type: "policy", id: "scholarships", title: String(item.name ?? "奖学金"), policyView: "awards_academies", policySectionId: id }} />
        <Source value={provenance} />
      </div>
    </details>;
  })}</div>;
}

function PolicyValue({ value, source, field, officialAid = false }: { value: unknown; source: PolicySource; field: string; officialAid?: boolean }) {
  const cleanPolicyText = (text: string) => safeText(policyDisplayText(text), officialAid, officialAid);
  if (["amount_reference", "amount_or_standard", "national_standard_update_2024_2026", "loan_limit"].includes(field))
    return <OfficialAidAmount value={value} />;
  if (["required_materials", "pitfalls_and_tips"].includes(field) && Array.isArray(value) && value.every((item) => typeof item === "string")) {
    const materials = field === "required_materials";
    return <div className={`studio-callout ${materials ? "lake" : "amber"}`}><ul className="space-y-2">
      {value.map((item, index) => <li key={index}>{materials
        ? <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" />{redactPhone(item)}</label>
        : <span>• {redactPhone(item)}</span>}</li>)}</ul></div>;
  }
  if (Array.isArray(value)) {
    if (!value.length) return <span className="text-ink-muted">暂无记录</span>;
    if (field === "anti_disconnect_checklist" && value.every((item) => typeof item === "string")) {
      return <div className="table-scroll v8-table-wrap" role="region" aria-label={fieldLabel(field)} tabIndex={0}>
        <table className="studio-table v8-table" aria-label={fieldLabel(field)}>
          <thead><tr><th scope="col">序号</th><th scope="col">核对动作</th></tr></thead>
          <tbody>{value.map((item, index) => <tr key={item}>
            <th scope="row">{index + 1}</th><td>{cleanPolicyText(item)}</td>
          </tr>)}</tbody>
        </table>
      </div>;
    }
    if (value.every((item) => typeof item === "string")) return timelines.has(field)
      ? <ol className="vertical-timeline">{value.map((item, index) => <li key={index}>{cleanPolicyText(item)}</li>)}</ol>
      : <BulletList items={value.map((item) => cleanPolicyText(item))} />;
    const rows = value.map(asRecord);
    if (rows.every((row): row is PolicyObject => row !== undefined)) {
      if (timelines.has(field)) {
        return <ol className="vertical-timeline">{rows.map((row, index) => {
          const key = ["period", "stage_name", "stage", "step", "grade"].find((name) => typeof row[name] === "string");
          const provenance = policySource(row, source);
          return <li key={index}><h4 className="font-semibold text-ink">{cleanPolicyText(String(key ? row[key] : "阶段安排"))}</h4>
            <RecordFields record={row} source={provenance} omit={key} officialAid={officialAid} />
            <Source value={provenance} />
          </li>;
        })}</ol>;
      }
      if (!tables.has(field)) return <div className="policy-card-list">{rows.map((row, index) => {
        const key = ["name", "title", "type", "role"].find((name) => typeof row[name] === "string");
        const provenance = policySource(row, source);
        return <article key={index} className="policy-summary-card">
          {key && <h4 className="font-semibold">{cleanPolicyText(String(row[key]))}</h4>}
          <RecordFields record={row} source={provenance} omit={key} officialAid={officialAid} />
          <Source value={provenance} />
        </article>;
      })}</div>;
      const columns = Array.from(new Set(rows.flatMap((row) => values(row).map(([key]) => key))));
      return <div className="table-scroll v8-table-wrap" role="region" tabIndex={0} aria-label={fieldLabel(field)}>
        <table className="studio-table policy-table v8-table" aria-label={fieldLabel(field)}>
        <thead><tr>{columns.map((key) => <th scope="col" key={key}>{fieldLabel(key)}</th>)}<th scope="col">资料来源</th></tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}>
          {columns.map((key, column) => {
            const Cell = column === 0 ? "th" : "td";
            return <Cell key={key} scope={column === 0 ? "row" : undefined} className={warningTones[key] ? "v8-warning-cell" : undefined}>
              <PolicyValue value={row[key]} source={policySource(row, source)} field={key} officialAid={officialAid} />
            </Cell>;
          })}
          <td className="min-w-32"><Source value={policySource(row, source)} /></td>
        </tr>)}</tbody>
      </table></div>;
    }
    return <ul className="list-disc space-y-2 pl-4">{value.map((item, index) =>
      <li key={index}><PolicyValue value={item} source={source} field={field} officialAid={officialAid} /></li>)}</ul>;
  }
  const record = asRecord(value);
  if (record) {
    const provenance = policySource(record, source);
    return <div className="space-y-2">
      {typeof record.policy_name === "string" && <p className="font-medium">{cleanPolicyText(record.policy_name)}</p>}
      <PolicyHighlights value={record.policy_highlights} source={provenance} officialAid={officialAid} />
      <RecordFields record={record} source={provenance} officialAid={officialAid} /><Source value={provenance} />
    </div>;
  }
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "number") return <span className="font-mono">{value}{field === "max_credits" ? " 学分" : ""}</span>;
  if (typeof value === "string") {
    return /^https?:\/\//i.test(value) ? <External url={value}>查看链接</External> : cleanPolicyText(value);
  }
  return <span className="text-ink-muted">—</span>;
}

function PolicyHighlights({ value, source, officialAid = false }: { value: unknown; source?: PolicySource; officialAid?: boolean }) {
  const rows = Array.isArray(value) ? value.map(asRecord).filter((row): row is PolicyObject => typeof row?.title === "string") : [];
  if (!rows.length) return null;
  const clean = (text: string) => safeStudentText(policyDisplayText(text), undefined, officialAid, officialAid);
  return <div className="policy-highlights">{rows.map((row, index) => <article className="policy-highlight" data-tone={index % 2 ? "lake" : "crimson"} key={String(row.title)}>
    {typeof row.tag === "string" && <span className="studio-tag studio-tag-lake">{clean(row.tag)}</span>}
    <h3 className="font-semibold">{clean(String(row.title))}</h3>
    {typeof row.key_point === "string" && <p className="text-sm leading-6">{clean(String(row.key_point))}</p>}
    {typeof row.deadline_or_cycle === "string" && <p className="text-xs font-semibold text-lake">{clean(row.deadline_or_cycle)}</p>}
    <Source value={policySource(row, source)} compact />
  </article>)}</div>;
}

export function openPolicySection(sectionId: string) {
  const element = document.getElementById(`policy-${sectionId}`);
  if (!element) return;
  for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  element.scrollIntoView({ block: "start" });
}

export function PoliciesHubView({ section, initialTab, initialSectionId, initialJargon, initial408, grade, majorId, majorName, onContext }: {
  section: PolicySection; initialTab?: PolicyTab; initialSectionId?: string; initialJargon?: string; grade?: number;
  initial408?: boolean; majorId: string; majorName: string; onContext: (title: string) => void;
}) {
  const { tabs, title: sectionTitle } = policySections[section];
  const [tab, setTab] = useState<PolicyTab>(tabs.some(([key]) => key === initialTab) && initialTab ? initialTab : tabs[0][0]);
  const [expansion, setExpansion] = useState<{ open: boolean; revision: number }>();
  const [majorQuery, setMajorQuery] = useState("");
  const result = useRemote("policies", () => api.getPolicies(), tab !== "graduate_programs");
  const majors = useRemote("majors-catalog", () => api.getMajorsCatalog(), tab === "domestic_kaoyan" || tab === "all_advancement");
  const { visitPolicy } = useContext(AchievementContext);
  const title = tabs.find(([key]) => tab === key)?.[1] ?? sectionTitle;
  useEffect(() => onContext(title), [onContext, title]);
  const bundle = result.data;
  const decoder = bundle?.policy_decoders?.guides?.[tab];
  useEffect(() => { if (decoder) visitPolicy(tab); }, [decoder, tab, visitPolicy]);
  const focusId = tab === initialTab ? initialSectionId : undefined;
  useEffect(() => {
    if (!bundle || !focusId || tab === "graduate_programs") return;
    openPolicySection(focusId);
  }, [bundle, focusId, tab]);
  const sections = asRecord(bundle?.all_advancement.sections);
  const bundleKey: PolicyBundleKey | undefined = tab === "graduate_programs" ? undefined : tab === "opc_startup" ? "entrepreneurship" :
    tab === "postgrad_recommendation" || tab === "student_work_and_volunteer_strategy"
    || tab === "domestic_kaoyan" || tab === "public_exams" || tab === "xuandiao" || tab === "grassroots" || tab === "exams" ? "advancement" : tab;
  const parent = bundleKey && bundle?.metadata[bundleKey];
  const blocks: Array<{ label: string; id: string; record: PolicyObject; source?: PolicySource }> = [];

  function add(label: string, value: unknown, parentSource?: PolicySource, id = label) {
    const record = asRecord(value);
    if (record && values(record).length) blocks.push({ label, id, record, source: policySource(record, parentSource) });
  }

  if (bundle) {
    if (tab === "financial_aid" || tab === "military_service") {
      for (const [id, value] of Object.entries(asRecord(bundle[tab].detailed_summary) ?? {})) {
        add(String(asRecord(value)?.module_title ?? fieldLabel(id)), value, parent, id);
      }
    } else if (tab === "all_advancement" && sections) {
      add("书院协同育人与拔尖培养", majors.data?.academy_system_notes, parent);
      add("敬文、唐文治书院、拔尖班与校内二次选拔", sections.campus_elevation_and_selection, parent, "campus_elevation_and_selection");
      add("辅修双学位、微专业与毕业学业预警", sections.academic_baseline_and_graduation, parent, "academic_baseline_and_graduation");
      add("四年升学决策与官方核验", bundle.all_advancement.detailed_summary, parent, "detailed_summary");
    } else if (tab === "postgrad_recommendation") {
      add("各学院推免与综合评价参考", bundle.advancement.postgrad_recommendation, parent, "postgrad_recommendation");
      add("专项推免与全国时间轴", sections?.baoyan_tuimian, bundle.metadata.all_advancement, "baoyan_tuimian");
    } else if (tab === "domestic_kaoyan") {
      add("六专业初试科目对比", bundle.advancement.postgrad_entrance_exam, parent, "postgrad_entrance_exam");
      add("国内考研全通道", sections?.domestic_kaoyan, bundle.metadata.all_advancement, "domestic_kaoyan");
    } else if (tab === "public_exams" || tab === "xuandiao" || tab === "grassroots") {
      const items = asRecord(sections?.public_sector_and_grassroots)?.items;
      const rows = Array.isArray(items) ? items : [];
      const selected = tab === "public_exams" ? rows.slice(0, 1) : tab === "xuandiao" ? rows.slice(1, 2) : rows.slice(2);
      if (tab !== "grassroots") add("校内准备与候选资格", bundle.advancement.civil_service_and_xuandiao, parent, "civil_service_and_xuandiao");
      for (const [index, item] of Array.from(selected.entries())) {
        const record = asRecord(item);
        add(String(record?.title ?? record?.name ?? title),
          index === 0 && record ? { ...record, policy_highlights: asRecord(sections?.public_sector_and_grassroots)?.policy_highlights } : item,
          bundle.metadata.all_advancement, index === 0 ? "public_sector_and_grassroots" : String(record?.item_id ?? index));
      }
    } else if (tab === "opc_startup") {
      const campus = asRecord(bundle.entrepreneurship.campus_startup_support);
      const city = asRecord(bundle.entrepreneurship.suzhou_opc_and_city_policies);
      add("苏大校内创业扶持", campus, parent, "campus_startup_support");
      add("苏州 OPC 一人公司", city, parent, "suzhou_opc_and_city_policies");
    } else if (tab === "student_work_and_volunteer_strategy") {
      add(title, bundle.advancement.student_work_and_volunteer_strategy, parent, "student_work_and_volunteer_strategy");
    } else if (tab === "study_abroad" || tab === "entrepreneurship" || tab === "party_youth_league") {
      if (tab === "study_abroad") add("港澳台与中外联合培养", sections?.hk_macau_tw_and_joint_master, bundle.metadata.all_advancement, "hk_macau_tw_and_joint_master");
      if (tab === "entrepreneurship") {
        const rules = asRecord(bundle.curriculum_credit_rules.innovation_and_practice);
        add("双创学分最高 10 学分及四类选修折抵", rules?.innovation_and_entrepreneurship_credits, bundle.metadata.curriculum_credit_rules);
      }
      const entries = values(bundle[tab]).filter(([key]) => !["title", "institution", "authority"].includes(key));
      if (tab === "party_youth_league") entries.sort(([a], [b]) => Number(b === "party_membership") - Number(a === "party_membership"));
      for (const [key, value] of entries) {
        const record = asRecord(value);
        add(fieldLabel(key), record ?? { [key]: value }, parent, key);
      }
    }
  }

  const tabRoot = bundle && bundleKey && (tab === "scholarships" ? bundle.scholarships_meta : bundle[bundleKey]);
  const topHighlights = asRecord(tabRoot)?.policy_highlights;
  const officialAid = officialAidTabs.has(tab);

  return <div className="space-y-4">
    <PageHeading title={sectionTitle} description="对照各通道的申请条件、材料与时间节点，查阅官方来源。" />
    <nav className="section-tabs studio-panel" aria-label="政策主题">
      {tabs.map(([key, name]) => <button type="button" aria-pressed={tab === key} key={key} onClick={() => { setTab(key); setExpansion(undefined); }}>{name}</button>)}
    </nav>
    {tab === "graduate_programs" && <div className="v10-tab-stage" key="tab-grad"><GraduateProgramsView key="graduate-programs" majorId={majorId} majorName={majorName} initialId={focusId} initial408={initial408} /></div>}
    {result.loading && <Loading label="正在加载苏大政策手册…" />}
    {result.error && <Failure message={result.error} retry={result.retry} />}
    {decoder && <div className="v10-tab-stage" key={"wrap-decoder-" + tab}><PolicyDecoder key={"decoder-" + tab} guide={decoder} grade={grade} initialTerm={tab === initialTab ? initialJargon : undefined}
      overviewHighlights={tab === "financial_aid" && <section className="studio-panel v8-panel space-y-3">
        <h3 className="section-title">资助对象与办理节点</h3>
        <PolicyHighlights value={topHighlights} source={parent} officialAid />
      </section>} /></div>}
    {bundle && <details key={"official-" + tab} open={tab === "opc_startup" || undefined}
      id="policy-official-details" className="studio-panel policy-official v8-anchor v8-details">
      <summary><BookOpenCheck size={19} aria-hidden="true" /><strong className="flex-1">官方政策完整细则与溯源依据</strong></summary>
      <div className="space-y-4 p-3 sm:p-5"><section className="space-y-3">
      {Boolean(topHighlights) && (tab !== "financial_aid" || !decoder) && <>
        <h3 className="text-sm font-semibold text-ink-muted">政策重点速览</h3>
        <PolicyHighlights value={topHighlights} source={parent} officialAid={officialAid} />
      </>}
      {tab === "military_service" && <p className="studio-callout lake text-sm">{redactPhone(String(bundle.military_service.system_boundary_note ?? ""))}</p>}
      {tab === "financial_aid" && <div className="studio-callout lake">
        <p className="text-sm leading-6">{redactPhone(String(bundle.financial_aid.system_boundary_note ?? ""))}</p>
        <div className="mt-2 flex flex-wrap gap-3"><External url="https://scc.suda.edu.cn">苏大学生资助管理中心</External>
          <External url="https://aff.suda.edu.cn">苏大智慧资助办事入口</External></div>
      </div>}
    </section>
    {tab === "domestic_kaoyan" && <details className="studio-panel policy-section">
      <summary>全校专业考研科目与方向参考</summary>
      <div className="space-y-3 px-4 pb-4">
        <input className="studio-input w-full" aria-label="检索考研专业" placeholder="用专业名称、代码或学院检索"
          value={majorQuery} onChange={(event) => setMajorQuery(event.target.value)} />
        {majors.loading && <Loading />}
        {majors.error && <Failure message={majors.error} retry={majors.retry} />}
        <div className="table-scroll max-h-80 overflow-auto"><table className="studio-table">
          <thead><tr><th>专业</th><th>初试科目与报考方向参考</th><th>来源</th></tr></thead>
          <tbody>{majors.data?.majors.filter((row) => [row.major_name, row.major_code, row.college].some((part) => part.includes(majorQuery.trim())))
            .map((row) => <tr key={row.major_id}><td>{row.major_name}</td><td>{safeText(row.postgrad_exam_focus)}</td><td><Source value={row} compact /></td></tr>)}</tbody>
        </table></div>
      </div>
    </details>}
    <section className="studio-panel divide-y divide-stone">
      <div className="section-bar flex-wrap"><h2 className="section-title flex items-center gap-2"><BookOpenCheck size={18} className="text-lake" />政策详细总结</h2>
        <div className="flex flex-wrap gap-2">
          {[true, false].map((open) => <button key={String(open)} type="button" className="studio-button"
            onClick={() => setExpansion({ open, revision: (expansion?.revision ?? 0) + 1 })}>{open ? "全部展开" : "全部折叠"}</button>)}
          <BookmarkButton item={{ type: "policy", id: tab, title, policyView: section }} />
        </div>
      </div>
      {tab === "scholarships" ? <>
        {bundle.scholarships_note && <p className="px-4 py-3 text-sm text-ink-muted">{safeText(bundle.scholarships_note)}</p>}
        {bundle.scholarships.length ? <ScholarshipList key={"scholarships-list-" + (expansion?.revision ?? 0)} items={bundle.scholarships} source={parent} sectionId={focusId} expanded={expansion?.open} />
          : <div className="p-4"><Empty>暂无奖学金政策条目。</Empty></div>}
        {asRecord(bundle.scholarships_meta?.detailed_summary) && <details id="policy-detailed_summary" key={"scholarships-meta-" + (expansion?.revision ?? 0)} open={expansion?.open ?? false} className="policy-section">
          <summary>校级与国家奖学金共通规则</summary>
          <div className="p-4"><RecordFields record={asRecord(bundle.scholarships_meta?.detailed_summary)!} source={parent} sectionIds officialAid /></div>
        </details>}
      </> : blocks.length ? (
        <div className="divide-y divide-stone">{blocks.map(({ label, id, record, source }, index) => {
          const fields = values(record);
          const single = fields.length === 1 ? fields[0] : undefined;
          return <details key={tab + id + (expansion?.revision ?? 0)} id={`policy-${id}`} open={expansion?.open ?? (tab === "opc_startup" || (blocks.some((block) => block.id === focusId) ? id === focusId : index === 0))} className="policy-section">
            <summary><span>{label}</span></summary>
            <div className="space-y-3 px-4 pb-4 lg:px-5">
              <BookmarkButton item={{ type: "policy", id: tab, title: label, policyView: section, policySectionId: id }} />
              <PolicyHighlights value={record.policy_highlights} source={source} officialAid={officialAid} />
              {typeof record.policy_name === "string" && <h3 className="font-medium">{safeText(record.policy_name, officialAid, officialAid)}</h3>}
              {single ? <PolicyValue field={single[0]} value={single[1]} source={source} officialAid={officialAid} />
                : <RecordFields record={record} source={source} omit="title" officialAid={officialAid} />}
              <Source value={source} />
            </div>
          </details>;
        })}</div>
      ) : <div className="p-4"><Empty>当前专题暂无公开条目。</Empty></div>}
      <DataNote target={{ type: "policy", id: tab }} />
    </section></div></details>}
    {!bundle && tab !== "graduate_programs" && <DataNote target={{ type: "policy", id: tab }} />}
  </div>;
}
