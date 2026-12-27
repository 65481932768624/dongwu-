"use client";

import { useEffect, useRef } from "react";

export function EmberCanvas({ burstTick, holding }: { burstTick: number; holding: boolean }) {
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
