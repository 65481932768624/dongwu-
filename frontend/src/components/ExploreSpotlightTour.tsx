"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { ArrowRight, BookOpen, Landmark, X } from "lucide-react";
import { JiangnanBannerBackdrop } from "./JiangnanArt";

const STORAGE_KEY = "soopath-explore-tour-v1";
const GAP = 8;
const MARGIN = 10;
const CARD_GAP = 14;

interface TourProps {
  targetRef: RefObject<HTMLDivElement>;
  open: boolean;
  onDismiss: () => void;
  onCourses: () => void;
  onAdvisor: (interview: boolean) => void;
}

// Keep the first-visit check in the shell so returning from counselor mode cannot replay it.
export function useExploreTour() {
  const [tourOpen, setTourOpen] = useState(false);
  useEffect(() => {
    try {
      setTourOpen(!window.localStorage.getItem(STORAGE_KEY));
    } catch {
      setTourOpen(true);
    }
  }, []);
  const dismissTour = useCallback(() => {
    setTourOpen(false);
    try {
      window.localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // Explicit dismissal still works for this session without storage.
    }
  }, []);
  return { tourOpen, setTourOpen, dismissTour };
}

function sidebarBounds(sidebar: HTMLElement) {
  const bounds = sidebar.getBoundingClientRect();
  const headerBottom = document.querySelector(".workspace-top")?.getBoundingClientRect().bottom ?? 0;
  return { upper: Math.max(bounds.top, headerBottom), lower: Math.min(window.innerHeight, bounds.bottom) };
}

function revealTarget(target: HTMLElement) {
  const nav = target.parentElement!;
  const rect = target.getBoundingClientRect();
  if (window.innerWidth <= 767) {
    const strip = nav.getBoundingClientRect();
    if (rect.left < strip.left || rect.right > strip.right || rect.top < 0 || rect.bottom > window.innerHeight) {
      target.scrollIntoView({ inline: "start", block: "nearest" });
    }
    // Leave the strip at the bottom on very short phones so the card can sit above it.
    const aligned = target.getBoundingClientRect();
    const room = window.innerHeight - aligned.bottom;
    if (window.innerHeight >= 320 && room < 520) window.scrollBy(0, Math.min(520 - room, aligned.top - GAP));
    return;
  }
  const sidebar = nav.parentElement!;
  const { upper, lower } = sidebarBounds(sidebar);
  if (rect.top - GAP < upper) {
    sidebar.scrollTop += rect.top - upper - GAP;
  } else if (rect.bottom + GAP > lower) {
    sidebar.scrollTop += Math.min(rect.top - upper - GAP, rect.bottom + GAP - lower);
  }
}

function measure(target: HTMLElement, card: HTMLElement) {
  const width = document.documentElement.clientWidth;
  const height = window.innerHeight;
  const mobile = window.innerWidth <= 767;
  const nav = target.parentElement!;
  const { upper, lower } = mobile ? { upper: 0, lower: height } : sidebarBounds(nav.parentElement!);
  const rect = target.getBoundingClientRect();
  const clip = (value: number, limit: number) => Math.max(0, Math.min(limit, value));
  const strip = nav.getBoundingClientRect();
  const visibleWidth = Math.min(width, strip.right, rect.right) - Math.max(0, strip.left, rect.left);
  const visibleHeight = Math.min(lower, strip.bottom, rect.bottom) - Math.max(upper, strip.top, rect.top);
  const lost = visibleWidth <= GAP || visibleHeight <= GAP;
  // A lost target leaves the visible nav accessible for native scrolling in either layout.
  const box = lost ? strip : rect;
  const pad = mobile ? 0 : GAP;
  const left = clip(Math.max(strip.left, box.left) - pad, width);
  const right = clip(Math.min(strip.right, box.right) + pad, width);
  const top = clip(Math.max(upper, Math.max(strip.top, box.top) - pad), lower);
  const bottom = Math.max(top, clip(Math.min(strip.bottom, box.bottom) + pad, lower));
  const center = (top + bottom) / 2;
  const frame = { left, right, top, bottom, mobile, lost, center };
  if (!mobile) {
    const cardTop = Math.max(MARGIN, Math.min(center - card.offsetHeight / 2, height - card.offsetHeight - MARGIN));
    return { ...frame, cardTop, arrow: !lost, maxHeight: undefined };
  }
  // Prefer the larger free side on short screens. Never put the card over a usable strip.
  const below = height - bottom - CARD_GAP - MARGIN;
  const above = top - CARD_GAP - MARGIN;
  if (bottom === 0 || Math.max(above, below) < 48) {
    return { ...frame, cardTop: MARGIN, arrow: false, maxHeight: undefined };
  }
  if (below < 240 && above >= below) {
    return { ...frame, cardTop: MARGIN, arrow: false, maxHeight: above };
  }
  const cardTop = bottom + CARD_GAP;
  return { ...frame, cardTop, arrow: !lost, maxHeight: `calc(100dvh - ${cardTop + MARGIN}px)` };
}

