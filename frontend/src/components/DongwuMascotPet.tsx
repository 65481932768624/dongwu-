"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  Download,
  Flame,
  Footprints,
  Hand,
  Heart,
  Moon,
  Music,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
  Wand2,
  X,
  EyeOff,
  ScrollText,
} from "lucide-react";
import { HopeCornerModal } from "./HopeCornerModal";
import { MascotRigCanvas, type RigAction } from "./MascotRigCanvas";

function assetUrl(path: string) {
  const prefix = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  return `${prefix}${path}`;
}

type PetAction = Exclude<RigAction, "drag">;

interface Particle {
  id: number;
  kind: "ginkgo" | "heart" | "spark";
  dx: number;
  dy: number;
  rot: number;
}

const SPEECH_BY_ACTION: Record<PetAction | "drag", string[]> = {
  idle: [
    "点我打开互动菜单！想散步、跳舞、自习还是去「希望角」？",
    "按住我拎起来看看～双击我头顶可以摸摸头，双击肚子会怕痒哦！",
    "天赐庄的钟声在等你上岸，今天也要元气满满呀！",
  ],
  wave: [
    "哈喽东吴人！苏小吴挥挥手向你问好啦～今天想规划哪条路线？",
    "嗨呀！我在这里呢～有保研、考研、实习或竞赛问题随时叫我！",
  ],
  walk: [
    "哒哒哒～迈开步子巡逻东吴校园，替你赶走摸鱼怪！",
    "摇摇手、迈迈腿，沿着江南水巷散散步思路更清晰哦～",
  ],
  drag: [
    "哇啊！被拎起来啦！双脚离地啦～放我下来嘛！",
    "诶诶诶！别晃啦，小银杏都要飞走啦～",
  ],
  jump: [
    "嘿咻！接住这一把天赐庄的金秋银杏，好运加满！",
    "轻功起跳！祝你绩点飙升、竞赛拿奖、稳稳上岸！",
  ],
  happy: [
    "嘿嘿，谢谢摸头！眯起眼睛把双倍好运分给你！",
    "被夸奖啦～今天也要一起把目标拿下呀！",
  ],
  poke: [
    "呀！好痒好痒～别戳苏小吴的腰啦！",
    "呜哇！被偷袭啦～罚你今天多背 20 个单词或刷一道题！",
  ],
  dance: [
    "哒哒哒～跳一支东吴元气加油舞，祝你一战成硕、保研稳上岸！",
    "左右踏步摆摆手～学累了就看苏小吴给你打气吧！",
  ],
  study: [
    "东吴专注模式已开启！25 分钟内我们一起静心冲刺！",
    "嘘——认真刷题中，苏小吴就在旁边点头陪着你！",
  ],
  sleep: [
    "呼噜呼噜…小憩片刻，醒来继续元气战斗 Zzz…",
    "学累了也要记得劳逸结合呀…Zzz…",
  ],
};

const FORTUNE_SLIPS = [
  "【上上签 · 扶摇直上】今日效率拉满，专业核心课与推免/考研重点一击即破！",
  "【大吉 · 银杏护体】数学/专业课难题迎刃而解，模考手感火热！",
  "【鸿运 · 东吴贵人】进组套磁或竞赛组队运极佳，大胆迈出第一步吧！",
  "【中吉 · 静水流深】适合啃硬骨头章节，安静深潜 25 分钟胜过焦躁一整天！",
  "【星火 · 逆风翻盘】每一个看似平凡的今天，都在悄悄拉大你与昨天的差距！",
  "【文曲 · 妙笔生花】论文文献、申论写作与代码架构灵感在线，快去落笔！",
];

function playPentatonicChime(freq = 587.33) {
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
    osc.frequency.exponentialRampToValueAtTime(freq * 1.004, now + 0.25);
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

const STORAGE_POS = "soopath-mascot-pos-v12";
const PET_W = 122;
const PET_H = 148;
const CANVAS_W = 118;
const CANVAS_H = 132;
const EDGE_MARGIN = 12;
const POMODORO_SECONDS = 25 * 60;

function clampPos(x: number, y: number) {
  if (typeof window === "undefined") return { x, y };
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - PET_W - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN, window.innerHeight - PET_H - EDGE_MARGIN);
  return {
    x: Math.min(maxX, Math.max(EDGE_MARGIN, x)),
    y: Math.min(maxY, Math.max(EDGE_MARGIN, y)),
  };
}

