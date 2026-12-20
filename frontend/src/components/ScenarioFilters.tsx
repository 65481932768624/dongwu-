import type { DirectionItem, OutletItem } from "@/types/api";

const scenarios = [
  ["零代码友好", /文案|采编|语言|合规|法律|人力|行政|翻译|咨询|教育|运营|会计|政策/i],
  ["体制国企稳健", /体制|国企|央企|公考|公务员|国考|省考|选调|事业单位|公共服务|公共管理|公办/i],
  ["硬件动手", /硬件|电路|传感器|嵌入式|单片机|机器人|光电|焊接|机械|装配|仿真|FPGA|STM32/i],
  ["科研探索", /科研|论文|实验|文献|研究|算法|仿真|统计推断/i],
  ["创意与表达", /设计|创意|视觉|表达|传媒|故事|写作|交互|传播|绘画|产品策划/i],
  ["适合大一入门", /大一|入门|零基础|初学|起步|新手|基础练习|小作品/i],
] as const;

export function matchesScenario(scenario: string, row: DirectionItem | OutletItem) {
  const pattern = scenarios.find(([label]) => label === scenario)?.[1];
  if (!pattern) return true;
  const text = "outlet_id" in row
    ? [row.title, row.category, row.industry_sector, row.role_summary, ...row.must_have_skills, ...row.typical_employers]
    : [row.name, row.domain_group, row.tagline, row.summary, row.suitable_for, ...row.recommended_skills, ...row.what_to_do];
  if (scenario === "适合大一入门" && "outlet_id" in row) text.push(row.learning_roadmap[0]?.focus ?? "");
  return pattern.test(text.join(" ")) && (scenario !== "零代码友好" ||
    !/编程|Python|Java|软件开发|编写代码|代码实现|C\+\+/i.test(("outlet_id" in row ? row.must_have_skills : row.recommended_skills).join(" ")));
}

export function ScenarioFilters({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <div className="flex flex-wrap gap-2" role="group" aria-label="场景化速筛">
    {["", ...scenarios.map(([label]) => label)].map((label) => <button key={label} className="filter-chip"
      type="button" aria-pressed={value === label} onClick={() => onChange(label)}>{label || "全部"}</button>)}
  </div>;
}
