"use client";

import { useEffect } from "react";

const RIPPLE_SELECTOR = [
  "button",
  ".filter-chip",
  ".advisor-starter",
  ".advisor-starter-chip",
  ".studio-v7-card",
  ".master-option",
  ".preset-option",
  ".v9-resource-card",
  ".v8-month",
  ".gantt-highlight",
  ".command-result",
].join(",");

/**
 * Lightweight 60fps Jiangnan motion layer (zero external CDN dependencies):
 * 1. Top ink-line (墨线) scroll progress hairline via GPU scaleX.
 * 2. Restrained water-ripple feedback on click (transform/opacity only).
 * Automatically degrades cleanly when prefers-reduced-motion: reduce is active.
 */
export function JiangnanMotionLayer() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    function syncInkProgress() {
      rafId = 0;
      const doc = document.documentElement;
      const maxScroll = Math.max(0, doc.scrollHeight - window.innerHeight);
      const ratio = maxScroll > 12 ? Math.min(1, Math.max(0.06, window.scrollY / maxScroll)) : 0.16;
      doc.style.setProperty("--jn-scroll-progress", ratio.toFixed(4));
    }

    function onScroll() {
      if (rafId) return;
      rafId = window.requestAnimationFrame(syncInkProgress);
    }

    syncInkProgress();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    if (reduced) {
      return () => {
        if (rafId) window.cancelAnimationFrame(rafId);
        window.removeEventListener("scroll", onScroll);
        window.removeEventListener("resize", onScroll);
      };
    }

    function handlePointerDown(event: PointerEvent) {
      const origin = event.target instanceof Element ? event.target.closest(RIPPLE_SELECTOR) : null;
      if (!(origin instanceof HTMLElement)) return;
      if (origin.matches(":disabled") || origin.getAttribute("aria-disabled") === "true") return;

      const rect = origin.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return;

      // Spawn a subtle expanding water-ripple ring inside the clicked element.
      const ring = document.createElement("span");
      const size = Math.max(rect.width, rect.height) * 0.85;
      ring.className = "jn-ripple";
      ring.style.width = `${size}px`;
      ring.style.height = `${size}px`;
      ring.style.left = `${event.clientX - rect.left - size / 2}px`;
      ring.style.top = `${event.clientY - rect.top - size / 2}px`;

      const prevPos = origin.style.position;
      const computedPos = window.getComputedStyle(origin).position;
      if (computedPos === "static") {
        origin.dataset.jnStatic = "1";
        origin.style.position = "relative";
      }
      origin.classList.add("jn-ripple-host");
      origin.appendChild(ring);

      window.setTimeout(() => {
        ring.remove();
        if (!origin.querySelector(".jn-ripple")) {
          origin.classList.remove("jn-ripple-host");
          if (origin.dataset.jnStatic === "1") {
            origin.style.position = prevPos;
            delete origin.dataset.jnStatic;
          }
        }
      }, 620);
    }

    document.addEventListener("pointerdown", handlePointerDown, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, []);

  return <div className="jn-ink-progress" aria-hidden="true" />;
}
