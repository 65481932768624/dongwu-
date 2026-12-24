"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  Download,
  Flame,
  Footprints,
  Heart,
  Moon,
  Sparkles,
  Timer,
  X,
  EyeOff,
} from "lucide-react";
import { HopeCornerModal } from "./HopeCornerModal";

function assetUrl(path: string) {
  const prefix = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  return `${prefix}${path}`;
}

type PetAction = "idle" | "walk" | "jump" | "happy" | "study" | "sleep";

interface Particle {
  id: number;
  kind: "ginkgo" | "heart" | "spark";
  dx: number;
  dy: number;
  rot: number;
}

const SPEECH_BY_ACTION: Record<PetAction, string[]> = {
  idle: [
    "点我打开互动菜单！想散步、自习还是去「希望角」？",
    "按住我可以拖到屏幕任意角落，松手陪你继续奋斗～",
    "天赐庄的钟声在等你上岸，今天也要元气满满呀！",
  ],
  walk: [
    "哒哒哒～苏小吴正在巡逻校园，替你赶走摸鱼怪！",
    "沿着东吴小径散散步，思路也会更清晰哦～",
  ],
  jump: [
    "嘿咻！接住这一把天赐庄的金秋银杏，好运加满！",
    "轻功起跳！祝你绩点飙升、竞赛拿奖、稳稳上岸！",
  ],
  happy: [
    "嘿嘿，谢谢摸头！苏小吴把双倍好运分给你！",
    "被夸奖啦～今天也要一起把目标拿下呀！",
  ],
  study: [
    "东吴专注模式已开启！25 分钟内我们一起静心冲刺！",
    "嘘——认真刷题中，苏小吴就在旁边陪着你！",
  ],
  sleep: [
    "呼噜呼噜…小憩片刻，醒来继续元气战斗 Zzz…",
    "学累了也要记得劳逸结合呀…Zzz…",
  ],
};

