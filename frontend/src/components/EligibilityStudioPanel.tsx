"use client";

import { useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { safeCopyText } from "@/lib/core/browserSafety";
import type { TransferRules } from "@/types/api";
import { grades, httpUrl, safeStudentText, undergraduateYears, useRemote, type Profile } from "@/lib/workspace";
import type { ResourceTarget } from "@/types/navigation";

const numericEligibility = [
  ["rank", "学业成绩排名百分比", 1, 100],
  ["comprehensive", "综合测评排名百分比", 1, 100],
  ["credits", "上学年已修学分", 0, Number.MAX_VALUE],
  ["hours", "累计认证志愿时长（小时）", 0, Number.MAX_VALUE],
  ["cet4", "英语四级成绩", 0, 710],
  ["cet6", "英语六级成绩", 0, 710],
  ["progress", "已取得毕业要求学分比例（%）", 0, 100],
] as const;

const eligibilityOptions = {
  moral: ["德育测评等级", "A", "B+", "B", "C及以下"],
  fitness: ["体育课程与体测", "达标（含已办免测）", "未达标或免测未办"],
  hardship: ["当年家庭经济困难认定", "无", "一般困难", "困难", "特别困难"],
  service: ["全日制在校退役士兵", "是", "否"],
  enrolled: ["全日制在籍在校，符合项目对象要求", "是", "否"],
  cleanRecord: ["无未解除处分、违纪或学术不端", "是", "否"],
  onSchedule: ["未延长学年", "是", "否"],
  noFailures: ["上一学年无不及格课程", "是", "否"],
  allPassed: ["已修课程全部合格（含重修）", "是", "否"],
  gradeMinimums: ["课程成绩达到校奖最低等级与绩点", "是", "否"],
  achievements: ["科研、竞赛或大创成果经认可", "是", "否"],
  exceptional: ["破格申报的突出表现与证明经学院确认", "是", "否"],
  combinedAward: ["具备综合奖要求的校设奖项组合", "是", "否"],
  requiredCourses: ["修完前三学年必修课（五年制前四学年）", "是", "否"],
  postgradLanguage: ["外语水平符合学院当年推免要求", "是", "否"],
} as const;

const localRules = {
  national: "国奖补充评审条件（含志愿等）",
  encouragement: "国励成绩、综测和德育等条件",
  study: "学习优秀奖 GPA 排名与学科要求",
  comprehensiveAward: "综合奖 GPA 排名、体育等级等条件",
  innovation: "双创奖成果等级、GPA 排名等条件",
  regular: "普通推免专业 GPA 排名与选拔条件",
  teaching: "研支团政治素质、志愿、体检及招募条件",
} as const;

type NumericKey = typeof numericEligibility[number][0];
type EligibilityInput = Partial<Record<NumericKey | keyof typeof eligibilityOptions | keyof typeof localRules, string>>;
type Gate = "met" | "unmet" | "unknown";
type Requirement = readonly [label: string, state: Gate];
const gate = (value: boolean | undefined): Gate => value === undefined ? "unknown" : value ? "met" : "unmet";
const satisfied = (check: { status: string }) => check.status === "高度匹配";

export function evaluateEligibility(input: EligibilityInput, grade: number, duration?: number) {
  const numeric = (key: NumericKey) => {
    const value = input[key];
    const [, , min, max] = numericEligibility.find(([field]) => field === key)!;
    const parsed = Number(value);
    return value?.trim() && Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
  };
  const numberCheck = (key: NumericKey, label: string, test: (value: number) => boolean): Requirement => {
    const value = numeric(key);
    return [label, gate(value === undefined ? undefined : test(value))];
  };
  const option = (key: keyof typeof eligibilityOptions, accepted = ["是"]): Requirement =>
    [eligibilityOptions[key][0], gate(input[key] ? accepted.includes(input[key]) : undefined)];
  const local = (key: keyof typeof localRules): Requirement =>
    [localRules[key], gate(input[key] ? input[key] === "是" : undefined)];
  const upperYear: Requirement = ["大二及以上", gate(grade >= 2)];
  const rank = numeric("rank");
  const comprehensive = numeric("comprehensive");
  const worst = Math.max(rank ?? 0, comprehensive ?? 0);
  const nationalRanks: Requirement[] = [
    numberCheck("rank", "学业成绩排名前30%以内", (value) => value <= 30),
    numberCheck("comprehensive", "综合测评排名前30%以内", (value) => value <= 30),
  ];
  if (worst > 10 && worst <= 30) nationalRanks.push(option("exceptional"));
  const base: Requirement[] = [option("enrolled"), upperYear, option("noFailures"), option("cleanRecord"),
    numberCheck("credits", "上学年已修至少30学分", (value) => value >= 30), option("moral", ["A", "B+", "B"]),
    option("fitness", ["达标（含已办免测）"]), numberCheck("hours", "累计认证志愿至少36小时", (value) => value >= 36)];
  const school: Requirement[] = [...base, option("onSchedule"), option("gradeMinimums")];
  const hardship = option("hardship", ["一般困难", "困难", "特别困难"]);
  const veteran = option("service");
  const aidStatus: Gate = hardship[1] === "met" || veteran[1] === "met" ? "met"
    : hardship[1] === "unmet" && veteran[1] === "unmet" ? "unmet" : "unknown";
  const postgrad: Requirement[] = [
    option("enrolled"), ["应届本科毕业年级", gate(duration === undefined ? undefined : grade >= undergraduateYears(duration))],
    option("cleanRecord"), option("allPassed"),
    numberCheck("progress", "已取得毕业要求总学分的75%", (value) => value >= 75), option("requiredCourses"), option("postgradLanguage"),
  ];
  const award: ResourceTarget = { view: "awards_academies", id: "scholarships" };
  const financial: ResourceTarget = { view: "awards_academies", id: "financial_aid" };
  const graduate: ResourceTarget = { view: "grad_paths", id: "postgrad_recommendation" };
  const card = (title: string, target: ResourceTarget, checks: Requirement[], note?: string) => {
    const unknown = checks.filter(([, state]) => state === "unknown").map(([label]) => label);
    const unmet = checks.filter(([, state]) => state === "unmet").map(([label]) => label);
    return { title, target, unknown, unmet, note, status: unmet.length ? "暂不满足" : unknown.length ? "待核实前提" : "高度匹配" };
  };
  return [
    card("国家奖学金 · 10000元/年", award, [...base, ...nationalRanks, local("national")],
      "常规须双排名均在前10%。双排名均在前30%时可凭经确认的突出表现申请破格。"),
    card("国家励志奖学金 · 6000元/年", financial, [...base, hardship, local("encouragement")]),
    card("国家助学金 · 平均3700元/年", financial, [option("enrolled"), [
      aidStatus === "unknown" ? [hardship, veteran].filter(([, state]) => state === "unknown").map(([label]) => label).join("或") :
        "当年家庭经济困难认定或全日制在校退役士兵身份", aidStatus]]),
    card("苏大学习优秀奖", award, [...school, local("study")]),
    card("苏大综合奖", award, [...school, option("combinedAward"), local("comprehensiveAward")]),
    card("苏大双创奖", award, [...school, option("achievements"), local("innovation")]),
    card("普通推免", graduate, [...postgrad, local("regular")],
      "外语认可项目与成绩门槛由学院细化。请对照四六级或其他认可成绩和学院要求。"),
    card("研究生支教团", graduate, [...postgrad, local("teaching")],
      "专项招募由校团委按当年通知审核。"),
  ];
}


const tracks = [
  ["aid", "奖学金与困难资助组合测算"], ["graduate", "保研推免与研支团竞争力诊断"],
  ["service", "征兵入伍与退役优待专测"], ["public", "江苏名校优生选调 & 校内转专业快测"],
] as const;
const aidTarget: ResourceTarget = { view: "awards_academies", id: "financial_aid" };
const awardTarget: ResourceTarget = { view: "awards_academies", id: "scholarships" };
const graduateTarget: ResourceTarget = { view: "grad_paths", id: "postgrad_recommendation" };
const militaryTarget: ResourceTarget = { view: "public_party", id: "military_service" };
const publicTarget: ResourceTarget = { view: "public_party", id: "xuandiao" };
const transferTarget: ResourceTarget = { view: "awards_academies", id: "all_advancement", sectionId: "campus_elevation_and_selection" };
const serviceGoals = ["退役复学转专业", "考公定向", "学费补偿减免"];
const militaryRoutes = ["待选择", "士兵专项考研", "普通考研加10分"];
const awardRule = "国家奖学金（10,000元/年）与国家励志奖学金（6,000元/年）同学年互斥不可兼得";
const militaryRule = "退役大学生士兵专项硕士计划与普通计划初试加 10 分互斥，报考时只能二选一";
const yuan = (amount: number) => amount.toLocaleString("zh-CN") + " 元";
type Check = { label: string; met?: boolean; detail: string };
const stateLabel = (met?: boolean) => met === true ? "已满足" : met === false ? "暂不满足" : "待核实";
const evaluatedCheck = (result: ReturnType<typeof evaluateEligibility>[number]): Check => ({
  label: result.title,
  met: result.status === "待核实前提" ? undefined : satisfied(result),
  detail: [result.unmet.length ? "待补齐 · " + result.unmet.join("、") : "",
    result.unknown.length ? "待核实 · " + result.unknown.join("、") : "", result.note].filter(Boolean).join("。") ||
    "已确认全部评估条件，请按当年通知办理。",
});
const yesNo = ["待核实", "是", "否"];
const grantTiers: Record<string, number> = { 一般困难: 2800, 困难: 3600, 特别困难: 4500 };

export function aidCombination(input: EligibilityInput, grade: number, evaluated = evaluateEligibility(input, grade)) {
  const [national, encouragement, grant] = evaluated.map(satisfied);
  const awardAmount = national ? 10000 : encouragement ? 6000 : 0;
  const grantAmount = !grant ? 0 : input.service === "是" && input.hardship !== "特别困难" ? 3700 : (grantTiers[input.hardship ?? ""] ?? 0);
  return {
    awardAmount, grantAmount, total: awardAmount + grantAmount,
    labels: [national ? "国家奖学金" : encouragement ? "国家励志奖学金" : "",
      grant ? "国家助学金（" + yuan(grantAmount) + "/年）" : ""].filter(Boolean),
  };
}

export function postgraduateVerdict(grade: number, years: number, rank: number | undefined, regular: Check) {
  if (grade < years) return "按专业排名积累学业与科研材料，提前准备夏令营与考研";
  if (regular.met !== true) return regular.met === false ? "暂不满足普通推免硬性条件" : "待核实普通推免硬性条件";
  if (rank === undefined) return "填写专业排名后查看策略";
  if (rank <= 15) return "稳冲推免与夏令营";
  return rank <= 35 ? "保研边缘，建议并行准备考研" : "建议同步准备考研或就业";
}

export function evaluateTransfer(value: string, prerequisite: string, assessed: string, grade: number, rules?: TransferRules | null) {
  const gpa = value.trim() ? Number(value) : undefined;
  const requirement = rules?.gpa_requirement;
  const assessment = rules?.assessment_method;
  const ruleText = requirement?.normalize("NFKC") ?? "";
  const published = ruleText.match(/(?:GPA|平均(?:学分)?绩点)\s*(?:>=|≥|不低于|至少)\s*([0-4](?:\.\d+)?)/i);
  const minimum = published ? Number(published[1]) : /全部应修课程成绩合格/.test(ruleText) ? 1 : undefined;
  const error = gpa === undefined ? undefined : !Number.isFinite(gpa) || gpa < 0 || gpa > 4 ? "GPA 请输入 0.00–4.00。"
    : minimum !== undefined && gpa < minimum ? "GPA 低于目标专业规则的最低条件 " + minimum.toFixed(2) + "。" : undefined;
  const met = error || grade > 2 || prerequisite === "否" || assessed === "否" ? false
    : gpa !== undefined && prerequisite === "是" && assessed === "是" && minimum !== undefined &&
      assessment && !assessment.includes("未检索到") ? true : undefined;
  const detail = [grade > 2 && "普通校内转专业申请限前两学年。", requirement, assessment,
    met && "已满足本次核对的 GPA、课程与考核条件，录取结果以当年遴选为准。"].filter(Boolean).join(" ");
  return { error, met, detail: detail || "选择目标专业后核对本学年接收条件、先修课程与考核办法。" };
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return <label className="v8-check"><input type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} />{label}</label>;
}

