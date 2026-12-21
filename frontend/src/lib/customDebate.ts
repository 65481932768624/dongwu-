import type { CrossroadsDebateData, DebateCategory, PolicyTab } from "@/types/api";

import { searchKey } from "./matching";
import { safeStudentText } from "./privacy";

type Topic = {
  cue: RegExp; name: string; category: DebateCategory; policy: PolicyTab;
  value: string; constraint: string; task: string; proof: string;
};

const topics: Topic[] = [
  { cue: /考研|统考/, name: "考研", category: "升学博弈", policy: "exams", value: "用统考主动选择更适合自己的研究方向", constraint: "目标院校的科目、复试方式和每周复习时间", task: "限时做一套目标院校公开样题", proof: "记下分数、薄弱章节和两周可投入的时段" },
  { cue: /保研|推免|夏令营/, name: "保研", category: "升学博弈", policy: "postgrad_recommendation", value: "用已有学业积累争取导师与方向的选择空间", constraint: "学院排名、推免资格和材料截止日", task: "按学院公开细则核对课程排名与申请材料", proof: "列出已经满足的条件和仍需学院确认的两项信息" },
  { cue: /大厂|就业|岗位|工作|校招|实习/, name: "校招", category: "求职与地域", policy: "exams", value: "通过真实项目和团队反馈明确岗位适配度", constraint: "目标岗位的基础要求、招聘批次和作品证据", task: "用同一份项目经历回应两条公开岗位要求", proof: "请同学盲评项目证据能否支撑独立贡献" },
  { cue: /考公|选调|公务员|编制|体制|考编/, name: "体制报考", category: "转专业与体制", policy: "exams", value: "将政策理解和公共事务实践转化为岗位优势", constraint: "专业目录、资格条件和正式报考窗口", task: "用一份公开职位表筛出自己满足资格的岗位", proof: "为每个入围岗位记录官方资格出处" },
  { cue: /当兵|入伍|军旅|参军/, name: "入伍", category: "军旅与留学", policy: "military_service", value: "在集体训练和公共服务中检验责任感与适应性", constraint: "征集要求、报名周期和退役复学衔接", task: "记录两个学籍衔接问题并向学校人武部核对", proof: "把官方回复、办理材料与下一次联系日期写进日历" },
  { cue: /转专业|转系|转院/, name: "转专业", category: "转专业与体制", policy: "all_advancement", value: "通过正式转换培养路径补齐目标专业基础", constraint: "接收名额、核心先修课和已修课程认定", task: "对照当前专业与目标专业培养方案列出先修差异", proof: "请学院核对可认定课程与潜在补修学期" },
  { cue: /辅修|微专业|双学位/, name: "辅修", category: "转专业与体制", policy: "all_advancement", value: "保留主修进度，同时建立一个可展示的第二能力", constraint: "冲突课表、报名条件和可持续的学期负担", task: "把两套周课表放在一起标出冲突课与作业时段", proof: "试做一份辅修入门作业并记录所需时间" },
  { cue: /竞赛|比赛|电赛|智能车|机器人|西门子|码蹄|百度之星|t0/i, name: "硬核竞赛", category: "竞赛与科研", policy: "entrepreneurship", value: "用评测结果和可复现作品证明工程能力", constraint: "当年参赛资格、队内职责和可重复测试条件", task: "拆出一个最小赛题并给原型写三项验收指标", proof: "交出有测试记录的演示，并明确自己完成的模块" },
  { cue: /实验室|进组|科研|导师|论文/, name: "实验室", category: "竞赛与科研", policy: "entrepreneurship", value: "在长期问题中练习文献、实验与复盘", constraint: "导师指导频率、每周投入和学生分工", task: "阅读目标组近期一项公开成果并复现其中的小结果", proof: "带一页复现笔记向组内同学核对真实分工" },
  { cue: /留学|出国|海外|交换|雅思|托福/, name: "留学", category: "军旅与留学", policy: "study_abroad", value: "在不同教学和研究环境里检验学术适配度", constraint: "语言要求、推荐信日期和课程互认", task: "对照两个项目的公开课程、申请条件与交换学分", proof: "做一份申请倒排表并标出最早的必办节点" },
  { cue: /创业|双创|孵化|大创/, name: "创业与双创", category: "竞赛与科研", policy: "entrepreneurship", value: "用用户反馈检验问题是否真实、原型是否有用", constraint: "目标用户、团队交付能力和试验范围", task: "访谈三位潜在使用者，做一个能体验的最小原型", proof: "记录一次实际使用及改版前后的反馈差异" },
  { cue: /苏州|园区|长三角|本地|留苏/, name: "苏州发展", category: "求职与地域", policy: "all_advancement", value: "借学校与园区、高新区的连接积累行业实践", constraint: "目标产业在本地的团队分布、通勤和实习窗口", task: "各选一个园区与高新区团队，对照公开岗位和项目方向", proof: "画一张包含团队位置、岗位要求和下一步联系渠道的对照图" },
];

function identify(option: string) {
  return topics.filter(({ cue }) => cue.test(option)).sort((a, b) =>
    (b.cue.exec(option)?.[0].length ?? 0) - (a.cue.exec(option)?.[0].length ?? 0))[0];
}

