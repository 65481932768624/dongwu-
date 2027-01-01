"use client";

import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  Candy,
  ChevronUp,
  Download,
  EyeOff,
  Flame,
  Footprints,
  Hand,
  Heart,
  Maximize2,
  Moon,
  MousePointerClick,
  Music,
  RotateCw,
  ScrollText,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from "lucide-react";
import { HopeCornerModal } from "./HopeCornerModal";
import { MascotRigCanvas, type RigAction } from "./MascotRigCanvas";
import {
  bondLevel,
  clampPos,
  composerPlacement,
  EDGE_MARGIN,
  formatClock,
  FORTUNE_SLIPS,
  petAssetUrl as assetUrl,
  playPentatonicChime,
  POMODORO_SECONDS,
  SIZE_SPECS,
  SPEECH_BY_ACTION,
  STORAGE_BOND,
  STORAGE_POS,
  type Particle,
  type PetAction,
  type PetSizeKey,
} from "./mascot/petConfig";

export function DongwuMascotPet({
  onNavigate, reading = false, defaultExpanded = false, avoidRightPx = 0,
}: {
  reading?: boolean;
  defaultExpanded?: boolean;
  avoidRightPx?: number;
  onNavigate?: (view: "chat" | "grad_paths" | "competitions" | "companies") => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [dockChoice, setMinimized] = useState<boolean | undefined>(defaultExpanded ? false : undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hopeOpen, setHopeOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [flinging, setFlinging] = useState(false);
  const [pointerHeld, setPointerHeld] = useState(false);
  const [dragTilt, setDragTilt] = useState(0);
  const [action, setAction] = useState<PetAction>("idle");
  const minimized = dockChoice ?? (reading && !dragging && !menuOpen);
  const [facingLeft, setFacingLeft] = useState(false);
  const [speech, setSpeech] = useState(SPEECH_BY_ACTION.wave[0]);
  const [showBubble, setShowBubble] = useState(true);
  const [particles, setParticles] = useState<Particle[]>([]);
  const [studyLeft, setStudyLeft] = useState(0);
  const [spriteForm, setSpriteForm] = useState<"chibi" | "full">("full");
  const [sizeKey, setSizeKey] = useState<PetSizeKey>("md");
  const [bondXp, setBondXp] = useState(12);
  const [soundOn, setSoundOn] = useState(true);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [look, setLook] = useState({ x: 0, y: 0 });

  const spec = SIZE_SPECS[sizeKey];
  const specRef = useRef(spec);
  specRef.current = spec;
  const posRef = useRef(pos);
  posRef.current = pos;
  const mouseRef = useRef({ x: 400, y: 400 });
  const flingVelRef = useRef({ vx: 0, vy: 0 });

  const petWrapRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const menuListRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef(false);
  const actionTimerRef = useRef<number>(0);
  const bubbleTimerRef = useRef<number>(0);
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

  const dragState = useRef({
    active: false,
    moved: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    vx: 0,
    vy: 0,
    originX: 0,
    originY: 0,
  });

  const say = useCallback((text: string, durationMs = 5200) => {
    setSpeech(text);
    setShowBubble(true);
    if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = window.setTimeout(() => {
      bubbleTimerRef.current = 0;
      setShowBubble(false);
    }, durationMs);
  }, []);

  const addBond = useCallback((delta: number) => {
    setBondXp((prev) => {
      const next = Math.min(200, prev + delta);
      try {
        window.localStorage.setItem(STORAGE_BOND, String(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  const spawnBurst = useCallback((kind: Particle["kind"], count = 10) => {
    const items: Particle[] = Array.from({ length: count }, (_, idx) => {
      const angle = (Math.PI * 2 * idx) / count + (Math.random() - 0.5) * 0.4;
      const dist = 58 + Math.random() * 54;
      return {
        id: particleIdRef.current++,
        kind,
        dx: Math.round(Math.cos(angle) * dist),
        dy: Math.round(Math.sin(angle) * dist - 34),
        rot: Math.round((Math.random() - 0.5) * 240),
      };
    });
    setParticles((prev) => [...prev.slice(-16), ...items]);
    const tid = window.setTimeout(() => {
      particleTimersRef.current.delete(tid);
      const ids = new Set(items.map((p) => p.id));
      setParticles((prev) => prev.filter((p) => !ids.has(p.id)));
    }, 1050);
    particleTimersRef.current.add(tid);
  }, []);

  function pickLine(kind: RigAction) {
    const list = SPEECH_BY_ACTION[kind];
    return list[Math.floor(Math.random() * list.length)];
  }

  // Initialize position, bond XP, opening wave, and ?hope=1 support
  useEffect(() => {
    const isMobile = window.innerWidth < 768;
    const initKey: PetSizeKey = isMobile ? "sm" : "md";
    setSizeKey(initKey);
    const s = SIZE_SPECS[initKey];
    // When a right-hand rail is present on desktop, dock gracefully in the bottom-left bamboo garden margin
    // so the mascot never occludes the chat composer, Send button, or right-hand snapshot/canvas rail.
    const preferLeftDock = !isMobile && avoidRightPx > 0 && window.innerWidth >= 1024;
    const footerClearance = 44;
    const defaultPos = preferLeftDock
      ? clampPos(36, window.innerHeight - s.h - footerClearance, s.w, s.h)
      : clampPos(window.innerWidth - s.w - 18, window.innerHeight - s.h - footerClearance, s.w, s.h);
    try {
      const saved = window.localStorage.getItem(STORAGE_POS);
      if (saved) {
        const parsed = JSON.parse(saved) as { x?: number; y?: number };
        if (typeof parsed.x === "number" && typeof parsed.y === "number") {
          const clamped = clampPos(parsed.x, parsed.y, s.w, s.h);
          const safeRight = !isMobile && avoidRightPx > 0 ? avoidRightPx + 18 : 18;
          const maxSafeX = Math.max(EDGE_MARGIN, window.innerWidth - s.w - safeRight);
          setPos({ x: preferLeftDock && clamped.x > 260 ? defaultPos.x : Math.min(clamped.x, maxSafeX), y: Math.min(clamped.y, window.innerHeight - s.h - footerClearance) });
        } else {
          setPos(defaultPos);
        }
      } else {
        setPos(defaultPos);
      }
      const savedBond = Number(window.localStorage.getItem(STORAGE_BOND));
      if (Number.isFinite(savedBond) && savedBond > 0) setBondXp(savedBond);
    } catch {
      setPos(defaultPos);
    }
    setMounted(true);

    if (new URLSearchParams(window.location.search).get("hope") === "1") {
      setHopeOpen(true);
    } else {
      setAction("wave");
      actionTimerRef.current = window.setTimeout(() => {
        actionTimerRef.current = 0;
        setAction("idle");
      }, 3200);
    }

    bubbleTimerRef.current = window.setTimeout(() => {
      bubbleTimerRef.current = 0;
      setShowBubble(false);
    }, 7500);

    function onResize() {
      const curSpec = specRef.current;
      setPos((prev) => clampPos(prev.x, prev.y, curSpec.w, curSpec.h));
    }
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
      if (actionTimerRef.current) window.clearTimeout(actionTimerRef.current);
      particleTimersRef.current.forEach((tid) => window.clearTimeout(tid));
      particleTimersRef.current.clear();
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // Automatically glide clear of an open right-hand snapshot/canvas rail without blocking user drags.
  useEffect(() => {
    if (!mounted || dragging || flinging || avoidRightPx <= 0 || window.innerWidth <= 980) return;
    const s = specRef.current;
    const maxSafeX = Math.max(EDGE_MARGIN, window.innerWidth - s.w - avoidRightPx - 18);
    setPos(prev => {
      if (prev.x <= maxSafeX) return prev;
      // Dock cleanly into the bottom-left bamboo margin instead of colliding with the center composer.
      return { x: window.innerWidth >= 1024 ? 36 : maxSafeX, y: Math.min(prev.y, window.innerHeight - s.h - 44) };
    });
  }, [mounted, avoidRightPx, dragging, flinging]);

  // Cursor gaze tracking & chase target coordinates
  useEffect(() => {
    if (!mounted || minimized) return;
    let lastEmit = 0;
    function onWinPointerMove(e: PointerEvent) {
      mouseRef.current = { x: e.clientX, y: e.clientY };
      const now = performance.now();
      if (now - lastEmit < 55) return;
      lastEmit = now;
      const cur = posRef.current;
      const curSpec = specRef.current;
      const cx = cur.x + curSpec.w * 0.5;
      const cy = cur.y + curSpec.h * 0.35;
      const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / 340));
      const ny = Math.max(-1, Math.min(1, (e.clientY - cy) / 300));
      setLook({ x: nx, y: ny });
    }
    window.addEventListener("pointermove", onWinPointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", onWinPointerMove);
  }, [mounted, minimized]);

  // Lively autonomous idle behaviors (periodically waves, casts a tiny sparkle, or does a mini dance)
  useEffect(() => {
    if (!mounted || minimized || action !== "idle" || dragging || flinging || menuOpen) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      if (Date.now() - lastInteractAtRef.current < 14000) return;
      lastInteractAtRef.current = Date.now();
      const picks: Array<{ act: PetAction; ms: number }> = [
        { act: "wave", ms: 2400 },
        { act: "spin", ms: 1600 },
        { act: "cast", ms: 2200 },
      ];
      const chosen = picks[Math.floor(Math.random() * picks.length)];
      setAction(chosen.act);
      actionTimerRef.current = window.setTimeout(() => {
        actionTimerRef.current = 0;
        setAction("idle");
      }, chosen.ms);
    }, 6500);
    return () => window.clearInterval(id);
  }, [mounted, minimized, action, dragging, flinging, menuOpen]);

  // Menu close on outside click / Escape / arrow-key nav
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
        menuBtnRef.current?.focus();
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

  // Shimeji-style Fling / Throw parabolic bounce physics!
  useEffect(() => {
    if (!flinging || dragging || minimized) return;
    let rafId = 0;
    let lastTs = performance.now();
    const gravity = 1550;

    const step = (now: number) => {
      const dt = Math.min(0.04, (now - lastTs) / 1000);
      lastTs = now;
      const s = specRef.current;
      const maxX = Math.max(EDGE_MARGIN, window.innerWidth - s.w - EDGE_MARGIN);
      const floorY = Math.max(EDGE_MARGIN, window.innerHeight - s.h - EDGE_MARGIN);
      const v = flingVelRef.current;
      const cur = posRef.current;

      v.vy += gravity * dt;
      let nx = cur.x + v.vx * dt;
      let ny = cur.y + v.vy * dt;

      if (nx <= EDGE_MARGIN) {
        nx = EDGE_MARGIN;
        v.vx = Math.abs(v.vx) * 0.62;
      } else if (nx >= maxX) {
        nx = maxX;
        v.vx = -Math.abs(v.vx) * 0.62;
      }
      if (ny <= EDGE_MARGIN) {
        ny = EDGE_MARGIN;
        v.vy = Math.abs(v.vy) * 0.45;
      }

      if (ny >= floorY) {
        ny = floorY;
        if (Math.abs(v.vy) > 220) {
          v.vy = -v.vy * 0.42;
          v.vx *= 0.72;
        } else {
          setPos({ x: nx, y: ny });
          setFlinging(false);
          setDragTilt(0);
          spawnBurst("spark", 8);
          say("轻功滑翔稳稳落地！手脚站好继续陪你奋斗～", 3200);
          try {
            window.localStorage.setItem(STORAGE_POS, JSON.stringify({ x: nx, y: ny }));
          } catch {
            // Ignore storage quota.
          }
          return;
        }
      }

      setDragTilt(Math.max(-24, Math.min(24, v.vx * 0.025)));
      setPos({ x: nx, y: ny });
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [flinging, dragging, minimized, say, spawnBurst]);

  // Patrol Walking OR Chase-Cursor playful running loop!
  useEffect(() => {
    if ((action !== "walk" && action !== "chase") || dragging || flinging || pointerHeld || minimized || menuOpen) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const s = specRef.current;
      const cur = posRef.current;
      const maxX = Math.max(EDGE_MARGIN, window.innerWidth - s.w - EDGE_MARGIN);
      const maxY = Math.max(EDGE_MARGIN, window.innerHeight - s.h - EDGE_MARGIN);

      if (action === "chase") {
        const tx = Math.max(EDGE_MARGIN, Math.min(maxX, mouseRef.current.x - s.w * 0.5));
        const ty = Math.max(EDGE_MARGIN, Math.min(maxY, mouseRef.current.y - s.h * 0.45));
        const dx = tx - cur.x;
        const dy = ty - cur.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 28) {
          const speed = Math.min(240, 120 + dist * 0.55);
          setFacingLeft(dx < -4);
          setPos({
            x: cur.x + (dx / dist) * speed * dt,
            y: cur.y + (dy / dist) * speed * dt,
          });
        }
      } else {
        const speedPxPerSec = 82;
        const targetY = Math.max(EDGE_MARGIN, window.innerHeight - s.h - 14);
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
      }
      rafId = requestAnimationFrame(tick);
    };

    if (action === "walk") setFacingLeft(walkDirRef.current < 0);
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [action, dragging, flinging, pointerHeld, minimized, menuOpen]);

  // 25-min Pomodoro countdown (deadline timestamp)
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
      addBond(10);
      spawnBurst("ginkgo", 14);
      say("太棒啦！25 分钟东吴专注打卡完成，亲密度 +10，休息 5 分钟奖励自己吧！", 8000);
      actionTimerRef.current = window.setTimeout(() => {
        actionTimerRef.current = 0;
        setAction("idle");
      }, 2400);
    }
  }, [action, studyLeft, clearActionTimer, say, spawnBurst, addBond]);

  function triggerTransientAction(
    kind: "wave" | "jump" | "spin" | "happy" | "poke" | "dance" | "eat" | "cast",
    durationMs = 2400,
    xpDelta = 2,
  ) {
    lastInteractAtRef.current = Date.now();
    clearActionTimer();
    studyCompletedRef.current = false;
    setMenuOpen(false);
    setStudyLeft(0);
    setAction(kind);
    addBond(xpDelta);

    const freqMap: Record<typeof kind, number> = {
      wave: 587.33,
      jump: 659.25,
      spin: 783.99,
      happy: 783.99,
      poke: 880.0,
      dance: 739.99,
      eat: 698.46,
      cast: 523.25,
    };
    if (soundOn) playPentatonicChime(freqMap[kind]);
    const burstKind: Particle["kind"] =
      kind === "happy" || kind === "eat"
        ? "heart"
        : kind === "dance"
          ? "note"
          : kind === "jump" || kind === "spin"
            ? "ginkgo"
            : "spark";
    spawnBurst(burstKind, kind === "cast" || kind === "dance" || kind === "spin" ? 13 : 9);
    say(pickLine(kind), 5200);
    actionTimerRef.current = window.setTimeout(() => {
      actionTimerRef.current = 0;
      setAction("idle");
    }, durationMs);
  }

  function drawFortuneSlip() {
    lastInteractAtRef.current = Date.now();
    clearActionTimer();
    setMenuOpen(false);
    addBond(2);
    if (soundOn) playPentatonicChime(880);
    spawnBurst("ginkgo", 12);
    const slip = FORTUNE_SLIPS[Math.floor(Math.random() * FORTUNE_SLIPS.length)];
    say(slip, 7500);
    setAction("cast");
    actionTimerRef.current = window.setTimeout(() => {
      actionTimerRef.current = 0;
      setAction("idle");
    }, 2100);
  }

  function toggleSpriteForm() {
    lastInteractAtRef.current = Date.now();
    setMenuOpen(false);
    if (soundOn) playPentatonicChime(523.25);
    spawnBurst("spark", 9);
    setSpriteForm((prev) => {
      const next = prev === "chibi" ? "full" : "chibi";
      say(next === "full" ? "切换为「白金东吴星穹守护灵 · 全立绘」啦！" : "变回软萌「白金星穹 · Q 版大头萌宠」～");
      return next;
    });
  }

  function cycleSize() {
    const order: PetSizeKey[] = ["sm", "md", "lg"];
    const next = order[(order.indexOf(sizeKey) + 1) % order.length];
    setSizeKey(next);
    const ns = SIZE_SPECS[next];
    setPos((prev) => clampPos(prev.x, prev.y, ns.w, ns.h));
    say(`已切换为「${ns.label}」尺寸，手脚动作更清晰啦！`, 3400);
  }

  function toggleMode(mode: "walk" | "chase") {
    lastInteractAtRef.current = Date.now();
    clearActionTimer();
    studyCompletedRef.current = false;
    setMenuOpen(false);
    if (action === mode) {
      setAction("idle");
      setFacingLeft(false);
      say("好哒，停下来安静陪你学习～");
    } else {
      setStudyLeft(0);
      setAction(mode);
      addBond(2);
      say(pickLine(mode));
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
      spawnBurst("spark", 8);
      say(pickLine("study"), 6000);
    }
  }

  function toggleSleep() {
    lastInteractAtRef.current = Date.now();
    clearActionTimer();
    studyCompletedRef.current = false;
    setMenuOpen(false);
    if (action === "sleep") {
      triggerTransientAction("wave", 2000, 1);
    } else {
      setStudyLeft(0);
      setAction("sleep");
      setFacingLeft(false);
      say(pickLine("sleep"), 5000);
    }
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (dragState.current.active) return;
    lastInteractAtRef.current = Date.now();
    setPointerHeld(true);
    setFlinging(false);
    event.currentTarget.setPointerCapture(event.pointerId);
    suppressClickRef.current = false;
    dragState.current = {
      active: true,
      moved: false,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      vx: 0,
      vy: 0,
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
      setDragging(true);
      setMenuOpen(false);
      say(pickLine("drag"), 3400);
    }
    if (state.moved) {
      const vx = event.clientX - state.lastX;
      const vy = event.clientY - state.lastY;
      state.vx = state.vx * 0.55 + vx * 28;
      state.vy = state.vy * 0.55 + vy * 28;
      state.lastX = event.clientX;
      state.lastY = event.clientY;
      setDragTilt(Math.max(-22, Math.min(22, vx * 1.9)));
      setPos(clampPos(state.originX + dx, state.originY + dy, specRef.current.w, specRef.current.h));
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
      // Fast release triggers playful parabolic throw & wall bounce!
      if (Math.hypot(state.vx, state.vy) > 420) {
        flingVelRef.current = {
          vx: Math.max(-1100, Math.min(1100, state.vx)),
          vy: Math.max(-950, Math.min(450, state.vy)),
        };
        setFlinging(true);
        say(pickLine("fling"), 3200);
        return;
      }
      setDragTilt(0);
      const next = clampPos(
        state.originX + (event.clientX - state.startX),
        state.originY + (event.clientY - state.startY),
        specRef.current.w,
        specRef.current.h,
      );
      setPos(next);
      say("落地安全！手脚站稳继续陪你奋斗～", 2600);
      try {
        window.localStorage.setItem(STORAGE_POS, JSON.stringify(next));
      } catch {
        // Ignore storage errors.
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
      setPos(clampPos(state.originX, state.originY, specRef.current.w, specRef.current.h));
    }
    suppressClickRef.current = false;
  }

  // Instant tactile anatomical single-click interaction: click ANY part of her body to see immediate vivid limb motion!
  function handleBodyInteract(event: ReactMouseEvent<HTMLButtonElement>) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    lastInteractAtRef.current = Date.now();
    if (event.detail === 0) {
      setShowBubble(false);
      setMenuOpen((prev) => !prev);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const relY = (event.clientY - rect.top) / Math.max(1, rect.height);
    const rawRelX = (event.clientX - rect.left) / Math.max(1, rect.width);
    const relX = facingLeft ? 1 - rawRelX : rawRelX;

    // 4 intuitive body hit zones!
    if (relX < 0.36 && relY < 0.36) {
      triggerTransientAction("cast", 2800, 3);
    } else if (relY < 0.38) {
      triggerTransientAction("happy", 2200, 2);
    } else if (relY > 0.72) {
      triggerTransientAction("spin", 1700, 2);
    } else {
      triggerTransientAction("poke", 1900, 1);
    }
  }

  const [composerBounds, setComposerBounds] = useState<DOMRect>();
  useEffect(() => {
    if (!mounted || minimized) return;
    const findComposer = () =>
      document.querySelector(".aw-bottom") ?? (reading ? document.querySelector(".hub-layout:not([hidden]) .advisor-composer") : null);
    let currentComposer = findComposer();
    const measure = () => {
      currentComposer = findComposer();
      setComposerBounds(currentComposer?.getBoundingClientRect());
    };
    measure();
    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(document.body);
    if (currentComposer) resizeObserver.observe(currentComposer);
    const mutationObserver = new MutationObserver(() => {
      const next = findComposer();
      if (next !== currentComposer) {
        if (currentComposer) resizeObserver.unobserve(currentComposer);
        currentComposer = next;
        if (currentComposer) resizeObserver.observe(currentComposer);
        measure();
      }
    });
    const root = document.querySelector(".aw-root") ?? document.body;
    mutationObserver.observe(root, { childList: true, subtree: true });
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [mounted, reading, minimized, avoidRightPx]);

  if (!mounted) return null;
  const dock = reading && document.getElementById("advisor-pet-dock");
  const restore = (
    <button
      type="button"
      className="jn-mascot-dock"
      onClick={() => {
        setMinimized(false);
        triggerTransientAction("wave", 2400, 1);
      }}
      aria-label="唤回东吴星穹桌宠苏小吴"
    >
      <Sparkles size={15} />
      <span>唤回苏小吴</span>
    </button>
  );
  const viewportW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const viewportH = typeof window !== "undefined" ? window.innerHeight : 800;
  const { safeY, bubbleBelow } = composerPlacement(pos, spec, viewportH, composerBounds);
  const panelOnLeft = pos.x > viewportW * 0.45;
  const spaceAbove = Math.max(0, safeY - 14);
  const spaceBelow = Math.max(0, viewportH - (safeY + spec.h) - 14);
  const panelBelow = spaceBelow > spaceAbove && spaceAbove < 300;
  const menuMaxHeight = Math.max(165, Math.min(430, Math.floor(panelBelow ? spaceBelow : spaceAbove)));
  const rigAction: RigAction = dragging ? "drag" : flinging ? "fling" : action;
  const bond = bondLevel(bondXp);

  return (
    <>
      {minimized ? (dock ? createPortal(restore, dock) : restore) : (
        <div
          ref={petWrapRef}
          className={`jn-mascot-pet is-${action} ${dragging || flinging ? "is-dragging" : ""}`}
          style={{
            width: spec.w,
            height: spec.h,
            transform: `translate3d(${pos.x}px, ${safeY}px, 0)`,
          }}
          onMouseEnter={() => {
            if (!dragging && !menuOpen) setShowBubble(true);
          }}
          onMouseLeave={() => {
            if (!menuOpen && !bubbleTimerRef.current) setShowBubble(false);
          }}
        >
          {action === "study" && studyLeft > 0 && (
            <div className="jn-pet-status-pill" role="timer" aria-live="off">
              <Timer size={11} /> 伴读专注 {formatClock(studyLeft)}
            </div>
          )}
          {action === "sleep" && (
            <div className="jn-pet-zzz" aria-hidden="true">
              <span>Z</span><span>z</span><span>z</span>
            </div>
          )}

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
                  {p.kind === "ginkgo" ? "🍂" : p.kind === "heart" ? "♥" : p.kind === "note" ? "♪" : "✦"}
                </span>
              ))}
            </div>
          )}

          {showBubble && !menuOpen && (
            <div
              className={`jn-mascot-bubble ${panelOnLeft ? "is-left" : "is-right"} ${bubbleBelow ? "is-below" : ""}`}
              style={bubbleBelow ? { top: `${spec.h + 6}px` } : { bottom: `${spec.h + (action === "study" ? 26 : 6)}px` }}
              role="status"
            >
              <Sparkles size={12} className="mt-0.5 shrink-0 text-[#A67626]" />
              <span>{speech}</span>
            </div>
          )}

          {menuOpen && !dragging && (
            <div
              className={`jn-pet-menu ${panelOnLeft ? "is-left" : "is-right"} ${panelBelow ? "is-below" : ""}`}
              style={{
                maxHeight: `${menuMaxHeight}px`,
                ...(panelBelow ? { top: `${spec.h + 6}px`, bottom: "auto" } : { bottom: `${spec.h + 6}px`, top: "auto" }),
              }}
              role="menu"
              aria-label="苏小吴星穹桌宠互动行为菜单"
            >
              <header className="jn-pet-menu-head">
                <div className="min-w-0">
                  <div className="font-serif text-xs font-bold text-[#8E1F32]">
                    苏小吴 · Lv.{bond.lv} {bond.title}
                  </div>
                  <div className="mt-1 h-1.5 w-36 overflow-hidden rounded-full bg-[#EFE5D1]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#A52035] to-[#D99B30] transition-all duration-300"
                      style={{ width: `${bond.pct}%` }}
                    />
                  </div>
                </div>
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
                <button
                  type="button"
                  role="menuitem"
                  className="jn-pet-menu-item is-hope"
                  onClick={() => {
                    setMenuOpen(false);
                    setHopeOpen(true);
                  }}
                >
                  <Flame size={14} /> <span>打开「希望角」东吴燃志殿</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("eat", 2800, 5)}>
                  <Candy size={14} /> <span>投喂姑苏桂花糕（亲密 +5）</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("cast", 3200, 3)}>
                  <Sparkles size={14} /> <span>释放东吴星穹守护法阵</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("dance", 3800, 3)}>
                  <Music size={14} /> <span>跳一支东吴星穹应援舞</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("spin", 1800, 2)}>
                  <RotateCw size={14} /> <span>360° 轻功旋转空翻</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => toggleMode("chase")}>
                  <MousePointerClick size={14} /> <span>{action === "chase" ? "停止追逐鼠标" : "追逐鼠标嬉戏小跑"}</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => toggleMode("walk")}>
                  <Footprints size={14} /> <span>{action === "walk" ? "暂停桌面漫步" : "迈腿摆臂桌面巡游"}</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("wave", 2600, 2)}>
                  <Hand size={14} /> <span>挥舞广袖打招呼</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("happy", 2400, 2)}>
                  <Heart size={14} /> <span>摸摸头 · 笑眼元气互动</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={drawFortuneSlip}>
                  <ScrollText size={14} /> <span>抽一支东吴今日运势签</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={toggleStudy}>
                  <Timer size={14} /> <span>{action === "study" ? "结束 25 分钟捧卷伴读" : "25 分钟捧卷专注自习"}</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={toggleSleep}>
                  <Moon size={14} /> <span>{action === "sleep" ? "叫醒苏小吴" : "打个小盹休息会儿"}</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={toggleSpriteForm}>
                  <Wand2 size={14} /> <span>切换形态（当前：{spriteForm === "chibi" ? "星穹Q版" : "星穹立绘"}）</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={cycleSize}>
                  <Maximize2 size={14} /> <span>切换大小（当前：{spec.label}）</span>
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
                    say("已开始下载 Windows 永久常驻桌面版（含方案C立绘+同款Q版骨骼）！", 7000);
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

          {/* Interactive full-body area: single-click any body part for immediate vivid limb reactions, drag & fling freely! */}
          <button
            type="button"
            className="jn-mascot-avatar"
            aria-label="点击苏小吴头顶摸头、点星灵施法、点裙摆戳一戳、点脚丫旋转空翻；按住可拎起拖曳或抛出"
            title="点头部摸头 · 点星灵施法 · 点腰间戳痒 · 点脚尖空翻 · 按住可拎起抛出 · 右键开菜单"
            onClick={handleBodyInteract}
            onContextMenu={(event) => {
              event.preventDefault();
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
              width={spec.cw}
              height={spec.ch}
            />
          </button>

          {/* Dedicated bottom pill to toggle the 17-item interactive action menu cleanly */}
          <button
            ref={menuBtnRef}
            type="button"
            className="jn-mascot-badge jn-mascot-menu-pill"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="打开苏小吴互动菜单"
            onClick={(event) => {
              event.stopPropagation();
              setShowBubble(false);
              setMenuOpen((prev) => !prev);
            }}
          >
            <Sparkles size={10} />
            <span>
              {dragging
                ? "拎起来啦"
                : flinging
                  ? "轻功起飞"
                  : action === "study"
                    ? "伴读中"
                    : action === "walk"
                      ? "巡游中"
                      : action === "chase"
                        ? "追鼠标"
                        : action === "dance"
                          ? "应援舞"
                          : action === "cast"
                            ? "星穹阵"
                            : action === "eat"
                              ? "吃糕点"
                              : action === "sleep"
                                ? "小憩中"
                                : "互动菜单"}
            </span>
            <ChevronUp size={11} className={menuOpen ? "rotate-180 transition-transform" : "transition-transform"} />
          </button>
        </div>
      )}

      <HopeCornerModal open={hopeOpen} onClose={() => setHopeOpen(false)} onNavigate={onNavigate} />
    </>
  );
}