function formatClock(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function DongwuMascotPet({
  onNavigate,
}: {
  onNavigate?: (view: "chat" | "grad_paths" | "competitions" | "companies" | "action_forge") => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hopeOpen, setHopeOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pointerHeld, setPointerHeld] = useState(false);
  const [dragTilt, setDragTilt] = useState(0);
  const [action, setAction] = useState<PetAction>("idle");
  const [facingLeft, setFacingLeft] = useState(false);
  const [speech, setSpeech] = useState(SPEECH_BY_ACTION.wave[0]);
  const [showBubble, setShowBubble] = useState(true);
  const [particles, setParticles] = useState<Particle[]>([]);
  const [studyLeft, setStudyLeft] = useState(0);
  const [spriteForm, setSpriteForm] = useState<"chibi" | "full">("full");
  const [soundOn, setSoundOn] = useState(true);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [look, setLook] = useState({ x: 0, y: 0 });

  const posRef = useRef(pos);
  posRef.current = pos;
  const petWrapRef = useRef<HTMLDivElement>(null);
  const avatarBtnRef = useRef<HTMLButtonElement>(null);
  const menuListRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef(false);
  const actionTimerRef = useRef<number>(0);
  const bubbleTimerRef = useRef<number>(0);
  const clickDelayTimerRef = useRef<number>(0);
  const particleTimersRef = useRef<Set<number>>(new Set());
  const particleIdRef = useRef(1);
  const walkDirRef = useRef<-1 | 1>(-1);
  const studyCompletedRef = useRef(false);
  const studyEndAtRef = useRef(0);
  const lastInteractAtRef = useRef<number>(Date.now());

  const clearActionTimer = useCallback(() => {
    if (actionTimerRef.current) {
      window.clearTimeout(actionTimerRef.current);
      actionTimerRef.current = 0;
    }
  }, []);

  const dragState = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    originX: number;
    originY: number;
  }>({ active: false, moved: false, pointerId: -1, startX: 0, startY: 0, lastX: 0, originX: 0, originY: 0 });

  const say = useCallback((text: string, durationMs = 5200) => {
    setSpeech(text);
    setShowBubble(true);
    if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = window.setTimeout(() => {
      bubbleTimerRef.current = 0;
      setShowBubble(false);
    }, durationMs);
  }, []);

  const spawnBurst = useCallback((kind: Particle["kind"], count = 9) => {
    const items: Particle[] = Array.from({ length: count }, (_, idx) => {
      const angle = (Math.PI * 2 * idx) / count + (Math.random() - 0.5) * 0.4;
      const dist = 48 + Math.random() * 44;
      return {
        id: particleIdRef.current++,
        kind,
        dx: Math.round(Math.cos(angle) * dist),
        dy: Math.round(Math.sin(angle) * dist - 28),
        rot: Math.round((Math.random() - 0.5) * 220),
      };
    });
    setParticles((prev) => [...prev.slice(-14), ...items]);
    const tid = window.setTimeout(() => {
      particleTimersRef.current.delete(tid);
      const ids = new Set(items.map((p) => p.id));
      setParticles((prev) => prev.filter((p) => !ids.has(p.id)));
    }, 1050);
    particleTimersRef.current.add(tid);
  }, []);

  function pickLine(kind: PetAction | "drag") {
    const list = SPEECH_BY_ACTION[kind];
    return list[Math.floor(Math.random() * list.length)];
  }

  // Initialize position + greeting wave + support ?hope=1 deep link from native desktop pet
  useEffect(() => {
    const defaultPos = clampPos(window.innerWidth - PET_W - 24, window.innerHeight - PET_H - 22);
    try {
      const saved = window.localStorage.getItem(STORAGE_POS);
      if (saved) {
        const parsed = JSON.parse(saved) as { x?: number; y?: number };
        if (typeof parsed.x === "number" && typeof parsed.y === "number") {
          setPos(clampPos(parsed.x, parsed.y));
        } else {
          setPos(defaultPos);
        }
      } else {
        setPos(defaultPos);
      }
    } catch {
      setPos(defaultPos);
    }
    setMounted(true);

    if (new URLSearchParams(window.location.search).get("hope") === "1") {
      setHopeOpen(true);
    } else {
      // Friendly opening wave so users immediately see her articulated hand waving!
      setAction("wave");
      actionTimerRef.current = window.setTimeout(() => {
        actionTimerRef.current = 0;
        setAction("idle");
      }, 2600);
    }

    bubbleTimerRef.current = window.setTimeout(() => {
      bubbleTimerRef.current = 0;
      setShowBubble(false);
    }, 7000);

    function onResize() {
      setPos((prev) => clampPos(prev.x, prev.y));
    }
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
      if (actionTimerRef.current) window.clearTimeout(actionTimerRef.current);
      if (clickDelayTimerRef.current) window.clearTimeout(clickDelayTimerRef.current);
      particleTimersRef.current.forEach((tid) => window.clearTimeout(tid));
      particleTimersRef.current.clear();
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // Lightweight cursor gaze tracking (Live2D / 0xPD33/mascots style, throttled to ~16Hz to stay zero-jank)
  useEffect(() => {
    if (!mounted || minimized) return;
    let lastEmit = 0;
    function onWinPointerMove(e: PointerEvent) {
      const now = performance.now();
      if (now - lastEmit < 60) return;
      lastEmit = now;
      const cur = posRef.current;
      const cx = cur.x + PET_W * 0.5;
      const cy = cur.y + PET_H * 0.42;
      const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / 360));
      const ny = Math.max(-1, Math.min(1, (e.clientY - cy) / 320));
      setLook({ x: nx, y: ny });
    }
    window.addEventListener("pointermove", onWinPointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", onWinPointerMove);
  }, [mounted, minimized]);

  // Subtle autonomous living behavior (Shimeji/VPet style: occasionally waves gently when idle)
  useEffect(() => {
    if (!mounted || minimized || action !== "idle" || dragging || menuOpen) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      if (Date.now() - lastInteractAtRef.current < 24000) return;
      lastInteractAtRef.current = Date.now();
      setAction("wave");
      actionTimerRef.current = window.setTimeout(() => {
        actionTimerRef.current = 0;
        setAction("idle");
      }, 2100);
    }, 9000);
    return () => window.clearInterval(id);
  }, [mounted, minimized, action, dragging, menuOpen]);

  // Close action menu on outside click or Escape, and manage keyboard focus cleanly
  useEffect(() => {
    if (!menuOpen) return;
    const firstItem = menuListRef.current?.querySelector<HTMLElement>("[role='menuitem']");
    firstItem?.focus();
    function onDocPointer(event: PointerEvent) {
      if (petWrapRef.current && event.target instanceof Node && !petWrapRef.current.contains(event.target)) {
        setMenuOpen(false);
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        avatarBtnRef.current?.focus();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const items = Array.from(menuListRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? []);
        if (!items.length) return;
        event.preventDefault();
        const curIdx = items.indexOf(document.activeElement as HTMLElement);
        const nextIdx = event.key === "ArrowDown"
          ? (curIdx + 1) % items.length
          : (curIdx - 1 + items.length) % items.length;
        items[nextIdx]?.focus();
      }
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  // Autonomous patrol walking loop (pauses cleanly while menu is open or pointer is held)
  useEffect(() => {
    if (action !== "walk" || dragging || pointerHeld || minimized || menuOpen) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    let rafId = 0;
    let lastTs = performance.now();
    const speedPxPerSec = 64;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const cur = posRef.current;
      const maxX = Math.max(EDGE_MARGIN, window.innerWidth - PET_W - EDGE_MARGIN);
      const targetY = Math.max(EDGE_MARGIN, window.innerHeight - PET_H - 16);
      let nextX = cur.x + walkDirRef.current * speedPxPerSec * dt;
      if (nextX <= EDGE_MARGIN) {
        nextX = EDGE_MARGIN;
        walkDirRef.current = 1;
        setFacingLeft(false);
      } else if (nextX >= maxX) {
        nextX = maxX;
        walkDirRef.current = -1;
        setFacingLeft(true);
      }
      const dy = targetY - cur.y;
      const nextY = Math.abs(dy) > 1.5 ? cur.y + dy * Math.min(1, dt * 4) : targetY;
      setPos({ x: nextX, y: nextY });
      rafId = requestAnimationFrame(tick);
    };

    setFacingLeft(walkDirRef.current < 0);
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [action, dragging, minimized, menuOpen]);

  // 25-min Pomodoro Focus countdown (deadline-based to avoid background throttling drift)
  useEffect(() => {
    if (action !== "study" || studyLeft <= 0) return;
    const id = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((studyEndAtRef.current - Date.now()) / 1000));
      setStudyLeft(rem);
    }, 1000);
    return () => window.clearInterval(id);
  }, [action, studyLeft > 0]);

  useEffect(() => {
    if (action === "study" && studyLeft === 0 && studyCompletedRef.current) {
      studyCompletedRef.current = false;
      clearActionTimer();
      setAction("happy");
      spawnBurst("ginkgo", 12);
      say("太棒啦！25 分钟东吴专注打卡完成，休息 5 分钟奖励自己吧！", 8000);
      actionTimerRef.current = window.setTimeout(() => {
        actionTimerRef.current = 0;
        setAction("idle");
      }, 2200);
    }
  }, [action, studyLeft, clearActionTimer, say, spawnBurst]);

  function triggerTransientAction(kind: "wave" | "jump" | "happy" | "poke" | "dance", durationMs = 2000) {
    lastInteractAtRef.current = Date.now();
    clearActionTimer();
    studyCompletedRef.current = false;
    setMenuOpen(false);
    setStudyLeft(0);
    setAction(kind);
    const freqMap: Record<typeof kind, number> = {
      wave: 587.33,
      jump: 659.25,
      happy: 783.99,
      poke: 880.0,
      dance: 739.99,
    };
    if (soundOn) playPentatonicChime(freqMap[kind]);
    const burstKind: Particle["kind"] =
      kind === "happy" ? "heart" : kind === "jump" || kind === "dance" ? "ginkgo" : "spark";
    spawnBurst(burstKind, kind === "jump" || kind === "dance" ? 11 : 8);
    say(pickLine(kind), 5000);
    actionTimerRef.current = window.setTimeout(() => {
      actionTimerRef.current = 0;
      setAction("idle");
    }, durationMs);
  }

  function drawFortuneSlip() {
    lastInteractAtRef.current = Date.now();
    clearActionTimer();
    setMenuOpen(false);
    if (soundOn) playPentatonicChime(880);
    spawnBurst("ginkgo", 11);
    const slip = FORTUNE_SLIPS[Math.floor(Math.random() * FORTUNE_SLIPS.length)];
    say(slip, 7500);
    setAction("happy");
    actionTimerRef.current = window.setTimeout(() => {
      actionTimerRef.current = 0;
      setAction("idle");
    }, 1800);
  }

  function toggleSpriteForm() {
    lastInteractAtRef.current = Date.now();
    setMenuOpen(false);
    if (soundOn) playPentatonicChime(523.25);
    spawnBurst("spark", 7);
    setSpriteForm((prev) => {
      const next = prev === "chibi" ? "full" : "chibi";
      say(next === "full" ? "切换为「白金东吴星穹守护灵 · 全立绘」啦！" : "变回软萌「Q 版骨骼小桌宠」～");
      return next;
    });
  }

  function toggleWalk() {
    lastInteractAtRef.current = Date.now();
    clearActionTimer();
    studyCompletedRef.current = false;
    setMenuOpen(false);
    if (action === "walk") {
      setAction("idle");
      setFacingLeft(false);
      say("好哒，停下来安静陪你学习～");
    } else {
      setStudyLeft(0);
      setAction("walk");
      say(pickLine("walk"));
    }
  }

  function toggleStudy() {
    lastInteractAtRef.current = Date.now();
    clearActionTimer();
    setMenuOpen(false);
    if (action === "study") {
      studyCompletedRef.current = false;
      studyEndAtRef.current = 0;
      setAction("idle");
      setStudyLeft(0);
      say("已结束本次专注时钟，随时再叫我陪你自习！");
    } else {
      studyCompletedRef.current = true;
      studyEndAtRef.current = Date.now() + POMODORO_SECONDS * 1000;
      setAction("study");
      setStudyLeft(POMODORO_SECONDS);
      setFacingLeft(false);
      spawnBurst("spark", 6);
      say(pickLine("study"), 6000);
    }
  }

  function toggleSleep() {
    lastInteractAtRef.current = Date.now();
    clearActionTimer();
    studyCompletedRef.current = false;
    setMenuOpen(false);
    if (action === "sleep") {
      setAction("happy");
      spawnBurst("spark", 6);
      say("醒来啦！元气值 100%，继续加油！");
      actionTimerRef.current = window.setTimeout(() => {
        actionTimerRef.current = 0;
        setAction("idle");
      }, 1600);
    } else {
      setStudyLeft(0);
      setAction("sleep");
      setFacingLeft(false);
      say(pickLine("sleep"), 5000);
    }
  }

  function openHopeCorner() {
    lastInteractAtRef.current = Date.now();
    setMenuOpen(false);
    setHopeOpen(true);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (dragState.current.active) return;
    lastInteractAtRef.current = Date.now();
    setPointerHeld(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    suppressClickRef.current = false;
    dragState.current = {
      active: true,
      moved: false,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      originX: posRef.current.x,
      originY: posRef.current.y,
    };
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const state = dragState.current;
    if (!state.active || state.pointerId !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) > 6) {
      state.moved = true;
      suppressClickRef.current = true;
      if (clickDelayTimerRef.current) {
        window.clearTimeout(clickDelayTimerRef.current);
        clickDelayTimerRef.current = 0;
      }
      setDragging(true);
      setMenuOpen(false);
      say(pickLine("drag"), 3200);
    }
    if (state.moved) {
      const vx = event.clientX - state.lastX;
      state.lastX = event.clientX;
      setDragTilt(Math.max(-18, Math.min(18, vx * 1.6)));
      setPos(clampPos(state.originX + dx, state.originY + dy));
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const state = dragState.current;
    if (!state.active || state.pointerId !== event.pointerId) return;
    state.active = false;
    state.pointerId = -1;
    setPointerHeld(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (state.moved) {
      setDragging(false);
      setDragTilt(0);
      const next = clampPos(state.originX + (event.clientX - state.startX), state.originY + (event.clientY - state.startY));
      setPos(next);
      say("落地安全！手脚站稳继续陪你奋斗～", 2600);
      try {
        window.localStorage.setItem(STORAGE_POS, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors.
      }
    }
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLButtonElement>) {
    const state = dragState.current;
    if (!state.active || state.pointerId !== event.pointerId) return;
    state.active = false;
    state.pointerId = -1;
    setPointerHeld(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (state.moved) {
      setDragging(false);
      setDragTilt(0);
      setPos(clampPos(state.originX, state.originY));
    }
    suppressClickRef.current = false;
  }

  function handleAvatarClick(event: ReactMouseEvent<HTMLButtonElement>) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    lastInteractAtRef.current = Date.now();
    // Keyboard activation (detail === 0) cancels pending click and opens menu immediately
    if (event.detail === 0) {
      if (clickDelayTimerRef.current) {
        window.clearTimeout(clickDelayTimerRef.current);
        clickDelayTimerRef.current = 0;
      }
      setShowBubble(false);
      setMenuOpen((prev) => !prev);
      return;
    }
    if (clickDelayTimerRef.current) window.clearTimeout(clickDelayTimerRef.current);
    clickDelayTimerRef.current = window.setTimeout(() => {
      clickDelayTimerRef.current = 0;
      setShowBubble(false);
      setMenuOpen((prev) => !prev);
    }, 200);
  }

  function handleAvatarDoubleClick(event: ReactMouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (clickDelayTimerRef.current) {
      window.clearTimeout(clickDelayTimerRef.current);
      clickDelayTimerRef.current = 0;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const relY = (event.clientY - rect.top) / Math.max(1, rect.height);
    const rawRelX = (event.clientX - rect.left) / Math.max(1, rect.width);
    const relX = facingLeft ? 1 - rawRelX : rawRelX;

    // VPet-style anatomical hit zones (mirror-aware): ginkgo sprite / head pat / tummy poke!
    const onGinkgo = spriteForm === "chibi" ? relX > 0.68 && relY < 0.42 : relX < 0.34 && relY < 0.34;
    if (onGinkgo) {
      triggerTransientAction("jump", 1800);
    } else if (relY < 0.48) {
      triggerTransientAction("happy", 2000);
    } else {
      triggerTransientAction("poke", 1600);
    }
  }

  if (!mounted) return null;

  const viewportW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const viewportH = typeof window !== "undefined" ? window.innerHeight : 800;
  const panelOnLeft = pos.x > viewportW * 0.48;
  const spaceAbove = Math.max(0, pos.y - 14);
  const spaceBelow = Math.max(0, viewportH - (pos.y + PET_H) - 14);
  const panelBelow = spaceBelow > spaceAbove && spaceAbove < 280;
  const menuMaxHeight = Math.max(150, Math.min(390, Math.floor(panelBelow ? spaceBelow : spaceAbove)));
  const rigAction: RigAction = dragging ? "drag" : action;

  return (
    <>
      {minimized ? (
        <button
          type="button"
          className="jn-mascot-dock"
          onClick={() => {
            setMinimized(false);
            triggerTransientAction("wave", 2200);
          }}
          aria-label="唤回东吴桌宠苏小吴"
        >
          <Sparkles size={15} />
          <span>唤回苏小吴</span>
        </button>
      ) : (
        <div
          ref={petWrapRef}
          className={`jn-mascot-pet is-${action} ${dragging ? "is-dragging" : ""}`}
          style={{ transform: `translate3d(${pos.x}px, ${pos.y}px, 0)` }}
          onMouseEnter={() => {
            if (!dragging && !menuOpen) setShowBubble(true);
          }}
          onMouseLeave={() => {
            if (!menuOpen && !bubbleTimerRef.current) setShowBubble(false);
          }}
        >
          {/* Floating Pomodoro focus pill or Zzz badge */}
          {action === "study" && studyLeft > 0 && (
            <div className="jn-pet-status-pill" role="timer" aria-live="off">
              <Timer size={11} /> 专注 {formatClock(studyLeft)}
            </div>
          )}
          {action === "sleep" && (
            <div className="jn-pet-zzz" aria-hidden="true">
              <span>Z</span><span>z</span><span>z</span>
            </div>
          )}

          {/* Burst particles (ginkgo leaves / hearts / sparkles) */}
          {particles.length > 0 && (
            <div className="jn-pet-particles" aria-hidden="true">
              {particles.map((p) => (
                <span
                  key={p.id}
                  className={`jn-pet-particle kind-${p.kind}`}
                  style={{
                    ["--dx" as string]: `${p.dx}px`,
                    ["--dy" as string]: `${p.dy}px`,
                    ["--rot" as string]: `${p.rot}deg`,
                  }}
                >
                  {p.kind === "ginkgo" ? "🍂" : p.kind === "heart" ? "♥" : "✦"}
                </span>
              ))}
            </div>
          )}

          {/* Speech bubble */}
          {showBubble && !menuOpen && (
            <div
              className={`jn-mascot-bubble ${panelOnLeft ? "is-left" : "is-right"} ${pos.y < 110 ? "is-below" : ""}`}
              role="status"
            >
              <Sparkles size={12} className="mt-0.5 shrink-0 text-[#A67626]" />
              <span>{speech}</span>
            </div>
          )}

          {/* Interactive Behavior Action Menu */}
          {menuOpen && !dragging && (
            <div
              className={`jn-pet-menu ${panelOnLeft ? "is-left" : "is-right"} ${panelBelow ? "is-below" : ""}`}
              style={{ maxHeight: `${menuMaxHeight}px` }}
              role="menu"
              aria-label="苏小吴桌宠互动行为菜单"
            >
              <header className="jn-pet-menu-head">
                <span className="font-serif text-xs font-bold text-[#8E1F32]">苏小吴 · 互动行为</span>
                <button
                  type="button"
                  className="jn-pet-menu-close"
                  aria-label="关闭互动菜单"
                  onClick={() => setMenuOpen(false)}
                >
                  <X size={12} />
                </button>
              </header>
              <div className="jn-pet-menu-list" ref={menuListRef}>
                <button type="button" role="menuitem" className="jn-pet-menu-item is-hope" onClick={openHopeCorner}>
                  <Flame size={14} /> <span>打开「希望角」东吴燃志殿</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={drawFortuneSlip}>
                  <ScrollText size={14} /> <span>抽一支东吴今日运势签</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={toggleWalk}>
                  <Footprints size={14} /> <span>{action === "walk" ? "暂停桌面漫步" : "开启桌面漫步巡游（迈腿摆臂）"}</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("wave", 2400)}>
                  <Hand size={14} /> <span>招手打招呼</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("dance", 3400)}>
                  <Music size={14} /> <span>东吴元气加油舞</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("jump", 1800)}>
                  <Sparkles size={14} /> <span>轻功跳跃 · 撒东吴银杏</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("happy", 2000)}>
                  <Heart size={14} /> <span>摸摸头 · 笑眼元气互动</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={toggleStudy}>
                  <Timer size={14} /> <span>{action === "study" ? "结束 25 分钟自习" : "25 分钟东吴专注自习"}</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={toggleSleep}>
                  <Moon size={14} /> <span>{action === "sleep" ? "叫醒苏小吴" : "打个小盹休息会儿"}</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={toggleSpriteForm}>
                  <Wand2 size={14} /> <span>切换形态（当前：{spriteForm === "chibi" ? "Q版" : "星穹立绘"}）</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => setSoundOn((v) => !v)}>
                  {soundOn ? <Volume2 size={14} /> : <VolumeX size={14} />} <span>古筝互动音效：{soundOn ? "开" : "关"}</span>
                </button>
                <a
                  role="menuitem"
                  href={assetUrl("/downloads/su-xiaowu-desktop-pet.zip")}
                  download="su-xiaowu-desktop-pet.zip"
                  className="jn-pet-menu-item is-desktop"
                  onClick={() => {
                    setMenuOpen(false);
                    say("已开始下载 Windows 骨骼动效永久桌面版！解压双击即可脱离浏览器常驻桌面～", 7000);
                  }}
                >
                  <Download size={14} /> <span>下载 Windows 永久桌面版</span>
                </a>
                <button
                  type="button"
                  role="menuitem"
                  className="jn-pet-menu-item is-muted"
                  onClick={() => {
                    setMenuOpen(false);
                    setMinimized(true);
                  }}
                >
                  <EyeOff size={14} /> <span>暂时收起桌宠</span>
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            className="jn-mascot-hide"
            aria-label="暂时收起桌宠苏小吴"
            title="暂时收起苏小吴"
            onClick={(event) => {
              event.stopPropagation();
              setMenuOpen(false);
              setMinimized(true);
            }}
          >
            <X size={11} />
          </button>

          <button
            ref={avatarBtnRef}
            type="button"
            className="jn-mascot-avatar"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="东吴骨骼桌宠苏小吴：单击打开行为菜单，双击头顶摸头或双击腰部戳一戳，按住拎起可自由拖动"
            title="单击打开行为菜单 · 双击头顶摸头 / 双击身体戳一戳 · 按住拎起拖动"
            onClick={handleAvatarClick}
            onDoubleClick={handleAvatarDoubleClick}
            onContextMenu={(event) => {
              event.preventDefault();
              if (clickDelayTimerRef.current) {
                window.clearTimeout(clickDelayTimerRef.current);
                clickDelayTimerRef.current = 0;
              }
              setShowBubble(false);
              setMenuOpen((prev) => !prev);
            }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onLostPointerCapture={handlePointerCancel}
          >
            <MascotRigCanvas
              form={spriteForm}
              action={rigAction}
              facingLeft={facingLeft}
              dragTilt={dragTilt}
              lookX={look.x}
              lookY={look.y}
              width={CANVAS_W}
              height={CANVAS_H}
            />
            <span className="jn-mascot-badge">
              <Sparkles size={10} />{" "}
              {dragging
                ? "被拎起啦"
                : action === "study"
                  ? "自习中"
                  : action === "walk"
                    ? "巡游中"
                    : action === "dance"
                      ? "加油舞"
                      : action === "sleep"
                        ? "小憩中"
                        : "苏小吴"}
            </span>
          </button>
        </div>
      )}

      <HopeCornerModal open={hopeOpen} onClose={() => setHopeOpen(false)} onNavigate={onNavigate} />
    </>
  );
}
