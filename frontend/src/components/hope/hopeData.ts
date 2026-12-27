export function assetUrl(path: string) {
  const prefix = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  return `${prefix}${path}`;
}

export interface ManifestoBeat {
  lead: string;
  hero: string;
  author: string;
  accent: "gold" | "crimson" | "jade";
}

export interface ManifestoChapter {
  id: string;
  title: string;
  tag: string;
  bgm_id: "clash_defiant" | "volatile_reaction" | "hero_down";
  hook: string;
  beats: ManifestoBeat[];
}

export interface Luminary {
  id: string;
  name: string;
  era: string;
  field: string;
  suda_connection: string;
  defining_moment: string;
  takeaway_for_students: string;
  quote: string;
  source_url: string;
}

export interface SparkQuote {
  id: string;
  category: string;
  text: string;
  author: string;
  context: string;
  action_spark: string;
}

export interface AnxietyCounter {
  id: string;
  keywords: string[];
  ember_verdict: string;
  response: string;
  next_micro_step: string;
}

export interface HopeLibrary {
  manifesto_chapters: ManifestoChapter[];
  suda_luminaries: Luminary[];
  spark_quotes: SparkQuote[];
  anxiety_counters: AnxietyCounter[];
}

export const BGM_TRACKS: Record<
  "clash_defiant" | "volatile_reaction" | "hero_down",
  { label: string; src: string }
> = {
  clash_defiant: { label: "战歌 · 破阵出征 (Clash Defiant)", src: "/hope/bgm/clash_defiant.mp3" },
  volatile_reaction: { label: "战歌 · 逆风绝杀 (Volatile Reaction)", src: "/hope/bgm/volatile_reaction.mp3" },
  hero_down: { label: "战歌 · 孤勇守望 (Hero Down)", src: "/hope/bgm/hero_down.mp3" },
};

export const QUOTE_CATEGORIES: Record<string, string> = {
  all: "全部强心签",
  kaoyan_baoyan: "考研保研",
  reverse_destiny: "逆风翻盘",
  science_craft: "硬核科研",
  dongwu_spirit: "百年东吴",
  anti_anxiety: "粉碎内耗",
};

export const QUICK_ANXIETIES = [
  "绩点差一点，怕保研卡线无缘理想院校",
  "数学专业课错题一大堆，考研真的能上岸吗",
  "感觉自己很平庸没天赋，大佬们都太卷了",
  "大一大二还没进课题组也没拿奖，好迷茫",
  "总是忍不住刷手机拖延，学完又觉得没效率",
];

export const FALLBACK_LIBRARY: HopeLibrary = {
  manifesto_chapters: [
    {
      id: "fuyao",
      title: "《扶摇 · 致保研考研人》",
      tag: "保研考研破局",
      bgm_id: "clash_defiant",
      hook: "你以为熬的是真题与排名，其实你正在把平凡的二十岁，锻成能托举半生的骨架。",
      beats: [
        { lead: "榜单从来不是天书", hero: "把焦虑撕碎折进每一道错题里", author: "东吴学途参谋 · 燃志殿", accent: "gold" },
        { lead: "保研卡线、考研压分", hero: "只要钟声未响终局就仍可改写", author: "东吴学途参谋 · 燃志殿", accent: "crimson" },
        { lead: "从炳麟图书馆到天赐庄钟楼", hero: "每一盏亮着的灯都在替你作证", author: "致苏大冲刺学子", accent: "jade" },
      ],
    },
  ],
  suda_luminaries: [],
  spark_quotes: [
    {
      id: "fallback_1",
      category: "dongwu_spirit",
      text: "养天地正气，法古今完人。",
      author: "苏州大学校训",
      context: "1929年正式确立，源自孙中山先生墨宝与东吴全人教育传统。",
      action_spark: "合上分心标签页，用接下来的 25 分钟攻克今天最难的那一项任务。",
    },
  ],
  anxiety_counters: [
    {
      id: "fallback_c",
      keywords: [],
      ember_verdict: "杂念已化作东吴金秋余烬",
      response: "真正拖垮你的从来不是难题本身，而是在起跑线前反复内耗的恐惧。把注意力收回当下这一小时，你每多解一题，命运的天平就向你倾斜一分。",
      next_micro_step: "立刻拿出纸笔写下今天唯一必须完成的 1 件核心任务，打开 25 分钟倒计时开始推进。",
    },
  ],
};

export function getUpcomingCampaigns() {
  const now = new Date();
  const y = now.getFullYear();
  function nextDate(month: number, day: number) {
    let target = new Date(y, month - 1, day, 8, 30, 0);
    if (target.getTime() <= now.getTime() + 86400_000) {
      target = new Date(y + 1, month - 1, day, 8, 30, 0);
    }
    return target;
  }
  const kaoyan = nextDate(12, 20);
  const camp = nextDate(6, 15);
  const tuimian = nextDate(9, 20);
  const contest = nextDate(4, 18);
  return [
    { id: "kaoyan", label: `${kaoyan.getFullYear()} 考研初试`, date: kaoyan.toISOString().slice(0, 10) },
    { id: "camp", label: `${camp.getFullYear()} 保研夏令营`, date: camp.toISOString().slice(0, 10) },
    { id: "tuimian", label: `${tuimian.getFullYear()} 推免终审`, date: tuimian.toISOString().slice(0, 10) },
    { id: "contest", label: `${contest.getFullYear()} T0 国赛省赛`, date: contest.toISOString().slice(0, 10) },
  ];
}

export function safeHttpUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}