function Select({ label, value, options, onChange }: { label: string; value: string; options: readonly string[]; onChange: (value: string) => void }) {
  return <label className="v8-field">{label}<select className="studio-input" value={value} onChange={(event) => onChange(event.target.value)}>
    {options.map((option) => <option key={option}>{option}</option>)}
  </select></label>;
}

function Range({ label, value, onChange, minimum = 1 }: { label: string; value?: number; minimum?: number; onChange: (value: number) => void }) {
  return <label className="v8-field v8-action"><span className="flex flex-wrap justify-between gap-2">{label}
    <strong className="text-lake tabular-nums">{value === undefined ? "待填写" : value + "%"}</strong></span>
    <input type="range" className="w-full accent-lake" value={value ?? 50} min={minimum} max={100}
      aria-valuetext={value === undefined ? "待填写" : value + "%"} onChange={(event) => onChange(Number(event.target.value))}
      onPointerUp={(event) => { if (value === undefined) onChange(Number(event.currentTarget.value)); }} />
  </label>;
}

function CheckCards({ checks }: { checks: Check[] }) {
  return <ul className="grid gap-2 sm:grid-cols-2" aria-live="polite">{checks.map(({ label, met, detail }) =>
    <li className="v8-action space-y-1" key={label}>
      <span className={"studio-tag studio-tag-" + (met === true ? "pine" : met === false ? "dongwu" : "ginkgo")}>
        {stateLabel(met)}</span>
      <h4 className="font-semibold">{label}</h4><p className="text-ink-secondary">{detail}</p>
    </li>)}</ul>;
}

