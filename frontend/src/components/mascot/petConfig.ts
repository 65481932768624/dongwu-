import type { RigAction } from "./rigData";

export function petAssetUrl(path: string) {
  const prefix = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  return `${prefix}${path}`;
}

export type PetAction = Exclude<RigAction, "drag" | "fling">;
export type PetSizeKey = "sm" | "md" | "lg";

export const SIZE_SPECS: Record<PetSizeKey, { label: string; w: number; h: number; cw: number; ch: number }> = {
  sm: { label: "精致小", w: 126, h: 170, cw: 122, ch: 146 },
  md: { label: "标准中", w: 158, h: 210, cw: 154, ch: 184 },
  lg: { label: "霸屏大", w: 192, h: 252, cw: 188, ch: 224 },
};

export interface Particle {
  id: number;
  kind: "ginkgo" | "heart" | "spark" | "note";
  dx: number;
  dy: number;
  rot: number;
}

export const SPEECH_BY_ACTION: Record<RigAction, string[]> = {
  idle: [
    "直接点我头顶、腰间、小星灵或鞋尖都有不同手脚反应哦！点下方胶囊开 16 项菜单～",
    "按住我往旁边一甩松手试试？还能看我抛物线飞起来落地哦！",
    "天赐庄的钟声在等你上岸，今天也要和白金星穹苏小吴一起元气满满呀！",
  ],
  wave: [
    "哈喽东吴人！苏小吴挥挥广袖向你问好啦～点我身上各处都可以互动哦！",
    "嗨呀！白金东吴星穹守护灵报到～今天想规划哪条路线？",
  ],
  walk: [
    "哒哒哒～迈开长腿巡逻东吴校园，替你赶走摸鱼怪！",
    "甩甩广袖迈大步，沿着江南水巷散步思路更清晰哦～",
  ],
  chase: [
    "哇哈哈！鼠标别跑呀，苏小吴迈开大长腿追过来啦！",
    "捉到你的鼠标指针啦！快夸夸我，或者摸摸我的头～",
  ],
  drag: [
    "哇啊！被拎起来啦！高跟鞋离地啦双脚狂蹬中～放我下来嘛！",
    "诶诶诶！别甩太快，红金小星灵要飞走啦～",
  ],
  fling: [
    "哇啊啊啊——起飞啦！差点飞出天赐庄校门啦！！",
    "轻功滑翔稳稳落地！哼，下次再扔我就要罚你多刷两套题！",
  ],
  jump: [
    "嘿咻！接住这一把天赐庄的金秋银杏，好运加满！",
    "轻功跃起！祝你绩点飙升、竞赛拿奖、稳稳上岸！",
  ],
  spin: [
    "看我的 360° 东吴星穹旋转空翻！是不是超帅超优雅！",
    "腾空转圈圈～把所有烦恼和错题全部甩飞！",
  ],
  happy: [
    "嘿嘿，摸摸头好舒服呀！眯起眼睛把双倍星穹好运分给你！",
    "亲密度上升啦～今天也要一起把保研/考研/大厂 Offer 拿下！",
  ],
  poke: [
    "呀！好痒好痒～别戳苏小吴的礼裙腰间啦！",
    "呜哇！被偷袭啦～罚你今天多背 20 个单词或搞定一道算法题！",
  ],
  dance: [
    "哒哒哒～跳一支东吴星穹应援舞，祝你一战成硕、保研稳上岸！",
    "左右踏步扬起白纱广袖～学累了就看苏小吴给你打气吧！",
  ],
  eat: [
    "嚼嚼嚼～姑苏桂花糕配东吴清茶太香啦！能量回满 100%，亲密度 +5！",
    "谢谢投喂！吃饱饱的苏小吴帮你一起攻克高数、专业课与代码报错！",
  ],
  cast: [
    "以百年东吴之名——展开星穹守护法阵！祝你逢考必过、竞赛夺魁！",
    "星穹法阵全开！红金星灵听我号令，把你的专注力拉满！",
  ],
  study: [
    "捧卷自习模式已开启！25 分钟内发光古籍陪我们一起静心冲刺！",
    "嘘——苏小吴正在旁边翻书伴读，我们一起稳住节奏！",
  ],
  sleep: [
    "呼噜呼噜…小憩片刻，醒来继续元气战斗 Zzz…",
    "学累了也要记得劳逸结合呀…Zzz…",
  ],
};

export const FORTUNE_SLIPS = [
  "【上上签 · 扶摇直上】今日效率拉满，专业核心课与推免/考研重点一击即破！",
  "【大吉 · 银杏护体】数学/专业课难题迎刃而解，模考手感火热！",
  "【鸿运 · 东吴贵人】进组套磁或竞赛组队运极佳，大胆迈出第一步吧！",
  "【中吉 · 静水流深】适合啃硬骨头章节，安静深潜 25 分钟胜过焦躁一整天！",
  "【星火 · 逆风翻盘】每一个看似平凡的今天，都在悄悄拉大你与昨天的差距！",
  "【文曲 · 妙笔生花】论文文献、申论写作与代码架构灵感在线，快去落笔！",
];

export function playPentatonicChime(freq = 587.33) {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.005, now + 0.24);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.38);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.4);
    window.setTimeout(() => void ctx.close().catch(() => {}), 500);
  } catch {
    // Ignore blocked audio context.
  }
}

export const STORAGE_POS = "soopath-mascot-pos-v15";
export const STORAGE_BOND = "soopath-mascot-bond-v15";
export const EDGE_MARGIN = 10;
export const POMODORO_SECONDS = 25 * 60;

export function bondLevel(xp: number) {
  const lv = Math.min(10, Math.floor(xp / 20) + 1);
  const titles = ["初遇东吴", "银杏同游", "书院挚友", "星火搭档", "钟楼知己", "学途战友", "星穹守护", "金榜同袍", "东吴默契", "灵魂羁绊"];
  return { lv, title: titles[lv - 1], pct: lv >= 10 ? 100 : ((xp % 20) / 20) * 100 };
}

export function clampPos(x: number, y: number, w: number, h: number) {
  if (typeof window === "undefined") return { x, y };
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - w - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN, window.innerHeight - h - EDGE_MARGIN);
  return {
    x: Math.min(maxX, Math.max(EDGE_MARGIN, x)),
    y: Math.min(maxY, Math.max(EDGE_MARGIN, y)),
  };
}

export function composerPlacement(pos: { x: number; y: number }, spec: { w: number; h: number },
  viewportH: number, box?: DOMRect) {
  let y = pos.y;
  if (box && pos.x + spec.w > box.left && pos.x < box.right &&
      y + spec.h + 16 > box.top && y < box.bottom + 16) {
    const above = box.top >= spec.h + 24 || box.top > viewportH - box.bottom;
    y = above ? box.top - spec.h - 20 : box.bottom + 16;
  }
  const safeY = Math.max(0, Math.min(y, viewportH - spec.h));
  return { safeY, bubbleBelow: safeY < 115 };
}

export function formatClock(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