export function validateCustomOptions(a: string, b: string, majorNames?: ReadonlySet<string>, confirmed = false):
  { options: [string, string] } | { error: string; confirm?: true } {
  const options: [string, string] = [a.normalize("NFKC").trim(), b.normalize("NFKC").trim()];
  const errors = options.flatMap((option, index) => {
    const label = index === 0 ? "选项 A" : "选项 B";
    const clean = safeStudentText(option, majorNames);
    if (/\[相关内容已隐藏\]/.test(clean)) return [label + "含有商业报酬，请改用不含金额的学途描述。"];
    if (/\[已脱敏[^\]]*\]/.test(clean)) return [label + "含有疑似姓名、学号或联系方式，请改用匿名描述。"];
    if (new RegExp(String.raw`^(?:[\s\p{P}\p{S}]*|(?:选项\s*[ab12一二]?|待定|占位符|待填写|未填写|暂未填写|待补充|暂无|无|示例|placeholder|n/?a|tbd|null|none|xxx)[\s\p{P}]*)$`, "iu").test(option)) {
      return [label + "需要填写具体的学途选择。"];
    }
    return [];
  });
  if (errors.length) return { error: errors.join(" ") };
  if (searchKey(options[0]) === searchKey(options[1])) return { error: "两个选项相同，请输入不同的学途选择。" };
  if (!confirmed && options.some((option) => !identify(option) && !majorNames?.has(option))) {
    return { error: "请确认自定义选项描述的是学业或职业路径，且已去除个人信息。", confirm: true };
  }
  return { options };
}

export function buildCustomDebate(a: string, b: string, grade: number, major: string): CrossroadsDebateData {
  const first = identify(a);
  const second = identify(b);
  const detail = (option: string, topic?: Topic) => ({
    option, name: topic?.name ?? option,
    value: topic?.value ?? "验证这个选择能否带来你重视的成果",
    constraint: topic?.constraint ?? "实际参与条件、每周投入和是否有能提供反馈的人",
    task: topic?.task ?? "找到一个真实参与实例并完成其中一个最小任务",
    proof: topic?.proof ?? "留下产出、耗时和一条来自实际体验的反馈",
  });
  const A = detail(a, first);
  const B = detail(b, second);
  const gradeEvidence = grade <= 2 ? "在本学期留出不影响核心课的连续两周" : "先留出毕业与申请节点所需的固定时段";
  const hash = Array.from(a + "\0" + b).reduce((value, letter) => Math.imul(value, 31) + letter.codePointAt(0)! | 0, 0);
  const round = (round_no: number, round_title: string, claimA: string, evidenceA: string, claimB: string, evidenceB: string) => ({
    round_no, round_title, point_a: { id: "a_" + round_no, claim: claimA, evidence: evidenceA },
    point_b: { id: "b_" + round_no, claim: claimB, evidence: evidenceB },
  });
  const matrix = [
    { dimension: "优先验证的成果", prefer_a: A.value, prefer_b: B.value },
    { dimension: "现实准入门槛", prefer_a: A.constraint, prefer_b: B.constraint },
    { dimension: "既有积累可复用", prefer_a: "已有能支持" + a + "的课程或作品", prefer_b: "已有能支持" + b + "的课程或作品" },
    { dimension: "反馈与退出条件", prefer_a: A.proof, prefer_b: B.proof },
  ];
  return {
    debate_id: "custom_" + (hash >>> 0).toString(36), title: a + " vs " + b, option_a: a, option_b: b,
    category: first?.category ?? second?.category ?? "求职与地域",
    hook_question: major + "同学，两条路各只有两周试错时间，你最想先拿到哪份证据？",
    debater_a: { name: "A 方 · " + A.name + "实践派", stance: A.value },
    debater_b: { name: "B 方 · " + B.name + "验证派", stance: B.value },
    rounds: [
      round(1, "开篇立论", A.value, A.task, B.value, B.task),
      round(2, "尖锐质询", "选「" + b + "」之前，如何核实它的门槛？", B.constraint,
        "选「" + a + "」之前，如何核实它的门槛？", A.constraint),
      round(3, "终极底线拷问", "保留「" + a + "」至少需要一项可回看的证据", gradeEvidence + "，" + A.proof,
        "保留「" + b + "」也需要一次可验证的试做", gradeEvidence + "，" + B.proof),
    ],
    weight_axes: matrix.map((item, index) => ({
      axis_id: "axis_" + index, label: item.dimension, low_label: index % 2 ? a : b,
      high_label: index % 2 ? b : a, favors_when_high: index % 2 ? "b" : "a",
    })),
    senior_stories: {
      chose_a: { persona: a + " · 路线复盘练习", story: "想象已经选择这条路线。第一周先" + A.task + "。", takeaway: A.proof },
      chose_b: { persona: b + " · 路线复盘练习", story: "想象已经选择这条路线。第一周先" + B.task + "。", takeaway: B.proof },
      pitfall_warning: "两边都设定一个能在十四天内交付的结果，再比较持续投入的可行性。",
    },
    experiment_checklist: [
      { phase: "Day 1–3", task: "核对 A 的" + A.constraint + "，以及 B 的" + B.constraint, criterion: "每条路线各记录一条来源和一个待核实条件" },
      { phase: "Day 4–7", task: A.task, criterion: A.proof },
      { phase: "Day 8–14", task: B.task + "，并对照第一轮产出", criterion: B.proof + "，为两条路线各写下一步和退出条件" },
    ],
    pro_a: [A.value], cost_a_and_pro_b: [A.constraint, B.value],
    decision_matrix: matrix, two_week_experiment: "在相近的时间预算下分别完成 A、B 的最小任务，再比较证据与持续意愿。",
    related_policy_tabs: Array.from(new Set([first?.policy, second?.policy].filter((tab): tab is PolicyTab => Boolean(tab)))),
  };
}