export function ExploreSpotlightTour({ targetRef, open, onDismiss, onCourses, onAdvisor }: TourProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<ReturnType<typeof measure>>();

  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      onDismiss();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [open, onDismiss]);

  useEffect(() => {
    const target = targetRef.current;
    const card = cardRef.current;
    if (!open || !target || !card) return;
    let pending = 0;
    revealTarget(target);
    setFrame(measure(target, card));
    const update = () => {
      pending = 0;
      setFrame(measure(target, card));
    };
    const schedule = () => {
      if (!pending) pending = window.requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(target);
    observer.observe(card);
    observer.observe(target.parentElement!);
    const header = document.querySelector(".workspace-top");
    if (header) observer.observe(header);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(pending);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      setFrame(undefined);
    };
  }, [open, targetRef]);

  const visible = Boolean(open && frame);
  useEffect(() => {
    if (!visible) return;
    const previous = document.activeElement;
    cardRef.current?.focus({ preventScroll: true });
    return () => {
      if (document.activeElement === document.body && previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [visible]);

  if (!open) return null;
  const close = onDismiss;
  const band = frame && { top: frame.top, height: frame.bottom - frame.top };
  return <>
    {frame && <>
      <div aria-hidden="true" className="spotlight-shade" style={{ top: 0, left: 0, right: 0, height: frame.top }} onClick={close} />
      <div aria-hidden="true" className="spotlight-shade" style={{ bottom: 0, left: 0, right: 0, top: frame.bottom }} onClick={close} />
      <div aria-hidden="true" className="spotlight-shade" style={{ ...band, left: 0, width: frame.left }} onClick={close} />
      <div aria-hidden="true" className="spotlight-shade" style={{ ...band, left: frame.right, right: 0 }} onClick={close} />
      {!frame.lost && <div aria-hidden="true" className="spotlight-frame" style={{ ...band, left: frame.left, width: frame.right - frame.left }} />}
    </>}
    <div className="spotlight-card"
      style={!frame ? { visibility: "hidden" } : frame.mobile
        ? { top: frame.cardTop, maxHeight: frame.maxHeight }
        : { top: frame.cardTop, left: frame.right + 20, maxWidth: `calc(100% - ${frame.right + 36}px)` }}>
      {frame?.arrow && <span className="spotlight-arrow" aria-hidden="true"
        style={!frame.mobile ? { top: frame.center - frame.cardTop } : undefined} />}
      <div ref={cardRef} className="spotlight-paper" role="dialog" aria-modal="false" tabIndex={-1}
        aria-labelledby="spotlight-title" aria-describedby="spotlight-intro">
        <header>
          <JiangnanBannerBackdrop />
          <span className="spotlight-seal">初访东吴 · 探索指南</span>
          <button type="button" className="spotlight-close" aria-label="关闭探索指南" onClick={close}><X size={17} /></button>
          <h2 id="spotlight-title">从 AI 引导访谈参谋开始</h2>
        </header>
        <div className="spotlight-body">
          {frame?.mobile && <p className="spotlight-hint">可左右滑动顶部导航条查看更多资源入口。</p>}
          {frame?.lost && <button type="button" className="studio-button"
            onClick={() => targetRef.current?.scrollIntoView({ behavior: "smooth", inline: "start", block: "nearest" })}>定位回高亮入口</button>}
          <p id="spotlight-intro">有具体问题，就用自由多轮对话和参谋聊聊。还没想好方向，可以做一次 6 步深度诊断，从专业、兴趣和可用时间出发，找到本周能做的第一件事。随时可以打开下方资源核对建议。</p>
          <div className="spotlight-columns">
            <section>
              <h3><BookOpen size={16} />学业与能力探索</h3>
              <p>查本专业培养方案与学分计分表、应届生岗位技能要求、全校 29 学院课题组、T0–T3 竞赛甘特图。重点扩充理工 10 院导师与课题组。</p>
            </section>
            <section>
              <h3><Landmark size={16} />升学 · 体制 · 奖助政策</h3>
              <p>速览考研/保研/海外留学、考公/选调/征兵/党团、奖助学金与双创扶持政策红线。</p>
            </section>
          </div>
          <p className="spotlight-hint">可直接点击高亮区域的任意入口一步进入，或随时通过顶部栏「探索指南」重看。</p>
        </div>
        <footer>
          <button type="button" className="studio-primary" onClick={() => { close(); onAdvisor(false); }}>自由多轮对话<ArrowRight size={16} /></button>
          <button type="button" className="studio-button" onClick={() => { close(); onAdvisor(true); }}>开始 6 步深度诊断</button>
          <button type="button" className="text-link" onClick={() => { close(); onCourses(); }}>先看培养方案与学分</button>
          <button type="button" className="studio-button" onClick={close}>我知道了，留在当前页</button>
        </footer>
      </div>
    </div>
  </>;
}
