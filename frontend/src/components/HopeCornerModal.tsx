"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Award,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Flame,
  Pause,
  Play,
  Quote,
  RefreshCw,
  ScrollText,
  Sparkles,
  Swords,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";

function assetUrl(path: string) {
  const prefix = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  return `${prefix}${path}`;
}

interface ManifestoBeat {
  lead: string;
  hero: string;
  author: string;
  accent: "gold" | "crimson" | "jade";
}

interface ManifestoChapter {
  id: string;
  title: string;
  tag: string;
  bgm_id: "clash_defiant" | "volatile_reaction" | "hero_down";
  hook: string;
  beats: ManifestoBeat[];
}

interface Luminary {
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

interface SparkQuote {
  id: string;
  category: string;
  text: string;
  author: string;
  context: string;
  action_spark: string;
}

interface AnxietyCounter {
  id: string;
  keywords: string[];
  ember_verdict: string;
  response: string;
  next_micro_step: string;
}

interface HopeLibrary {
  manifesto_chapters: ManifestoChapter[];
  suda_luminaries: Luminary[];
  spark_quotes: SparkQuote[];
  anxiety_counters: AnxietyCounter[];
}

const BGM_TRACKS: Record<
  "clash_defiant" | "volatile_reaction" | "hero_down",
  { label: string; src: string }
> = {
  clash_defiant: { label: "战歌 · 破阵出征 (Clash Defiant)", src: "/hope/bgm/clash_defiant.mp3" },
  volatile_reaction: { label: "战歌 · 逆风绝杀 (Volatile Reaction)", src: "/hope/bgm/volatile_reaction.mp3" },
  hero_down: { label: "战歌 · 孤勇守望 (Hero Down)", src: "/hope/bgm/hero_down.mp3" },
};

const QUOTE_CATEGORIES: Record<string, string> = {
  all: "全部强心签",
  kaoyan_baoyan: "考研保研",
  reverse_destiny: "逆风翻盘",
  science_craft: "硬核科研",
  dongwu_spirit: "百年东吴",
  anti_anxiety: "粉碎内耗",
};

const QUICK_ANXIETIES = [
  "绩点差一点，怕保研卡线无缘理想院校",
  "数学专业课错题一大堆，考研真的能上岸吗",
  "感觉自己很平庸没天赋，大佬们都太卷了",
  "大一大二还没进课题组也没拿奖，好迷茫",
  "总是忍不住刷手机拖延，学完又觉得没效率",
];

const FALLBACK_LIBRARY: HopeLibrary = {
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

function getUpcomingCampaigns() {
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

function playBellStrike(kind: "ignite" | "seal" | "burn") {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs = kind === "ignite" ? [146.83, 293.66, 440, 587.33] : kind === "seal" ? [220, 330, 659.25] : [196, 392];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? "sine" : "triangle";
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * (kind === "burn" ? 1.18 : 0.996), now + (kind === "ignite" ? 1.4 : 0.55));
      const peak = (kind === "ignite" ? 0.08 : 0.055) / (idx + 1);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0006, now + (kind === "ignite" ? 1.45 : 0.58));
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + (kind === "ignite" ? 1.5 : 0.6));
    });
    window.setTimeout(() => void ctx.close().catch(() => {}), 1800);
  } catch {
    // Ignore blocked audio context.
  }
}

function safeHttpUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function EmberCanvas({ burstTick, holding }: { burstTick: number; holding: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const holdingRef = useRef(holding);
  holdingRef.current = holding;
  const pendingBurstRef = useRef(0);
  const lastBurstPropRef = useRef(burstTick);
  if (lastBurstPropRef.current !== burstTick) {
    lastBurstPropRef.current = burstTick;
    pendingBurstRef.current += 1;
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;
    let width = 0;
    let height = 0;

    interface Ember {
      x: number;
      y: number;
      vx: number;
      vy: number;
      r: number;
      alpha: number;
      life: number;
      maxLife: number;
      hue: "gold" | "crimson" | "warm";
    }

    const embers: Ember[] = [];

    function spawn(fromCenter = false): Ember {
      const palette: Array<Ember["hue"]> = ["gold", "gold", "warm", "crimson"];
      if (fromCenter) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2.2 + Math.random() * 5.2;
        return {
          x: width * 0.5,
          y: height * 0.52,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.2,
          r: 1.6 + Math.random() * 2.8,
          alpha: 1,
          life: 0,
          maxLife: 45 + Math.random() * 45,
          hue: palette[Math.floor(Math.random() * palette.length)],
        };
      }
      return {
        x: Math.random() * width,
        y: height + Math.random() * 40,
        vx: (Math.random() - 0.5) * 0.65,
        vy: -(0.55 + Math.random() * 1.45),
        r: 1.0 + Math.random() * 2.2,
        alpha: 0.35 + Math.random() * 0.65,
        life: 0,
        maxLife: 110 + Math.random() * 140,
        hue: palette[Math.floor(Math.random() * palette.length)],
      };
    }

    function drawStaticOrStep() {
      if (!ctx || width <= 0 || height <= 0) return;
      if (pendingBurstRef.current > 0) {
        pendingBurstRef.current = 0;
        if (!reduced) {
          for (let i = 0; i < 36; i++) embers.push(spawn(true));
        }
      }
      ctx.clearRect(0, 0, width, height);

      const grad = ctx.createRadialGradient(width * 0.5, height * 0.92, 10, width * 0.5, height * 0.92, width * 0.62);
      grad.addColorStop(0, holdingRef.current ? "rgba(232, 168, 56, 0.36)" : "rgba(182, 42, 66, 0.22)");
      grad.addColorStop(0.55, "rgba(142, 31, 50, 0.08)");
      grad.addColorStop(1, "rgba(11, 14, 20, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      for (let i = embers.length - 1; i >= 0; i--) {
        const e = embers[i];
        if (!reduced) {
          e.life += 1;
          if (holdingRef.current) {
            e.vx += (width * 0.5 - e.x) * 0.0028;
            e.vy += (height * 0.54 - e.y) * 0.0028;
            e.vx *= 0.94;
            e.vy *= 0.94;
          } else {
            e.vx += (Math.random() - 0.5) * 0.06;
            e.vx *= 0.985;
          }
          e.x += e.vx;
          e.y += e.vy;
        }
        const fade = Math.max(0, 1 - e.life / e.maxLife);
        const color =
          e.hue === "gold"
            ? `rgba(255, 214, 118, ${fade * e.alpha})`
            : e.hue === "crimson"
              ? `rgba(240, 88, 96, ${fade * e.alpha})`
              : `rgba(255, 240, 205, ${fade * e.alpha})`;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
        ctx.fill();

        if (!reduced && (e.life >= e.maxLife || e.y < -14 || e.x < -20 || e.x > width + 20)) {
          embers.splice(i, 1);
          if (embers.length < 44) embers.push(spawn(false));
        }
      }
    }

    function resize() {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      width = rect.width;
      height = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (embers.length === 0) {
        for (let i = 0; i < (reduced ? 16 : 44); i++) {
          const e = spawn(false);
          e.y = Math.random() * height;
          embers.push(e);
        }
      }
      if (reduced) drawStaticOrStep();
    }

    resize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => resize()) : null;
    ro?.observe(canvas);
    window.addEventListener("resize", resize, { passive: true });

    const tick = () => {
      if (!document.hidden) {
        drawStaticOrStep();
      }
      if (!reduced) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="jn-ember-canvas" aria-hidden="true" />;
}

type HallTab = "theater" | "furnace" | "oath" | "luminaries";

export function HopeCornerModal({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate?: (view: "chat" | "grad_paths" | "competitions" | "companies" | "action_forge") => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const holdRafRef = useRef<number>(0);
  const bgmRafRef = useRef<number>(0);
  const bgmGenRef = useRef<number>(0);
  const holdStartRef = useRef<number>(0);
  const copyTimerRef = useRef<number>(0);
  const burnTimerRef = useRef<number>(0);

  const [library, setLibrary] = useState<HopeLibrary>(FALLBACK_LIBRARY);
  const [hallTab, setHallTab] = useState<HallTab>("theater");

  // Audio state (library-safe: user-triggered or ignition-triggered)
  const [bgmOn, setBgmOn] = useState(false);
  const [bgmId, setBgmId] = useState<"clash_defiant" | "volatile_reaction" | "hero_down">("clash_defiant");

  // Theater Manifesto state
  const [chapterId, setChapterId] = useState("fuyao");
  const [ignited, setIgnited] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [beatIdx, setBeatIdx] = useState(0);
  const [holdProgress, setHoldProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [burstTick, setBurstTick] = useState(0);

  // Live Millisecond Countdown state
  const campaigns = useMemo(() => getUpcomingCampaigns(), []);
  const [campaignId, setCampaignId] = useState(campaigns[0].id);
  const [customDate, setCustomDate] = useState(campaigns[0].date);
  const [customLabel, setCustomLabel] = useState("");
  const [hyperSpeed, setHyperSpeed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Spark Quotes state
  const [quoteCat, setQuoteCat] = useState("all");
  const [sparkIdx, setSparkIdx] = useState(0);
  const [copiedQuote, setCopiedQuote] = useState(false);

  // Anxiety Furnace state
  const [anxietyInput, setAnxietyInput] = useState("");
  const [burning, setBurning] = useState(false);
  const [burnedCount, setBurnedCount] = useState(0);
  const [counterResult, setCounterResult] = useState<AnxietyCounter | null>(null);

  // Oath Scroll & PNG Poster Exporter state
  const [oathName, setOathName] = useState("东吴追光人");
  const [oathTarget, setOathTarget] = useState("一战上岸理想院校 · 不负二十岁");
  const [oathVow, setOathVow] = useState("耐得住炳麟图书馆的寂寞，守得住天赐庄的初心，不破楼兰终不还！");
  const [sealed, setSealed] = useState(false);
  const [sealedAt, setSealedAt] = useState("");

  // Load hope_corner_library.json lazily only when modal opens
  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch(assetUrl("/data-chunks/hope_corner_library.json"))
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load failed"))))
      .then((data: HopeLibrary) => {
        if (!active || !data?.manifesto_chapters?.length) return;
        setLibrary(data);
      })
      .catch(() => {
        // Keep clean built-in fallback.
      });
    return () => {
      active = false;
    };
  }, [open]);

  // Restore saved oath / burned counter locally
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("soopath-hope-oath-v14");
      if (saved) {
        const parsed = JSON.parse(saved) as { name?: string; target?: string; vow?: string; burned?: number };
        if (parsed.name) setOathName(parsed.name);
        if (parsed.target) setOathTarget(parsed.target);
        if (parsed.vow) setOathVow(parsed.vow);
        if (typeof parsed.burned === "number") setBurnedCount(parsed.burned);
      }
    } catch {
      // Ignore storage error.
    }
  }, []);

  const persistHopeState = useCallback((patch: { name?: string; target?: string; vow?: string; burned?: number }) => {
    try {
      const prev = JSON.parse(window.localStorage.getItem("soopath-hope-oath-v14") || "{}") as Record<string, unknown>;
      window.localStorage.setItem("soopath-hope-oath-v14", JSON.stringify({ ...prev, ...patch }));
    } catch {
      // Ignore storage error.
    }
  }, []);

  const stopAudio = useCallback(() => {
    bgmGenRef.current += 1;
    if (bgmRafRef.current) {
      cancelAnimationFrame(bgmRafRef.current);
      bgmRafRef.current = 0;
    }
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setBgmOn(false);
  }, []);

  const handleClose = useCallback(() => {
    if (holdRafRef.current) {
      cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = 0;
    }
    if (copyTimerRef.current) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = 0;
    }
    if (burnTimerRef.current) {
      window.clearTimeout(burnTimerRef.current);
      burnTimerRef.current = 0;
      setBurning(false);
      setAnxietyInput("");
    }
    setHolding(false);
    setPlaying(false);
    stopAudio();
    onClose();
  }, [onClose, stopAudio]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog?.open) {
      stopAudio();
      dialog.close();
    }
  }, [open, stopAudio]);

  useEffect(() => () => {
    if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current);
    if (bgmRafRef.current) cancelAnimationFrame(bgmRafRef.current);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    if (burnTimerRef.current) window.clearTimeout(burnTimerRef.current);
  }, []);

  // Live countdown ticker (50ms in hyperSpeed millisecond mode, 1000ms normally)
  useEffect(() => {
    if (!open) return;
    const step = hyperSpeed ? 53 : 1000;
    const id = window.setInterval(() => setNowMs(Date.now()), step);
    return () => window.clearInterval(id);
  }, [open, hyperSpeed]);

  const activeChapter = useMemo(
    () => library.manifesto_chapters.find((c) => c.id === chapterId) ?? library.manifesto_chapters[0],
    [library.manifesto_chapters, chapterId],
  );
  const currentBeat = activeChapter.beats[beatIdx % activeChapter.beats.length] ?? activeChapter.beats[0];

  // Auto-advance theater manifesto beats
  useEffect(() => {
    if (!open || !playing || hallTab !== "theater") return;
    const id = window.setInterval(() => {
      setBeatIdx((prev) => (prev + 1) % activeChapter.beats.length);
    }, 3600);
    return () => window.clearInterval(id);
  }, [open, playing, hallTab, activeChapter.beats.length]);

  const filteredQuotes = useMemo(() => {
    if (quoteCat === "all") return library.spark_quotes;
    const list = library.spark_quotes.filter((q) => q.category === quoteCat);
    return list.length ? list : library.spark_quotes;
  }, [library.spark_quotes, quoteCat]);
  const activeQuote = filteredQuotes[sparkIdx % filteredQuotes.length] ?? library.spark_quotes[0];

  const startBgm = useCallback((track: "clash_defiant" | "volatile_reaction" | "hero_down") => {
    bgmGenRef.current += 1;
    const gen = bgmGenRef.current;
    if (bgmRafRef.current) {
      cancelAnimationFrame(bgmRafRef.current);
      bgmRafRef.current = 0;
    }
    setBgmId(track);
    setBgmOn(true);
    bgmRafRef.current = requestAnimationFrame(() => {
      bgmRafRef.current = 0;
      if (gen !== bgmGenRef.current) return;
      const el = audioRef.current;
      if (!el) return;
      el.volume = 0.55;
      el.load();
      void el.play().catch(() => {
        if (gen === bgmGenRef.current) setBgmOn(false);
      });
    });
  }, []);

  const toggleBgm = () => {
    if (bgmOn) {
      stopAudio();
    } else {
      startBgm(bgmId);
    }
  };

  const triggerIgnition = useCallback(
    (autoPlayMusic = true) => {
      setHolding(false);
      setHoldProgress(100);
      setIgnited(true);
      setPlaying(true);
      setBeatIdx(0);
      setBurstTick((t) => t + 1);
      if (autoPlayMusic) {
        playBellStrike("ignite");
        startBgm(activeChapter.bgm_id);
      } else {
        stopAudio();
      }
    },
    [activeChapter.bgm_id, startBgm, stopAudio],
  );

  function beginHoldIgnite() {
    setHolding(true);
    holdStartRef.current = performance.now();
    const duration = 1150;
    const step = (now: number) => {
      const pct = Math.min(100, ((now - holdStartRef.current) / duration) * 100);
      setHoldProgress(pct);
      if (pct >= 100) {
        holdRafRef.current = 0;
        triggerIgnition(true);
      } else {
        holdRafRef.current = requestAnimationFrame(step);
      }
    };
    if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current);
    holdRafRef.current = requestAnimationFrame(step);
  }

  function cancelHoldIgnite() {
    if (holdRafRef.current) {
      cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = 0;
    }
    setHolding(false);
    if (!ignited) setHoldProgress(0);
  }

  function selectChapter(chapter: ManifestoChapter) {
    setChapterId(chapter.id);
    setBeatIdx(0);
    setIgnited(true);
    setPlaying(true);
    setBurstTick((t) => t + 1);
    if (bgmOn && chapter.bgm_id !== bgmId) {
      startBgm(chapter.bgm_id);
    } else {
      setBgmId(chapter.bgm_id);
    }
  }

  function burnAnxiety() {
    const raw = anxietyInput.trim();
    if (!raw || burning) return;
    setBurning(true);
    setBurstTick((t) => t + 1);
    playBellStrike("burn");

    const lower = raw.toLowerCase();
    const matched =
      library.anxiety_counters.find((item) => item.keywords.some((kw) => lower.includes(kw.toLowerCase()))) ??
      library.anxiety_counters[burnedCount % library.anxiety_counters.length];

    if (burnTimerRef.current) window.clearTimeout(burnTimerRef.current);
    burnTimerRef.current = window.setTimeout(() => {
      burnTimerRef.current = 0;
      setBurning(false);
      setAnxietyInput("");
      setCounterResult(matched);
      setBurnedCount((prev) => {
        const next = prev + 1;
        persistHopeState({ burned: next });
        return next;
      });
    }, 950);
  }

  function stampOath() {
    playBellStrike("seal");
    setBurstTick((t) => t + 1);
    const stampDate = new Date().toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
    setSealed(true);
    setSealedAt(stampDate);
    persistHopeState({ name: oathName.trim() || "东吴追光人", target: oathTarget.trim(), vow: oathVow.trim() });
  }

  function exportOathPoster() {
    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    canvas.height = 1440;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Deep obsidian-crimson imperial scroll gradient
    const bg = ctx.createLinearGradient(0, 0, 1080, 1440);
    bg.addColorStop(0, "#0C0E14");
    bg.addColorStop(0.45, "#230C12");
    bg.addColorStop(1, "#0D1119");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1080, 1440);

    // Warm golden ambient glow
    const glow = ctx.createRadialGradient(540, 420, 40, 540, 420, 520);
    glow.addColorStop(0, "rgba(226, 169, 64, 0.22)");
    glow.addColorStop(1, "rgba(12, 14, 20, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 1080, 1440);

    // Double golden border frame
    ctx.strokeStyle = "#D4A34A";
    ctx.lineWidth = 4;
    ctx.strokeRect(52, 52, 976, 1336);
    ctx.strokeStyle = "rgba(212, 163, 74, 0.42)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(68, 68, 944, 1304);

    // Subtle rising gold embers
    for (let i = 0; i < 65; i++) {
      const ex = 80 + ((i * 197) % 920);
      const ey = 90 + ((i * 271) % 1260);
      ctx.fillStyle = i % 3 === 0 ? "rgba(244, 112, 118, 0.35)" : "rgba(250, 210, 120, 0.40)";
      ctx.beginPath();
      ctx.arc(ex, ey, 2 + (i % 4), 0, Math.PI * 2);
      ctx.fill();
    }

    // Header badge
    ctx.fillStyle = "#E8C06C";
    ctx.font = '600 28px "Microsoft YaHei", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("SUZHOU UNIVERSITY · 东 吴 燃 志 殿", 540, 155);

    ctx.fillStyle = "#FFF8EB";
    ctx.font = '700 84px "STZhongsong", "SimSun", serif';
    ctx.fillText("东 吴 出 征 令", 540, 275);

    ctx.fillStyle = "rgba(232, 192, 108, 0.85)";
    ctx.font = '500 30px "STZhongsong", "SimSun", serif';
    ctx.fillText("养 天 地 正 气  ·  法 古 今 完 人", 540, 340);

    // Divider line
    ctx.strokeStyle = "rgba(212, 163, 74, 0.55)";
    ctx.beginPath();
    ctx.moveTo(220, 392);
    ctx.lineTo(860, 392);
    ctx.stroke();

    // Target box
    ctx.fillStyle = "rgba(255, 248, 235, 0.06)";
    ctx.fillRect(118, 445, 844, 170);
    ctx.strokeStyle = "rgba(212, 163, 74, 0.45)";
    ctx.strokeRect(118, 445, 844, 170);

    ctx.fillStyle = "#D8B36A";
    ctx.font = '600 26px "Microsoft YaHei", sans-serif';
    ctx.fillText("锁 定 战 役 目 标", 540, 498);

    ctx.fillStyle = "#FFF4DC";
    ctx.font = '700 42px "STZhongsong", "Microsoft YaHei", serif';
    const targetLine = (oathTarget.trim() || "一战上岸理想院校").slice(0, 22);
    ctx.fillText(targetLine, 540, 568);

    // Wrapped vow text
    ctx.fillStyle = "#F5EDE0";
    ctx.font = '500 38px "STZhongsong", "SimSun", serif';
    const vowChars = Array.from(oathVow.trim() || "不破楼兰终不还！");
    const lines: string[] = [];
    let cur = "";
    for (const ch of vowChars) {
      cur += ch;
      if (cur.length >= 18) {
        lines.push(cur);
        cur = "";
      }
    }
    if (cur) lines.push(cur);
    lines.slice(0, 5).forEach((ln, idx) => {
      ctx.fillText(ln, 540, 725 + idx * 66);
    });

    // Countdown readout on poster
    ctx.fillStyle = "#F2B84B";
    ctx.font = '700 34px "Microsoft YaHei", sans-serif';
    ctx.fillText(`距「${activeCampaignLabel}」还有 ${countdown.days} 天`, 540, 1085);

    // Sign-off & Crimson Dongwu Seal
    ctx.textAlign = "left";
    ctx.fillStyle = "#E6D5B8";
    ctx.font = '600 32px "STZhongsong", serif';
    ctx.fillText(`立誓人：${(oathName.trim() || "东吴追光人").slice(0, 14)}`, 140, 1245);
    ctx.fillStyle = "rgba(230, 213, 184, 0.72)";
    ctx.font = '400 24px "Microsoft YaHei", sans-serif';
    ctx.fillText(`落印日期：${sealedAt || new Date().toLocaleDateString("zh-CN")}`, 140, 1295);

    // Vermilion seal stamp
    ctx.save();
    ctx.translate(840, 1230);
    ctx.rotate(-0.08);
    ctx.fillStyle = "#9E1F32";
    ctx.fillRect(-72, -72, 144, 144);
    ctx.strokeStyle = "#F7DFB0";
    ctx.lineWidth = 4;
    ctx.strokeRect(-62, -62, 124, 124);
    ctx.fillStyle = "#FFF5E2";
    ctx.textAlign = "center";
    ctx.font = '700 38px "STZhongsong", "SimSun", serif';
    ctx.fillText("东 吴", 0, -12);
    ctx.fillText("出 征", 0, 42);
    ctx.restore();

    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `东吴出征令-${oathName.trim() || "追光人"}.png`;
    a.click();
  }

  async function copySpark() {
    try {
      await navigator.clipboard.writeText(`「${activeQuote.text}」—— ${activeQuote.author}\n今日行动：${activeQuote.action_spark}`);
      setCopiedQuote(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = 0;
        setCopiedQuote(false);
      }, 1800);
    } catch {
      setCopiedQuote(false);
    }
  }

  // Countdown math
  const selectedCampaign = campaigns.find((c) => c.id === campaignId);
  const targetDateStr = campaignId === "custom" ? customDate : selectedCampaign?.date ?? campaigns[0].date;
  const activeCampaignLabel =
    campaignId === "custom" ? customLabel.trim() || "我的决胜日" : selectedCampaign?.label ?? campaigns[0].label;
  const targetTs = new Date(`${targetDateStr}T08:30:00`).getTime();
  const diffMs = Math.max(0, Number.isFinite(targetTs) ? targetTs - nowMs : 0);
  const countdown = {
    days: Math.floor(diffMs / 86_400_000),
    hours: Math.floor((diffMs % 86_400_000) / 3_600_000),
    mins: Math.floor((diffMs % 3_600_000) / 60_000),
    secs: Math.floor((diffMs % 60_000) / 1000),
    ms: Math.floor((diffMs % 1000) / 10),
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label="希望角 · 东吴燃志殿"
      className="studio-dialog jn-hope-modal jn-hope-dark"
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      {open && (
        <div className="jn-hope-shell">
          <audio ref={audioRef} src={assetUrl(BGM_TRACKS[bgmId].src)} loop preload="none" />

          {/* Obsidian-Crimson Imperial Header */}
          <header className="jn-hope-header">
            <div className="flex items-center gap-3">
              <span className="jn-hope-flame" aria-hidden="true">
                <Flame size={20} />
              </span>
              <div>
                <h2 className="font-serif text-xl font-bold tracking-wide text-[#FFF8EB]">
                  希望角 · 东吴燃志殿
                </h2>
                <p className="text-xs text-[#E8D7BC]">
                  以星火为灯、以战歌为鼓 —— 累了就来这里焚毁内耗、立下出征令，再战山海！
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleBgm}
                className={`jn-hope-bgm-btn ${bgmOn ? "is-playing" : ""}`}
                aria-pressed={bgmOn}
                title="开启或关闭 CC BY 4.0 史诗交响纯享战歌"
              >
                {bgmOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
                <span>{bgmOn ? BGM_TRACKS[bgmId].label : "开启史诗交响战歌"}</span>
                {bgmOn && (
                  <span className="jn-eq-bars" aria-hidden="true">
                    <i /><i /><i />
                  </span>
                )}
              </button>
              <button type="button" className="jn-hope-close" aria-label="关闭希望角" onClick={handleClose}>
                <X size={18} />
              </button>
            </div>
          </header>

          {/* Live Heartbeat Campaign Countdown Ribbon */}
          <div className="jn-hope-countdown-bar">
            <div className="flex flex-wrap items-center gap-1.5">
              {campaigns.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCampaignId(c.id)}
                  className={`jn-hope-chip ${campaignId === c.id ? "is-active" : ""}`}
                >
                  {c.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setCampaignId("custom")}
                className={`jn-hope-chip ${campaignId === "custom" ? "is-active" : ""}`}
              >
                自定义战役
              </button>
              {campaignId === "custom" && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={customLabel}
                    onChange={(e) => setCustomLabel(e.target.value)}
                    placeholder="战役名"
                    aria-label="自定义战役名称"
                    className="jn-hope-mini-input w-24"
                  />
                  <input
                    type="date"
                    value={customDate}
                    onChange={(e) => setCustomDate(e.target.value)}
                    aria-label="自定义目标日期"
                    className="jn-hope-mini-input"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="jn-hope-clock" role="timer" aria-live="off">
                <Clock size={13} className="text-[#F0BE5C]" />
                <span className="text-[11px] text-[#DECBA8]">距 {activeCampaignLabel}</span>
                <strong className="text-base text-[#FFE39F]">{countdown.days}</strong>
                <span className="text-[11px] text-[#C8B79A]">天</span>
                <strong>{String(countdown.hours).padStart(2, "0")}</strong>:
                <strong>{String(countdown.mins).padStart(2, "0")}</strong>:
                <strong>{String(countdown.secs).padStart(2, "0")}</strong>
                {hyperSpeed && <em className="text-[#FF7E7E]">.{String(countdown.ms).padStart(2, "0")}</em>}
              </div>
              <button
                type="button"
                onClick={() => setHyperSpeed((v) => !v)}
                className={`jn-hope-chip ${hyperSpeed ? "is-danger" : ""}`}
                title="开启毫秒级倒计时，直击拖延"
              >
                <Zap size={11} /> {hyperSpeed ? "生死时速 · 开" : "毫秒紧迫模式"}
              </button>
            </div>
          </div>

          {/* 4 Sub-Hall Navigation */}
          <nav className="jn-hope-subtabs" role="tablist" aria-label="希望角互动分殿">
            {(
              [
                { id: "theater", label: "🔥 破晓燃志剧场", sub: "长按点火 · 5幕战书" },
                { id: "furnace", label: "⚡ 焚毁焦虑炉", sub: `已焚毁 ${burnedCount} 次内耗` },
                { id: "oath", label: "📜 东吴出征令", sub: "盖朱砂印 · 导出壁纸" },
                { id: "luminaries", label: "🏛️ 百年东吴群星谱", sub: `${library.suda_luminaries.length || 10} 位真实先贤院士` },
              ] as const
            ).map((tab, idx, arr) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={hallTab === tab.id}
                onClick={() => setHallTab(tab.id)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight") {
                    e.preventDefault();
                    setHallTab(arr[(idx + 1) % arr.length].id);
                  } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    setHallTab(arr[(idx - 1 + arr.length) % arr.length].id);
                  }
                }}
                className={`jn-hope-subtab ${hallTab === tab.id ? "is-active" : ""}`}
              >
                <span className="text-xs font-bold">{tab.label}</span>
                <span className="text-[10px] opacity-75">{tab.sub}</span>
              </button>
            ))}
          </nav>

          {/* Main Hall Body */}
          <div className="jn-hope-body jn-hope-body-dark">
            {hallTab === "theater" && (
              <div className="jn-hope-grid">
                {/* Left: Interactive Ember Manifesto Stage */}
                <div className="space-y-3.5">
                  <div className={`jn-forge-stage ${ignited ? "is-ignited" : ""} accent-${currentBeat.accent}`}>
                    <EmberCanvas burstTick={burstTick} holding={holding} />

                    {/* Top status strip */}
                    <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
                      <span className="jn-forge-pill">
                        <Flame size={12} /> {activeChapter.tag} · {activeChapter.title}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {(["clash_defiant", "volatile_reaction", "hero_down"] as const).map((tid, idx) => (
                          <button
                            key={tid}
                            type="button"
                            onClick={() => startBgm(tid)}
                            className={`jn-hope-chip ${bgmOn && bgmId === tid ? "is-active" : ""}`}
                          >
                            配乐 {idx + 1}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Center Stage: Ignition Ceremony OR Live Kinetic Typography Manifesto */}
                    {!ignited ? (
                      <div className="relative z-10 my-auto flex flex-col items-center py-6 text-center">
                        <p className="max-w-lg font-serif text-sm leading-6 text-[#EAD9BA]">
                          “{activeChapter.hook}”
                        </p>
                        <div className="mt-5 flex flex-col items-center gap-3">
                          <button
                            type="button"
                            className={`jn-ignite-orb ${holding ? "is-charging" : ""}`}
                            onPointerDown={beginHoldIgnite}
                            onPointerUp={cancelHoldIgnite}
                            onPointerLeave={cancelHoldIgnite}
                            onPointerCancel={cancelHoldIgnite}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                triggerIgnition(true);
                              }
                            }}
                          >
                            <span
                              className="jn-ignite-ring"
                              style={{ ["--pct" as string]: `${holdProgress}%` }}
                              aria-hidden="true"
                            />
                            <Flame size={28} className="text-[#FFE4A0]" />
                            <span className="mt-1 font-serif text-sm font-bold text-[#FFF8EB]">
                              {holding ? "意志凝聚中…" : "长按 1 秒 · 破晓点火"}
                            </span>
                            <span className="text-[10px] text-[#E6C78A]">唤醒东吴星火与史诗战歌</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => triggerIgnition(false)}
                            className="text-xs text-[#CBB896] underline underline-offset-4 hover:text-[#FFE39F]"
                          >
                            图书馆静音模式：直接静默点燃文字剧场
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="relative z-10 my-auto flex flex-col items-center py-4 text-center">
                        <p key={`${activeChapter.id}-${beatIdx}-lead`} className="jn-beat-lead">
                          {currentBeat.lead}
                        </p>
                        <h3 key={`${activeChapter.id}-${beatIdx}-hero`} className={`jn-beat-hero is-${currentBeat.accent}`}>
                          {currentBeat.hero}
                        </h3>
                        <p key={`${activeChapter.id}-${beatIdx}-author`} className="jn-beat-author">
                          —— {currentBeat.author}
                        </p>

                        {/* Beat Progress Dots & Controls */}
                        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            className="jn-stage-ctl"
                            aria-label="上一句宣言"
                            onClick={() => setBeatIdx((prev) => (prev - 1 + activeChapter.beats.length) % activeChapter.beats.length)}
                          >
                            <ChevronLeft size={15} />
                          </button>
                          <button
                            type="button"
                            className="jn-stage-ctl is-main"
                            onClick={() => setPlaying((p) => !p)}
                          >
                            {playing ? <Pause size={14} /> : <Play size={14} />}
                            <span>{playing ? "暂停推进" : "继续燃放"}</span>
                          </button>
                          <button
                            type="button"
                            className="jn-stage-ctl"
                            aria-label="下一句宣言"
                            onClick={() => {
                              setBeatIdx((prev) => (prev + 1) % activeChapter.beats.length);
                              setBurstTick((t) => t + 1);
                            }}
                          >
                            <ChevronRight size={15} />
                          </button>
                          <button
                            type="button"
                            className="jn-stage-ctl"
                            onClick={() => {
                              setBurstTick((t) => t + 1);
                              playBellStrike("ignite");
                            }}
                          >
                            <Sparkles size={13} /> 燃放星火
                          </button>
                        </div>

                        <div className="mt-4 flex items-center gap-1.5" role="group" aria-label="宣言幕次进度">
                          {activeChapter.beats.map((_, idx) => (
                            <button
                              key={idx}
                              type="button"
                              aria-label={`切换到第 ${idx + 1} 幕`}
                              onClick={() => setBeatIdx(idx)}
                              className={`jn-beat-dot ${idx === beatIdx ? "is-active" : ""}`}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Bottom footnote */}
                    <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11px] text-[#B9A78C]">
                      <span>第 {beatIdx + 1} / {activeChapter.beats.length} 幕 · 养天地正气，法古今完人</span>
                      <span>配乐：Kevin MacLeod (CC BY 4.0)</span>
                    </div>
                  </div>

                  {/* 5 Manifesto Chapters Selector */}
                  <div className="grid gap-2 sm:grid-cols-5">
                    {library.manifesto_chapters.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => selectChapter(ch)}
                        className={`jn-chapter-card ${ch.id === activeChapter.id ? "is-active" : ""}`}
                      >
                        <span className="text-[10px] font-semibold text-[#E8B85B]">{ch.tag}</span>
                        <span className="mt-0.5 font-serif text-xs font-bold leading-snug text-[#FFF6E5]">
                          {ch.title.replace(/^《|》$/g, "")}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Right: Su Xiaowu + 30 Categorized Spark Quotes + Immediate Action Jumps */}
                <aside className="flex flex-col gap-3">
                  <div className="jn-dark-card">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-serif text-sm font-bold text-[#FFE39F]">
                        <Quote size={15} /> 今日强心签（{filteredQuotes.length} 条）
                      </span>
                      <button
                        type="button"
                        className="jn-hope-chip is-active"
                        onClick={() => {
                          setCopiedQuote(false);
                          setSparkIdx((p) => (p + 1) % filteredQuotes.length);
                        }}
                      >
                        <RefreshCw size={11} /> 换一签
                      </button>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {Object.entries(QUOTE_CATEGORIES).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            setQuoteCat(key);
                            setSparkIdx(0);
                          }}
                          className={`jn-hope-chip ${quoteCat === key ? "is-active" : ""}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <blockquote className="mt-3 font-serif text-base font-bold leading-7 text-[#FFF8EB]">
                      “{activeQuote.text}”
                    </blockquote>
                    <p className="mt-1 text-right text-xs font-medium text-[#E5B85B]">—— {activeQuote.author}</p>
                    <p className="mt-2 text-[11px] leading-5 text-[#CFC0A8]">{activeQuote.context}</p>
                    <div className="mt-2.5 rounded-lg border border-[#E5B85B]/30 bg-[#E5B85B]/10 px-2.5 py-2 text-xs leading-5 text-[#FFE7B3]">
                      <strong>⚡ 立刻行动：</strong>{activeQuote.action_spark}
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button type="button" className="jn-stage-ctl" onClick={() => void copySpark()}>
                        {copiedQuote ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copiedQuote ? "已复制金句与行动" : "复制设为壁纸/签名"}</span>
                      </button>
                    </div>
                  </div>

                  {/* Su Xiaowu Companion + Direct Action Launchpad */}
                  <div className="jn-dark-card flex items-center gap-3">
                    <img
                      src={assetUrl("/mascot/su-xiaowu-full.webp?v=15")}
                      alt="东吴星穹守护灵苏小吴"
                      loading="lazy"
                      className="h-28 w-auto shrink-0 object-contain drop-shadow-[0_8px_16px_rgba(232,168,56,0.34)]"
                    />
                    <div className="space-y-1.5">
                      <div className="font-serif text-sm font-bold text-[#FFE39F]">苏小吴陪你把热血变成行动</div>
                      <p className="text-[11px] leading-5 text-[#D5C6AE]">
                        燃完别只停在感动里！现在就把这股斗志变成一道题、一封导师套磁信或一场模拟面试。
                      </p>
                    </div>
                  </div>

                  {onNavigate && (
                    <div className="jn-dark-card">
                      <p className="mb-2 text-xs font-semibold text-[#E8C57B]">热血满格，立刻投入战场：</p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          className="jn-action-launch is-primary"
                          onClick={() => {
                            handleClose();
                            onNavigate("action_forge");
                          }}
                        >
                          <Swords size={13} /> 进实战兵器库
                        </button>
                        <button
                          type="button"
                          className="jn-action-launch"
                          onClick={() => {
                            handleClose();
                            onNavigate("grad_paths");
                          }}
                        >
                          <BookOpen size={13} /> 227 研招与保研
                        </button>
                        <button
                          type="button"
                          className="jn-action-launch"
                          onClick={() => {
                            handleClose();
                            onNavigate("competitions");
                          }}
                        >
                          <Award size={13} /> 冲刺 T0 硬核国赛
                        </button>
                        <button
                          type="button"
                          className="jn-action-launch"
                          onClick={() => {
                            handleClose();
                            onNavigate("companies");
                          }}
                        >
                          <Sparkles size={13} /> 235 家江浙沪实习
                        </button>
                      </div>
                    </div>
                  )}
                </aside>
              </div>
            )}

            {/* Sub-Hall 2: Anxiety Incinerator Furnace */}
            {hallTab === "furnace" && (
              <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
                <div className="jn-dark-card relative overflow-hidden">
                  <h3 className="flex items-center gap-2 font-serif text-lg font-bold text-[#FFE39F]">
                    <Flame size={18} className="text-[#FF6B57]" /> 东吴焚毁焦虑炉
                  </h3>
                  <p className="mt-1 text-xs leading-5 text-[#D5C6AE]">
                    把此刻压着你的内耗、害怕落榜、觉得自己平庸或刷不动题的杂念写进炉火，点击焚毁——让它化作星火，换回一条立刻能上手的破局指令。
                  </p>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {QUICK_ANXIETIES.map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => setAnxietyInput(sample)}
                        className="jn-hope-chip"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>

                  <div className={`mt-3 transition-all duration-700 ${burning ? "scale-95 opacity-25 blur-[2px]" : ""}`}>
                    <textarea
                      value={anxietyInput}
                      disabled={burning}
                      onChange={(e) => setAnxietyInput(e.target.value)}
                      rows={4}
                      maxLength={240}
                      placeholder="写下你此刻最焦躁、最自我怀疑的一句话（仅留本地，绝不上传）…"
                      className="jn-hope-textarea"
                    />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-[#CBB896]">
                      累计已焚毁杂念：<strong className="text-[#FFE39F]">{burnedCount}</strong> 次 · 战意持续叠加
                    </span>
                    <button
                      type="button"
                      disabled={!anxietyInput.trim() || burning}
                      onClick={burnAnxiety}
                      className="jn-ignite-btn"
                    >
                      <Flame size={15} /> {burning ? "烈焰焚毁中…" : "投入东吴烈火焚毁"}
                    </button>
                  </div>
                </div>

                <div className="jn-dark-card flex flex-col justify-between">
                  {counterResult ? (
                    <div className="space-y-3">
                      <span className="jn-forge-pill">
                        <Zap size={12} /> 灰烬重燃 · 强心反击
                      </span>
                      <h4 className="font-serif text-xl font-bold text-[#FFE39F]">{counterResult.ember_verdict}</h4>
                      <p className="text-sm leading-7 text-[#F5ECDC]">{counterResult.response}</p>
                      <div className="rounded-xl border border-[#E5B85B]/40 bg-[#E5B85B]/12 p-3 text-xs leading-6 text-[#FFE8B8]">
                        <strong className="block text-sm text-[#FFD675]">🎯 接下来 15 分钟就做这一件事：</strong>
                        {counterResult.next_micro_step}
                      </div>
                    </div>
                  ) : (
                    <div className="my-auto space-y-2 py-8 text-center">
                      <Flame size={34} className="mx-auto text-[#E5B85B]/75" />
                      <p className="font-serif text-base font-bold text-[#FFF3D8]">把内耗写进左侧，按下焚毁</p>
                      <p className="text-xs leading-6 text-[#C7B69B]">
                        内置 10 类大学生高频焦虑识别（保研绩点、考研二战、平庸自卑、实习简历、科研竞赛、手机拖延等），烧掉情绪垃圾，直接交付 15 分钟落地微行动。
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Sub-Hall 3: Imperial Oath Scroll + Vermilion Seal + HD PNG Poster Export */}
            {hallTab === "oath" && (
              <div className="grid gap-4 lg:grid-cols-[1fr_1.15fr]">
                <div className="jn-dark-card space-y-3">
                  <h3 className="flex items-center gap-2 font-serif text-lg font-bold text-[#FFE39F]">
                    <ScrollText size={18} /> 铸造你的《东吴出征令》
                  </h3>
                  <p className="text-xs leading-5 text-[#D5C6AE]">
                    心理学研究表明，具象化的目标承诺与仪式感能显著提升行动执行力。写下你的战役目标与誓言，盖上东吴朱砂红印，一键导出高清壁纸贴在桌面或锁屏！
                  </p>
                  <label className="block space-y-1 text-xs text-[#E8D5B4]">
                    <span>立誓人 / 昵称</span>
                    <input
                      type="text"
                      value={oathName}
                      maxLength={20}
                      onChange={(e) => setOathName(e.target.value)}
                      className="jn-hope-input"
                    />
                  </label>
                  <label className="block space-y-1 text-xs text-[#E8D5B4]">
                    <span>锁定战役目标（如：保研清北复交 / 2027 一战成硕 / 拿下国一）</span>
                    <input
                      type="text"
                      value={oathTarget}
                      maxLength={32}
                      onChange={(e) => setOathTarget(e.target.value)}
                      className="jn-hope-input"
                    />
                  </label>
                  <label className="block space-y-1 text-xs text-[#E8D5B4]">
                    <span>我的出征誓词</span>
                    <textarea
                      rows={3}
                      maxLength={90}
                      value={oathVow}
                      onChange={(e) => setOathVow(e.target.value)}
                      className="jn-hope-textarea"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button type="button" onClick={stampOath} className="jn-ignite-btn">
                      <Flame size={15} /> 鸣金盖印 · 立下出征令
                    </button>
                    <button type="button" onClick={exportOathPoster} className="jn-stage-ctl">
                      <Download size={14} /> 导出 1080P 高清壁纸 PNG
                    </button>
                  </div>
                </div>

                {/* Live Scroll Preview */}
                <div className="jn-oath-scroll">
                  <div className="text-center">
                    <div className="text-[11px] tracking-[0.28em] text-[#D8B268]">SOOCHOW UNIVERSITY · 燃志殿</div>
                    <h4 className="mt-1 font-serif text-2xl font-bold tracking-[0.2em] text-[#FFF6E5]">东吴出征令</h4>
                    <div className="mt-1 font-serif text-xs tracking-[0.18em] text-[#D9BA7E]">养天地正气 · 法古今完人</div>
                  </div>
                  <div className="my-4 rounded-xl border border-[#D4A34A]/40 bg-black/25 px-4 py-3 text-center">
                    <div className="text-[10px] tracking-[0.2em] text-[#D8B268]">锁定目标</div>
                    <div className="mt-1 font-serif text-base font-bold text-[#FFE39F]">{oathTarget || "一战上岸理想院校"}</div>
                  </div>
                  <p className="font-serif text-base leading-8 text-[#F8EFE0] text-center">
                    “{oathVow || "不破楼兰终不还！"}”
                  </p>
                  <div className="mt-5 flex items-end justify-between border-t border-[#D4A34A]/25 pt-3">
                    <div className="text-xs text-[#DFCBA8]">
                      <div>立誓人：<strong className="text-[#FFF6E5]">{oathName || "东吴追光人"}</strong></div>
                      <div className="mt-0.5 text-[11px] opacity-80">
                        距 {activeCampaignLabel} 仅剩 {countdown.days} 天 · {sealedAt || "待落印"}
                      </div>
                    </div>
                    <div className={`jn-oath-seal ${sealed ? "is-stamped" : ""}`} aria-label="东吴出征朱砂印章">
                      <span>东吴</span>
                      <span>出征</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Sub-Hall 4: Verified SUDA Luminaries Hall */}
            {hallTab === "luminaries" && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-serif text-lg font-bold text-[#FFE39F]">百年东吴群星谱 · 真实榜样力量</h3>
                    <p className="text-xs text-[#CFC0A8]">
                      从 1900 年天赐庄钟楼走出的国际大法官、两院院士与当代《Nature》突破学者——全部经公开权威史料核验，附官方来源直链。
                    </p>
                  </div>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {library.suda_luminaries.map((person) => (
                    <article key={person.id} className="jn-luminary-card">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="font-serif text-base font-bold text-[#FFE39F]">{person.name}</h4>
                            <span className="jn-hope-chip is-active">{person.field}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#CBB896]">
                            {person.era} · {person.suda_connection}
                          </div>
                        </div>
                        {(() => {
                          const href = safeHttpUrl(person.source_url);
                          if (!href) return null;
                          return (
                            <a
                              href={href}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-[#E5B85B] hover:underline"
                            >
                              史料来源 <ExternalLink size={11} />
                            </a>
                          );
                        })()}
                      </div>
                      <p className="mt-2 text-xs leading-5 text-[#EDE2CE]">{person.defining_moment}</p>
                      <blockquote className="mt-2 border-l-2 border-[#C83B4F] pl-2.5 font-serif text-xs italic text-[#FFE7B3]">
                        “{person.quote}”
                      </blockquote>
                      <div className="mt-2 rounded-lg bg-white/5 px-2.5 py-1.5 text-[11px] leading-5 text-[#D8C7AB]">
                        <strong className="text-[#F0C160]">给苏大人的启示：</strong>{person.takeaway_for_students}
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
