"use client";

import { useEffect } from "react";

const RIPPLE_SELECTOR = [
  "button",
  ".filter-chip",
  ".advisor-starter",
  ".studio-v7-card",
  ".master-option",
  ".preset-option",
  ".v9-resource-card",
  ".v8-month",
  ".gantt-highlight",
  ".command-result",
].join(",");

const SPOTLIGHT_SELECTOR = [
  ".studio-panel",
  ".v8-kpi",
  ".v9-resource-card",
  ".advisor-starter",
  ".policy-highlight",
  ".studio-v7-card",
].join(",");

export function JiangnanMotionLayer() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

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

    let rafId = 0;
    function handlePointerMove(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      const card = event.target instanceof Element ? event.target.closest(SPOTLIGHT_SELECTOR) : null;
      if (!(card instanceof HTMLElement)) return;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
        card.style.setProperty("--my", `${event.clientY - rect.top}px`);
      });
    }

    document.addEventListener("pointerdown", handlePointerDown, { passive: true });
    document.addEventListener("pointermove", handlePointerMove, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("pointermove", handlePointerMove);
    };
  }, []);

  return null;
}
