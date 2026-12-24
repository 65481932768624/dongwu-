"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Flame, Sparkles, X } from "lucide-react";
import { HopeCornerModal } from "./HopeCornerModal";

function assetUrl(path: string) {
  const prefix = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  return `${prefix}${path}`;
}

const SPEECH_LINES = [
  "点我打开「希望角」，看高燃视频满血复活！",
  "大鹏一日同风起，今天也要加油冲呀～",
  "可以拖拽我到屏幕任意角落陪伴你学习哦！",
  "保研考研路上不孤单，苏小吴一直陪着你！",
  "累了就戳我一下，来「希望角」抽一支强心签！",
];

const STORAGE_POS = "soopath-mascot-pos-v11";
const PET_SIZE = 104;
const EDGE_MARGIN = 16;

function clampPos(x: number, y: number) {
  if (typeof window === "undefined") return { x, y };
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - PET_SIZE - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN, window.innerHeight - PET_SIZE - EDGE_MARGIN);
  return {
    x: Math.min(maxX, Math.max(EDGE_MARGIN, x)),
    y: Math.min(maxY, Math.max(EDGE_MARGIN, y)),
  };
}

export function DongwuMascotPet({
  onNavigate,
}: {
  onNavigate?: (view: "chat" | "grad_paths" | "competitions" | "companies") => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [hopeOpen, setHopeOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [bubbleIdx, setBubbleIdx] = useState(0);
  const [showBubble, setShowBubble] = useState(true);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  const suppressClickRef = useRef(false);
  const dragState = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({ active: false, moved: false, pointerId: -1, startX: 0, startY: 0, originX: 0, originY: 0 });

  useEffect(() => {
    const defaultPos = clampPos(window.innerWidth - PET_SIZE - 26, window.innerHeight - PET_SIZE - 34);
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

    // Hide the introductory speech bubble gently after 8 seconds (still shows on hover).
    const hideTimer = window.setTimeout(() => setShowBubble(false), 8000);
    function onResize() {
      setPos((prev) => clampPos(prev.x, prev.y));
    }
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      window.clearTimeout(hideTimer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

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
      originX: pos.x,
      originY: pos.y,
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
      setShowBubble(false);
    }
    if (state.moved) {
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
      setPos(clampPos(state.originX, state.originY));
    }
    suppressClickRef.current = false;
  }

  function handleAvatarClick() {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setBubbleIdx((prev) => (prev + 1) % SPEECH_LINES.length);
    setHopeOpen(true);
  }

  if (!mounted) return null;

  // Flip speech bubble to right side if mascot is near left edge, or below if near top edge
  const bubbleOnLeft = typeof window !== "undefined" ? pos.x > window.innerWidth * 0.45 : true;
  const bubbleBelow = pos.y < 110;

  return (
    <>
      {minimized ? (
        <button
          type="button"
          className="jn-mascot-dock"
          onClick={() => {
            setMinimized(false);
            setShowBubble(true);
          }}
          aria-label="唤回东吴桌宠苏小吴并打开希望角"
        >
          <Flame size={15} />
          <span>唤回苏小吴 · 希望角</span>
        </button>
      ) : (
        <div
          className={`jn-mascot-pet ${dragging ? "is-dragging" : ""}`}
          style={{ transform: `translate3d(${pos.x}px, ${pos.y}px, 0)` }}
          onMouseEnter={() => {
            if (!dragging) setShowBubble(true);
          }}
          onMouseLeave={() => setShowBubble(false)}
        >
          {showBubble && !dragging && (
            <div
              className={`jn-mascot-bubble ${bubbleOnLeft ? "is-left" : "is-right"} ${bubbleBelow ? "is-below" : ""}`}
              role="status"
            >
              <Sparkles size={12} className="mt-0.5 shrink-0 text-[#A67626]" />
              <span>{SPEECH_LINES[bubbleIdx]}</span>
            </div>
          )}

          <button
            type="button"
            className="jn-mascot-hide"
            aria-label="暂时收起桌宠苏小吴"
            title="暂时收起苏小吴"
            onClick={(event) => {
              event.stopPropagation();
              setMinimized(true);
            }}
          >
            <X size={11} />
          </button>

          <button
            type="button"
            className="jn-mascot-avatar"
            aria-label="东吴桌宠苏小吴：点击打开希望角高燃视频，按住可自由拖动位置"
            title="点击打开「希望角」· 按住可自由拖动"
            onClick={handleAvatarClick}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onLostPointerCapture={handlePointerCancel}
          >
            <img
              src={assetUrl("/mascot/su-xiaowu-chibi.webp")}
              alt="苏小吴 Q 版桌宠"
              draggable={false}
              className="jn-mascot-img"
            />
            <span className="jn-mascot-badge">
              <Flame size={10} /> 希望角
            </span>
          </button>
        </div>
      )}

      <HopeCornerModal open={hopeOpen} onClose={() => setHopeOpen(false)} onNavigate={onNavigate} />
    </>
  );
}