function Controls({ label, children }: { label: string; children: ReactNode }) {
  return <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
    <legend className="section-title mb-3">{label}</legend>{children}
  </fieldset>;
}

export function EligibilityStudioPanel({ profile, majorName, duration, creditProgress, onOpen }: {
  profile: Profile; majorName: string; duration?: number; creditProgress?: number; onOpen: (target: ResourceTarget) => void;
}) {
  const [track, setTrack] = useState<typeof tracks[number][0]>("aid");
  const [aid, setAid] = useState<EligibilityInput>({});
  const aidField = (key: keyof EligibilityInput, value: string) => setAid((prior) => ({ ...prior, [key]: value }));
  const [graduate, setGraduate] = useState<EligibilityInput>({});
  const [gradGrade, setGradGrade] = useState(profile.grade);
  const years = undergraduateYears(duration);
  const gradField = (key: keyof EligibilityInput, value: string) => setGraduate((prior) => ({ ...prior, [key]: value }));
  const [service, setService] = useState({ stage: profile.grade >= years ? "应届毕业生" : "普通全日制在校生",
    goals: [] as string[], route: militaryRoutes[0], medical: false, political: false });
  const [publicTrack, setPublicTrack] = useState({ party: "待核实", cadre: false, rank: false, award: false,
    prerequisite: "待核实", assessed: "待核实", target: "", gpa: "" });
  const [copyStatus, setCopyStatus] = useState("");

  const aidResults = evaluateEligibility(aid, profile.grade);
  const combo = aidCombination(aid, profile.grade, aidResults);
  const aidChecks = aidResults.slice(0, 6).map(evaluatedCheck);
  aidChecks[2].label = combo.grantAmount ? "国家助学金 · " + yuan(combo.grantAmount) + "/年" : "国家助学金";
  const selectedAidChecks = aidChecks.filter((_, index) => !(combo.awardAmount === 10000 && index === 1 && satisfied(aidResults[1])));
  const progress = graduate.progress ? Number(graduate.progress) : creditProgress === undefined ? undefined
    : Math.min(100, Math.round(creditProgress));
  const gradResults = evaluateEligibility({ ...graduate, progress: progress?.toString() }, gradGrade, years).slice(6);
  const gradChecks = gradResults.map(evaluatedCheck);
  const finalYear = gradGrade >= years;
  const gradStage = finalYear ? "大四/大五正式资格评估" : (years === 5 ? "大一–大四蓄力参考" : "大一–大三蓄力参考");
  const verdict = postgraduateVerdict(gradGrade, years, graduate.rank ? Number(graduate.rank) : undefined, gradChecks[0]);

  const targetMajors = useRemote("diagnostic-transfer-majors", api.listMajors, track === "public");
  const targetPlan = useRemote("diagnostic-transfer:" + publicTrack.target, () => api.getMajorPlan(publicTrack.target),
    track === "public" && Boolean(publicTrack.target));
  const transfer = evaluateTransfer(publicTrack.gpa, publicTrack.prerequisite, publicTrack.assessed, profile.grade, targetPlan.data?.transfer_rules);
  const source = httpUrl(targetPlan.data?.college_url || targetPlan.data?.source_url);

  const timing = service.stage === "应届毕业生" ? "比较毕业当年春秋两季公告，先确认毕业证明取得时间与报名截止。"
    : service.stage === "大学新生" ? "先办保留入学资格，按对应年度新生报名节点核对。"
    : service.goals.includes(serviceGoals[0]) ? "若把退役复学转专业放在首位，先核对在校生入伍后的学籍保留和返校申请时点。"
    : "先对照本学期课程和春秋报名节点，向学校核对保留学籍、复学学期和毕业进度。";
  const serviceChecks: Check[] = [
    { label: "视力与体检自检", met: service.medical || undefined, detail: "以应征地当年体检标准和正式结论为准。" },
    { label: "政治考核自检", met: service.political || undefined, detail: "向学校兵役工作部门核对资料及正式政考程序。" },
  ];
  const goalActions = ["在校阶段办理学籍保留，返校前核对目标专业与考核窗口。",
    "在定向职位表核对户籍、学历、服役经历及专业条件。",
    "准备入伍或退役证明、学费缴费记录及贷款合同。"];
  const publicChecks: Check[] = [
    { label: "中共党员（含预备党员）", met: publicTrack.party === "待核实" ? undefined : ["中共预备党员", "中共正式党员"].includes(publicTrack.party),
      detail: "关注报名时点，按所在党支部流程完成培养和考察。" },
    { label: "符合公告的学生干部任职满 1 学年", met: publicTrack.cadre, detail: "留存班委、党团委员或院系学生会合规岗位的任职起止证明。" },
    { label: "学业成绩班级前 50%", met: publicTrack.rank, detail: "请学院核对必修课成绩与班级排名口径。" },
    { label: "符合公告的校级及以上综合表彰", met: publicTrack.award, detail: "核查本年度岗位是否有奖项层级放宽，并保留正式证书。" },
    { label: "校内转专业 · 目标专业资格核对", met: transfer.met, detail: transfer.detail },
  ];
  const jump = (target: ResourceTarget, label: string) => <button type="button" className="text-link text-sm" onClick={() => onOpen(target)}>{label} →</button>;

  async function copy() {
    const groupChecks = [selectedAidChecks, gradChecks, serviceChecks, publicChecks];
    const notes = [
      [awardRule, "已确认的奖助学金组合 · " + (combo.labels.join(" + ") || "待核实") + " · " + yuan(combo.total) + "/年"],
      [gradStage, verdict],
      [militaryRule, "首选考研路径 · " + service.route, timing, ...service.goals.map((goal) => goal + " · " + goalActions[serviceGoals.indexOf(goal)])],
      [],
    ];
    const text = ["我的四轨资格诊断与缺口清单", majorName + " · " + grades[profile.grade - 1],
      ...tracks.flatMap(([, label], index) => [label, ...groupChecks[index].map(({ label: item, met, detail }) =>
        stateLabel(met) + " · " + item + " · " + detail), ...notes[index]])].join("\n");
    const sanitized = text.split("\n").map((line) => [awardRule, militaryRule].includes(line) ? line : safeStudentText(line, undefined, true)).join("\n");
    if (await safeCopyText(sanitized)) {
      setCopyStatus("已复制四轨诊断与缺口清单");
    } else {
      setCopyStatus("剪贴板暂不可用，请重试。");
    }
  }

  return <section className="studio-panel policy-editorial v8-panel space-y-5">
    <header className="space-y-2"><h2 className="v8-headline">四轨智能资格诊断舱</h2>
      <p className="text-sm text-ink-secondary">{majorName} · {grades[profile.grade - 1]}{creditProgress !== undefined && " · 已修毕业学分 " + Math.min(100, creditProgress).toFixed(0) + "%"}</p></header>
    <nav className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label="诊断方向">{tracks.map(([id, label]) =>
      <button key={id} type="button" className="filter-chip justify-start text-left" aria-pressed={track === id}
        onClick={() => setTrack(id)}>{label}</button>)}</nav>

    {track === "aid" && <div className="space-y-4">
      <Controls label={tracks[0][1]}>
        <Range label="学业排名" value={aid.rank ? Number(aid.rank) : undefined} onChange={(value) => aidField("rank", String(value))} />
        <Range label="综测排名" value={aid.comprehensive ? Number(aid.comprehensive) : undefined} onChange={(value) => aidField("comprehensive", String(value))} />
        {numericEligibility.slice(2, 4).map(([key, label]) => <label className="v8-field" key={key}>{label}
          <input className="studio-input" type="number" min={0} step="any" value={aid[key] ?? ""}
            onChange={(event) => aidField(key, event.target.value)} /></label>)}
        {(["enrolled", "noFailures", "cleanRecord", "hardship", "service", "moral", "fitness", "onSchedule", "gradeMinimums"] as const)
          .map((key) => <Select key={key} label={eligibilityOptions[key][0]} value={aid[key] || "待核实"}
            options={["待核实", ...eligibilityOptions[key].slice(1)]} onChange={(value) => aidField(key, value === "待核实" ? "" : value)} />)}
      </Controls>
      <details className="v8-details rounded-panel border border-stone"><summary>学院补充条件</summary>
        <div className="grid gap-2 p-3 sm:grid-cols-3">
          {(["national", "encouragement", "study", "comprehensiveAward", "innovation", "exceptional", "combinedAward", "achievements"] as const)
            .map((key) => <Select key={key} label={key in localRules ? localRules[key as keyof typeof localRules] : eligibilityOptions[key as keyof typeof eligibilityOptions][0]}
              value={aid[key] || "待核实"} options={yesNo} onChange={(value) => aidField(key, value === "待核实" ? "" : value)} />)}
        </div>
      </details>
      <div className="v8-kpi" data-tone="pine" aria-live="polite">
        <h3 className="section-title">按已确认条件测算的可叠加组合</h3>
        <strong className="v8-metric">{yuan(combo.total)} / 年</strong>
        <p>{combo.labels.join(" + ") || "请先确认评审条件、困难认定或退役士兵身份。"}</p>
        <p>{awardRule}。国家助学金可与其中一项叠加。</p>
        <p>苏大 2026 年国家助学金为一般困难 2,800元/年、困难 3,600元/年、特别困难 4,500元/年。
          全日制在校退役士兵默认 3,700元/年，认定为特别困难时为 4,500元/年。</p>
        <p>全国平均标准示例为 9,700元/年（国励 6,000 元 + 全国平均国助 3,700 元）。</p>
      </div>
      <section className="studio-callout lake">
        <h3 className="section-title">需按合同还本付息 · 助学贷款额度</h3>
        <p>符合申请条件时可另行申请国家助学贷款，最高 20,000元/年，具体额度以审批为准。</p>
      </section>
      <CheckCards checks={aidChecks} />
      <div className="flex flex-wrap gap-4">{jump(aidTarget, "查看困难认定和兼得规则")}{jump(awardTarget, "查看校级和国家奖学金")}</div>
    </div>}

    {track === "graduate" && <div className="space-y-4">
      <Controls label={tracks[1][1]}>
        <Select label="年级" value={grades[gradGrade - 1]} options={grades.slice(0, years)}
          onChange={(value) => setGradGrade(grades.indexOf(value) + 1)} />
        <Range label="专业排名" value={graduate.rank ? Number(graduate.rank) : undefined} onChange={(value) => gradField("rank", String(value))} />
        <Range label="毕业总学分完成度" value={progress} minimum={0} onChange={(value) => gradField("progress", String(value))} />
        {(["enrolled", "cleanRecord", "allPassed", "requiredCourses", "postgradLanguage", "regular", "teaching"] as const)
          .map((key) => <Select key={key} label={key === "regular" || key === "teaching" ? localRules[key] : eligibilityOptions[key][0]}
            value={graduate[key] || "待核实"} options={yesNo} onChange={(value) => gradField(key, value === "待核实" ? "" : value)} />)}
      </Controls>
      <div className="studio-callout lake" aria-live="polite"><h3>{gradStage}</h3><strong>{verdict}</strong>
        <p>推免排名、外语和专项条件以当年学院及招募公告为准。</p></div>
      <CheckCards checks={gradChecks} />{jump(graduateTarget, "查看苏大推免与研支团政策")}
    </div>}

    {track === "service" && <div className="space-y-4">
      <Controls label={tracks[2][1]}>
        <Select label="学籍阶段" value={service.stage} options={["普通全日制在校生", "应届毕业生", "大学新生"]}
          onChange={(stage) => setService({ ...service, stage })} />
        <fieldset className="space-y-2 sm:row-span-3"><legend className="mb-2 text-sm font-semibold">核心诉求（可多选）</legend>
          {serviceGoals.map((goal) => <Toggle key={goal} label={goal} value={service.goals.includes(goal)} onChange={(checked) =>
            setService((prior) => ({ ...prior, goals: checked ? [...prior.goals, goal] : prior.goals.filter((item) => item !== goal) }))} />)}
        </fieldset>
        <Toggle label="已核对视力与体检条件" value={service.medical} onChange={(medical) => setService({ ...service, medical })} />
        <Toggle label="已核对政治考核条件" value={service.political} onChange={(political) => setService({ ...service, political })} />
      </Controls>
      <div className="studio-callout lake" aria-live="polite"><h3>入伍时点核对</h3><p>{timing}</p>
        {service.goals.map((goal) => <p key={goal}><strong>{goal}</strong> · {goalActions[serviceGoals.indexOf(goal)]}</p>)}</div>
      <CheckCards checks={serviceChecks} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {([["学费补偿代偿", "最高 20,000 元/年", "本专科政策上限，按实际学费或贷款核定。"],
          ["全日制退役士兵国助", "3,700 元/年", "返校或入学后按在校身份核对。"],
          ["一次性退役金", "4,500 元/服役年", "按自主就业安置及实际服役年限一次计发。"],
          ["退役复学转专业", "优先核对", "按当年校内办理规定和目标专业要求。"]] as const).map(([label, value, note]) =>
          <div className="v8-kpi" data-tone="pine" key={label}><h3>{label}</h3><strong className="text-lg text-pine">{value}</strong><p>{note}</p></div>)}
      </div>
      <section className="studio-callout crimson space-y-3"><h3>{militaryRule}</h3>
        <Select label="首选考研路径" value={service.route} options={militaryRoutes} onChange={(route) => setService({ ...service, route })} />
        <div className="grid gap-3 sm:grid-cols-2"><article className="v8-action bg-white"><h4 className="font-semibold">专项计划</h4>
          <p>先查招生单位是否开放目标专业和专项，再核对专项复试线。专项考生不享受初试加分。</p></article>
          <article className="v8-action bg-white"><h4 className="font-semibold">普通计划 +10 分</h4>
            <p>符合考研报考条件且在退役后三年内报考时，可按当年规定申请，并按普通计划参加竞争。</p></article></div>
      </section>
      {jump(militaryTarget, "查看春秋报名、资助和退役优待细则")}
    </div>}

    {track === "public" && <div className="space-y-4">
      <Controls label={tracks[3][1]}>
        <Select label="政治面貌与入党阶段" value={publicTrack.party} options={["待核实", "群众或共青团员", "已申请入党", "入党积极分子",
          "发展对象", "中共预备党员", "中共正式党员"]} onChange={(party) => setPublicTrack({ ...publicTrack, party })} />
        <Toggle label="符合口径的学生干部任职满 1 学年" value={publicTrack.cadre} onChange={(cadre) => setPublicTrack({ ...publicTrack, cadre })} />
        <Toggle label="学业成绩班级前 50%" value={publicTrack.rank} onChange={(rank) => setPublicTrack({ ...publicTrack, rank })} />
        <Toggle label="已有符合要求的校级及以上表彰" value={publicTrack.award} onChange={(award) => setPublicTrack({ ...publicTrack, award })} />
        <div className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
          <label className="v8-field">目标专业<select className="studio-input" value={publicTrack.target}
            onChange={(event) => setPublicTrack({ ...publicTrack, target: event.target.value, prerequisite: "待核实", assessed: "待核实" })}>
            <option value="">请选择</option>{targetMajors.data?.filter((major) => major.major_id !== profile.major)
              .map((major) => <option key={major.major_id} value={major.major_id}>{major.major_name}</option>)}
          </select></label>
          <label className="v8-field">拟达到的转专业 GPA<input className="studio-input" type="number" min={0} max={4} step="0.01"
            aria-invalid={Boolean(transfer.error)} aria-describedby={transfer.error ? "transfer-gpa-error" : undefined} value={publicTrack.gpa}
            onChange={(event) => setPublicTrack({ ...publicTrack, gpa: event.target.value })} />
            {transfer.error && <span id="transfer-gpa-error" className="text-dongwu" role="alert">{transfer.error}</span>}
          </label>
          <Select label="首次课程成绩与目标专业先修课均达标" value={publicTrack.prerequisite} options={yesNo}
            onChange={(prerequisite) => setPublicTrack({ ...publicTrack, prerequisite })} />
          <Select label="已核对并满足当学年目标专业考核条件" value={publicTrack.assessed} options={yesNo}
            onChange={(assessed) => setPublicTrack({ ...publicTrack, assessed })} />
          {(targetMajors.error || targetPlan.error) && <button type="button" className="text-link"
            onClick={targetMajors.error ? targetMajors.retry : targetPlan.retry}>加载专业规则失败，重试</button>}
          {source && <a className="text-link" href={source} target="_blank" rel="noreferrer">核对目标学院当学年公告</a>}
        </div>
      </Controls>
      {profile.grade <= 2 && <p className="studio-callout amber"><strong>本学期先启动</strong> ·
        {(publicChecks[0].met !== true ? "向党支部了解入党申请及培养安排。 " : "") +
          (!publicTrack.cadre ? "争取符合口径的班委或党团岗位，攒足一学年任职。 " : "") +
          (!publicTrack.rank ? "把必修课成绩拉到班级前 50%。 " : "") +
          (!publicTrack.award ? "对照校级综合表彰申报条件。 " : "")}
        按学期留存成绩、岗位和表彰证明。</p>}
      <CheckCards checks={publicChecks} />
      <div className="flex flex-wrap gap-4">{jump(publicTarget, "核对名校优生选调公告")}{jump(transferTarget, "核对苏大转专业要求")}</div>
    </div>}

    <footer className="flex flex-wrap items-center gap-3 border-t border-stone pt-4">
      <button type="button" className="studio-button" onClick={() => void copy()}>复制「我的四轨资格诊断与缺口清单」</button>
      <span className="text-sm text-pine" role="status">{copyStatus}</span>
    </footer>
  </section>;
}