const STORAGE_POS = "soopath-mascot-pos-v12";
const PET_W = 104;
const PET_H = 122;
const EDGE_MARGIN = 14;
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
  onNavigate?: (view: "chat" | "grad_paths" | "competitions" | "companies") => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hopeOpen, setHopeOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragTilt, setDragTilt] = useState(0);
  const [action, setAction] = useState<PetAction>("idle");
  const [facingLeft, setFacingLeft] = useState(false);
  const [speech, setSpeech] = useState(SPEECH_BY_ACTION.idle[0]);
  const [showBubble, setShowBubble] = useState(true);
  const [particles, setParticles] = useState<Particle[]>([]);
  const [studyLeft, setStudyLeft] = useState(0);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  const posRef = useRef(pos);
  posRef.current = pos;
  const petWrapRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef(false);
  const actionTimerRef = useRef<number>(0);
  const bubbleTimerRef = useRef<number>(0);
  const particleTimersRef = useRef<Set<number>>(new Set());
  const particleIdRef = useRef(1);
  const walkDirRef = useRef<-1 | 1>(-1);
  const studyCompletedRef = useRef(false);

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
      const dist = 46 + Math.random() * 44;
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

  // Initialize position + support ?hope=1 deep link from native desktop pet
  useEffect(() => {
    const defaultPos = clampPos(window.innerWidth - PET_W - 26, window.innerHeight - PET_H - 30);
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
    }

    bubbleTimerRef.current = window.setTimeout(() => {
      bubbleTimerRef.current = 0;
      setShowBubble(false);
    }, 7500);

    function onResize() {
      setPos((prev) => clampPos(prev.x, prev.y));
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

  // Close action menu on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return;
    function onDocPointer(event: PointerEvent) {
      if (petWrapRef.current && event.target instanceof Node && !petWrapRef.current.contains(event.target)) {
        setMenuOpen(false);
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  // Autonomous patrol walking loop (pauses cleanly while menu is open)
  useEffect(() => {
    if (action !== "walk" || dragging || minimized || menuOpen) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    let rafId = 0;
    let lastTs = performance.now();
    const speedPxPerSec = 58;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const cur = posRef.current;
      const maxX = Math.max(EDGE_MARGIN, window.innerWidth - PET_W - EDGE_MARGIN);
      const targetY = Math.max(EDGE_MARGIN, window.innerHeight - PET_H - 22);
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
      // Gently glide toward bottom taskbar level while patrolling
      const dy = targetY - cur.y;
      const nextY = Math.abs(dy) > 1.5 ? cur.y + dy * Math.min(1, dt * 4) : targetY;
      setPos({ x: nextX, y: nextY });
      rafId = requestAnimationFrame(tick);
    };

    setFacingLeft(walkDirRef.current < 0);
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [action, dragging, minimized, menuOpen]);

  // 25-min Pomodoro Focus countdown
  useEffect(() => {
    if (action !== "study" || studyLeft <= 0) return;
    const id = window.setInterval(() => {
      setStudyLeft((prev) => Math.max(0, prev - 1));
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
      }, 1500);
    }
  }, [action, studyLeft, clearActionTimer, say, spawnBurst]);

  function pickLine(kind: PetAction) {
    const list = SPEECH_BY_ACTION[kind];
    return list[Math.floor(Math.random() * list.length)];
  }

  function triggerTransientAction(kind: "jump" | "happy") {
    clearActionTimer();
    studyCompletedRef.current = false;
    setMenuOpen(false);
    setStudyLeft(0);
    setAction(kind);
    spawnBurst(kind === "jump" ? "ginkgo" : "heart", kind === "jump" ? 10 : 8);
    say(pickLine(kind), 4800);
    actionTimerRef.current = window.setTimeout(() => {
      actionTimerRef.current = 0;
      setAction("idle");
    }, 1350);
  }

  function toggleWalk() {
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
    clearActionTimer();
    setMenuOpen(false);
    if (action === "study") {
      studyCompletedRef.current = false;
      setAction("idle");
      setStudyLeft(0);
      say("已结束本次专注时钟，随时再叫我陪你自习！");
    } else {
      studyCompletedRef.current = true;
      setAction("study");
      setStudyLeft(POMODORO_SECONDS);
      setFacingLeft(false);
      spawnBurst("spark", 6);
      say(pickLine("study"), 6000);
    }
  }

  function toggleSleep() {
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
      }, 1100);
    } else {
      setStudyLeft(0);
      setAction("sleep");
      setFacingLeft(false);
      say(pickLine("sleep"), 5000);
    }
  }

  function openHopeCorner() {
    setMenuOpen(false);
    setHopeOpen(true);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (dragState.current.active) return;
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
      setDragging(true);
      setMenuOpen(false);
      setShowBubble(false);
    }
    if (state.moved) {
      const vx = event.clientX - state.lastX;
      state.lastX = event.clientX;
      setDragTilt(Math.max(-14, Math.min(14, vx * 1.4)));
      setPos(clampPos(state.originX + dx, state.originY + dy));
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const state = dragState.current;
    if (!state.active || state.pointerId !== event.pointerId) return;
    state.active = false;
    state.pointerId = -1;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (state.moved) {
      setDragging(false);
      setDragTilt(0);
      const next = clampPos(state.originX + (event.clientX - state.startX), state.originY + (event.clientY - state.startY));
      setPos(next);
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

  function handleAvatarClick() {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setShowBubble(false);
    setMenuOpen((prev) => !prev);
  }

  if (!mounted) return null;

  const panelOnLeft = typeof window !== "undefined" ? pos.x > window.innerWidth * 0.48 : true;
  const panelBelow = pos.y < 290;

  return (
    <>
      {minimized ? (
        <button
          type="button"
          className="jn-mascot-dock"
          onClick={() => {
            setMinimized(false);
            say("苏小吴回来啦！点击我选择互动行为～");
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
          {showBubble && !dragging && !menuOpen && (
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
              <div className="jn-pet-menu-list">
                <button type="button" role="menuitem" className="jn-pet-menu-item is-hope" onClick={openHopeCorner}>
                  <Flame size={14} /> <span>打开「希望角」高燃影院</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={toggleWalk}>
                  <Footprints size={14} /> <span>{action === "walk" ? "暂停桌面漫步" : "开启桌面漫步巡游"}</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("jump")}>
                  <Sparkles size={14} /> <span>轻功跳跃 · 撒东吴银杏</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={() => triggerTransientAction("happy")}>
                  <Heart size={14} /> <span>摸摸头 · 元气互动</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={toggleStudy}>
                  <Timer size={14} /> <span>{action === "study" ? "结束 25 分钟自习" : "25 分钟东吴专注自习"}</span>
                </button>
                <button type="button" role="menuitem" className="jn-pet-menu-item" onClick={toggleSleep}>
                  <Moon size={14} /> <span>{action === "sleep" ? "叫醒苏小吴" : "打个小盹休息会儿"}</span>
                </button>
                <a
                  role="menuitem"
                  href={assetUrl("/downloads/su-xiaowu-desktop-pet.zip")}
                  download="su-xiaowu-desktop-pet.zip"
                  className="jn-pet-menu-item is-desktop"
                  onClick={() => {
                    setMenuOpen(false);
                    say("已开始下载 Windows 永久桌面版！解压双击即可脱离浏览器常驻电脑桌面～", 7000);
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
            type="button"
            className="jn-mascot-avatar"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="东吴桌宠苏小吴：点击打开行为菜单，双击摸头互动，按住可自由拖动位置"
            title="点击打开行为菜单 · 双击摸头 · 按住可自由拖动"
            onClick={handleAvatarClick}
            onDoubleClick={(event) => {
              event.stopPropagation();
              triggerTransientAction("happy");
            }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onLostPointerCapture={handlePointerCancel}
          >
            <span
              className="jn-mascot-sprite-wrap"
              style={{
                transform: dragging
                  ? `rotate(${dragTilt}deg)`
                  : facingLeft
                    ? "scaleX(-1)"
                    : undefined,
              }}
            >
              <img
                src={assetUrl("/mascot/su-xiaowu-chibi.webp")}
                alt="苏小吴 Q 版桌宠"
                draggable={false}
                className="jn-mascot-img"
              />
            </span>
            <span className="jn-mascot-badge">
              <Sparkles size={10} /> {action === "study" ? "自习中" : action === "walk" ? "巡游中" : action === "sleep" ? "小憩中" : "苏小吴"}
            </span>
          </button>
        </div>
      )}

      <HopeCornerModal open={hopeOpen} onClose={() => setHopeOpen(false)} onNavigate={onNavigate} />
    </>
  );
}
