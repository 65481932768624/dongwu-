"use client";

import { useEffect, useRef, useState } from "react";

const MASCOT_ASSET_VER = "16";

function assetUrl(path: string) {
  const prefix = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  const sep = path.includes("?") ? "&" : "?";
  return `${prefix}${path}${sep}v=${MASCOT_ASSET_VER}`;
}

export type RigAction =
  | "idle"
  | "wave"
  | "walk"
  | "chase"
  | "drag"
  | "fling"
  | "jump"
  | "spin"
  | "happy"
  | "poke"
  | "dance"
  | "eat"
  | "cast"
  | "study"
  | "sleep";

type PartName =
  | "back_hair"
  | "left_leg"
  | "right_leg"
  | "torso"
  | "left_arm"
  | "right_arm"
  | "head"
  | "ginkgo";

interface PartRect {
  x: number;
  y: number;
  w: number;
  h: number;
  pivotX: number;
  pivotY: number;
}

interface RigMeta {
  form: "chibi" | "full";
  width: number;
  height: number;
  skinColor: string;
  eyes: {
    left: { cx: number; cy: number; rx: number; ry: number };
    right: { cx: number; cy: number; rx: number; ry: number };
  };
  cheeks: {
    left: { cx: number; cy: number; rx: number; ry: number };
    right: { cx: number; cy: number; rx: number; ry: number };
  };
  mouth: { cx: number; cy: number; rx: number; ry: number };
  parts: Record<PartName, PartRect>;
}

// Candidate C (White-Gold Dongwu Starlight Spirit) matching 4.1-head Petite Chibi & Full 8-part rig metadata
const RIG_DATA: Record<"chibi" | "full", RigMeta> = {
  chibi: {
    form: "chibi",
    width: 360,
    height: 480,
    skinColor: "rgb(252,233,220)",
    eyes: {
      left: { cx: 164.0, cy: 96.4, rx: 12.8, ry: 8.2 },
      right: { cx: 196.4, cy: 93.3, rx: 12.8, ry: 8.2 },
    },
    cheeks: {
      left: { cx: 160.8, cy: 106.2, rx: 8.8, ry: 3.9 },
      right: { cx: 199.2, cy: 103.4, rx: 8.8, ry: 3.9 },
    },
    mouth: { cx: 181.2, cy: 113.6, rx: 8.0, ry: 4.3 },
    parts: {
      back_hair: { x: 66, y: 110, w: 264, h: 122, pivotX: 180.0, pivotY: 126.0 },
      left_leg: { x: 148, y: 352, w: 43, h: 104, pivotX: 175.7, pivotY: 369.3 },
      right_leg: { x: 188, y: 361, w: 35, h: 76, pivotX: 203.0, pivotY: 379.4 },
      torso: { x: 46, y: 124, w: 286, h: 309, pivotX: 180.0, pivotY: 234.6 },
      left_arm: { x: 23, y: 138, w: 121, h: 165, pivotX: 135.4, pivotY: 160.7 },
      right_arm: { x: 218, y: 152, w: 119, h: 151, pivotX: 227.5, pivotY: 163.0 },
      head: { x: 137, y: 36, w: 112, h: 105, pivotX: 180.0, pivotY: 128.0 },
      ginkgo: { x: 36, y: 83, w: 60, h: 63, pivotX: 66.0, pivotY: 114.0 },
    },
  },
  full: {
    form: "full",
    width: 444,
    height: 720,
    skinColor: "rgb(252,233,220)",
    eyes: {
      left: { cx: 202.0, cy: 81.5, rx: 16.0, ry: 10.5 },
      right: { cx: 242.5, cy: 77.5, rx: 16.0, ry: 10.5 },
    },
    cheeks: {
      left: { cx: 198.0, cy: 94.0, rx: 11.0, ry: 5.0 },
      right: { cx: 246.0, cy: 90.5, rx: 11.0, ry: 5.0 },
    },
    mouth: { cx: 223.5, cy: 103.5, rx: 10.0, ry: 5.5 },
    parts: {
      back_hair: { x: 63, y: 93, w: 367, h: 217, pivotX: 222.0, pivotY: 122.0 },
      left_leg: { x: 178, y: 530, w: 60, h: 186, pivotX: 216.0, pivotY: 560.0 },
      right_leg: { x: 233, y: 546, w: 48, h: 136, pivotX: 254.0, pivotY: 578.0 },
      torso: { x: 36, y: 119, w: 397, h: 551, pivotX: 222.0, pivotY: 316.0 },
      left_arm: { x: 4, y: 144, w: 168, h: 294, pivotX: 160.0, pivotY: 184.0 },
      right_arm: { x: 275, y: 169, w: 165, h: 269, pivotX: 288.0, pivotY: 188.0 },
      head: { x: 168, y: 4, w: 140, h: 134, pivotX: 222.0, pivotY: 122.0 },
      ginkgo: { x: 39, y: 64, w: 77, h: 81, pivotX: 77.5, pivotY: 103.5 },
    },
  },
};

const PART_ORDER: PartName[] = [
  "back_hair",
  "left_leg",
  "right_leg",
  "torso",
  "left_arm",
  "right_arm",
  "head",
  "ginkgo",
];

interface PoseState {
  bodyDy: number;
  bodyRot: number;
  bodyScaleX: number;
  bodyScaleY: number;
  headRot: number;
  headDy: number;
  hairLag: number;
  leftArmRot: number;
  rightArmRot: number;
  leftLegRot: number;
  rightLegRot: number;
  leftLegDy: number;
  rightLegDy: number;
  ginkgoDx: number;
  ginkgoDy: number;
  ginkgoRot: number;
  ginkgoScale: number;
}

const ZERO_POSE: PoseState = {
  bodyDy: 0,
  bodyRot: 0,
  bodyScaleX: 1,
  bodyScaleY: 1,
  headRot: 0,
  headDy: 0,
  hairLag: 0,
  leftArmRot: 0,
  rightArmRot: 0,
  leftLegRot: 0,
  rightLegRot: 0,
  leftLegDy: 0,
  rightLegDy: 0,
  ginkgoDx: 0,
  ginkgoDy: 0,
  ginkgoRot: 0,
  ginkgoScale: 1,
};

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function computeTargetPose(
  action: RigAction,
  t: number,
  form: "chibi" | "full",
  lookX: number,
  lookY: number,
  dragTilt: number,
): PoseState {
  const unit = form === "full" ? 1.4 : 1.0; // Proportional pixel lift for taller 720px rig
  const breath = Math.sin(t * 2.6);
  const gFloatY = Math.sin(t * 3.1) * 14 * unit;
  const gFloatX = Math.cos(t * 1.9) * 10 * unit + lookX * 14 * unit;
  const gRot = Math.sin(t * 2.4) * 16;

  switch (action) {
    case "walk":
    case "chase": {
      const freq = action === "chase" ? 12.2 : 9.4;
      const w = t * freq;
      const step = Math.sin(w);
      const bounce = Math.abs(Math.cos(w));
      return {
        bodyDy: -bounce * 14 * unit,
        bodyRot: Math.sin(w) * 5.2,
        bodyScaleX: 1 + (1 - bounce) * 0.035,
        bodyScaleY: 1 - (1 - bounce) * 0.032,
        headRot: -Math.sin(w) * 7.5 + lookX * 5,
        headDy: -bounce * 3 * unit,
        hairLag: Math.sin(w - 0.5) * 12,
        leftArmRot: -step * 34 - 6,
        rightArmRot: step * 34 + 6,
        leftLegRot: step * 36,
        rightLegRot: -step * 36,
        leftLegDy: Math.max(0, step) * -14 * unit,
        rightLegDy: Math.max(0, -step) * -14 * unit,
        ginkgoDx: Math.cos(w * 0.6) * 16 * unit,
        ginkgoDy: -bounce * 16 * unit - 6 * unit,
        ginkgoRot: Math.sin(w) * 24,
        ginkgoScale: 1.05,
      };
    }

    case "drag":
    case "fling": {
      const flail = t * (action === "fling" ? 21 : 18);
      const s = Math.sin(flail);
      return {
        bodyDy: -12 * unit + Math.sin(t * 10) * 4 * unit,
        bodyRot: dragTilt * 0.95 + Math.sin(t * 13) * 5,
        bodyScaleX: 0.95,
        bodyScaleY: 1.06,
        headRot: -dragTilt * 0.4 + Math.sin(t * 15) * 9,
        headDy: -3 * unit,
        hairLag: -dragTilt * 1.1 + Math.sin(flail - 0.5) * 16,
        leftArmRot: 28 + s * 36,
        rightArmRot: -28 + s * 36,
        leftLegRot: s * 44,
        rightLegRot: -s * 44,
        leftLegDy: Math.max(0, s) * -14 * unit,
        rightLegDy: Math.max(0, -s) * -14 * unit,
        ginkgoDx: -dragTilt * 1.4 + Math.cos(t * 11) * 16 * unit,
        ginkgoDy: -22 * unit + Math.sin(t * 12) * 8 * unit,
        ginkgoRot: Math.sin(t * 15) * 34,
        ginkgoScale: 1.08,
      };
    }

    case "jump": {
      const j = t * 8.2;
      const arc = Math.max(0, Math.sin(j));
      return {
        bodyDy: -arc * 38 * unit,
        bodyRot: Math.sin(j) * 7,
        bodyScaleX: 1 - arc * 0.06,
        bodyScaleY: 1 + arc * 0.07,
        headRot: -6 + Math.sin(j) * 9,
        headDy: -arc * 4 * unit,
        hairLag: arc * 16,
        leftArmRot: 18 + arc * 38,
        rightArmRot: -18 - arc * 38,
        leftLegRot: 16 + arc * 26,
        rightLegRot: -16 - arc * 26,
        leftLegDy: -arc * 12 * unit,
        rightLegDy: -arc * 12 * unit,
        ginkgoDx: Math.cos(t * 9) * 20 * unit,
        ginkgoDy: -arc * 36 * unit - 10 * unit,
        ginkgoRot: Math.sin(t * 12) * 34,
        ginkgoScale: 1.12,
      };
    }

    case "spin": {
      const p = (t * 2.4) % 1;
      const arc = Math.sin(p * Math.PI);
      return {
        bodyDy: -arc * 42 * unit,
        bodyRot: p * 360,
        bodyScaleX: 0.96,
        bodyScaleY: 1.04,
        headRot: Math.sin(p * Math.PI * 2) * 10,
        headDy: -arc * 4 * unit,
        hairLag: 18,
        leftArmRot: 44,
        rightArmRot: -44,
        leftLegRot: 28,
        rightLegRot: -28,
        leftLegDy: -10 * unit,
        rightLegDy: -10 * unit,
        ginkgoDx: Math.cos(t * 12) * 28 * unit,
        ginkgoDy: Math.sin(t * 12) * 20 * unit - 14 * unit,
        ginkgoRot: (t * 280) % 360,
        ginkgoScale: 1.18,
      };
    }

    case "happy": {
      const h = t * 11.0;
      const hop = Math.abs(Math.sin(h));
      return {
        bodyDy: -hop * 14 * unit,
        bodyRot: Math.sin(h) * 6.5,
        bodyScaleX: 1 + (1 - hop) * 0.055,
        bodyScaleY: 1 - (1 - hop) * 0.045,
        headRot: Math.sin(h) * 11.5,
        headDy: 5 * unit - hop * 4 * unit,
        hairLag: Math.sin(h - 0.45) * 14,
        leftArmRot: 22 + Math.sin(h) * 30,
        rightArmRot: -22 - Math.sin(h) * 30,
        leftLegRot: Math.sin(h) * 22,
        rightLegRot: -Math.sin(h) * 22,
        leftLegDy: Math.max(0, Math.sin(h)) * -8 * unit,
        rightLegDy: Math.max(0, -Math.sin(h)) * -8 * unit,
        ginkgoDx: Math.cos(t * 7) * 24 * unit,
        ginkgoDy: Math.sin(t * 7) * 16 * unit - 14 * unit,
        ginkgoRot: (t * 140) % 360,
        ginkgoScale: 1.12,
      };
    }

    case "poke": {
      const p = t * 14.5;
      return {
        bodyDy: -Math.abs(Math.sin(p)) * 12 * unit,
        bodyRot: Math.sin(p) * 11.5,
        bodyScaleX: 1.05,
        bodyScaleY: 0.95,
        headRot: -Math.sin(p) * 14,
        headDy: 3 * unit,
        hairLag: Math.sin(p - 0.4) * 16,
        leftArmRot: 28 + Math.sin(p) * 34,
        rightArmRot: -24 - Math.sin(p) * 34,
        leftLegRot: Math.sin(p) * 26,
        rightLegRot: -Math.sin(p) * 26,
        leftLegDy: -Math.max(0, Math.sin(p)) * 10 * unit,
        rightLegDy: -Math.max(0, -Math.sin(p)) * 10 * unit,
        ginkgoDx: Math.sin(p) * 20 * unit,
        ginkgoDy: -16 * unit,
        ginkgoRot: Math.sin(p) * 38,
        ginkgoScale: 1.06,
      };
    }

    case "wave": {
      const wv = t * 12.0;
      return {
        bodyDy: breath * 4 * unit,
        bodyRot: -4 + Math.sin(wv * 0.5) * 4,
        bodyScaleX: 1,
        bodyScaleY: 1,
        headRot: 8 + Math.sin(wv * 0.5) * 6,
        headDy: 0,
        hairLag: Math.sin(wv * 0.5 - 0.5) * 8,
        leftArmRot: 24 + Math.sin(wv) * 34,
        rightArmRot: -12 + Math.sin(wv * 0.5) * 14,
        leftLegRot: Math.sin(wv * 0.5) * 10,
        rightLegRot: -Math.sin(wv * 0.5) * 10,
        leftLegDy: 0,
        rightLegDy: 0,
        ginkgoDx: gFloatX + 12 * unit,
        ginkgoDy: gFloatY - 12 * unit,
        ginkgoRot: Math.sin(wv) * 26,
        ginkgoScale: 1.1,
      };
    }

    case "dance": {
      const d = t * 8.2;
      const beat = Math.sin(d);
      const bounce = Math.abs(Math.cos(d));
      return {
        bodyDy: -bounce * 18 * unit,
        bodyRot: beat * 10.5,
        bodyScaleX: 1 + (1 - bounce) * 0.05,
        bodyScaleY: 1 - (1 - bounce) * 0.045,
        headRot: -beat * 13,
        headDy: -bounce * 4 * unit,
        hairLag: Math.sin(d - 0.45) * 18,
        leftArmRot: 20 + beat * 42,
        rightArmRot: -20 + beat * 42,
        leftLegRot: beat * 34,
        rightLegRot: -beat * 34,
        leftLegDy: Math.max(0, beat) * -14 * unit,
        rightLegDy: Math.max(0, -beat) * -14 * unit,
        ginkgoDx: Math.cos(d) * 28 * unit,
        ginkgoDy: Math.sin(d * 2) * 16 * unit - 16 * unit,
        ginkgoRot: beat * 40,
        ginkgoScale: 1.15,
      };
    }

    case "eat": {
      const chew = t * 11.5;
      return {
        bodyDy: Math.abs(Math.sin(chew * 0.5)) * -6 * unit,
        bodyRot: Math.sin(chew * 0.5) * 4.5,
        bodyScaleX: 1.02,
        bodyScaleY: 0.98,
        headRot: Math.sin(chew * 0.5) * 8,
        headDy: Math.sin(chew) * 4 * unit + 3 * unit,
        hairLag: Math.sin(chew * 0.5 - 0.4) * 7,
        leftArmRot: -18 + Math.sin(chew) * 14,
        rightArmRot: 18 - Math.sin(chew) * 14,
        leftLegRot: Math.sin(chew * 0.5) * 12,
        rightLegRot: -Math.sin(chew * 0.5) * 12,
        leftLegDy: 0,
        rightLegDy: 0,
        ginkgoDx: Math.cos(t * 5) * 16 * unit,
        ginkgoDy: Math.sin(t * 5) * 12 * unit - 10 * unit,
        ginkgoRot: Math.sin(t * 6) * 20,
        ginkgoScale: 1.08,
      };
    }

    case "cast": {
      const chant = t * 6.5;
      const hover = Math.sin(chant);
      return {
        bodyDy: -22 * unit + hover * 9 * unit,
        bodyRot: Math.sin(chant * 0.7) * 5,
        bodyScaleX: 0.98,
        bodyScaleY: 1.03,
        headRot: -5 + Math.sin(chant) * 6,
        headDy: -3 * unit,
        hairLag: 14 + Math.sin(chant) * 12,
        leftArmRot: 36 + Math.sin(chant * 1.4) * 14,
        rightArmRot: -36 - Math.sin(chant * 1.4) * 14,
        leftLegRot: 12 + Math.sin(chant) * 14,
        rightLegRot: -12 - Math.sin(chant) * 14,
        leftLegDy: -6 * unit,
        rightLegDy: -6 * unit,
        ginkgoDx: Math.cos(t * 8.5) * 46 * unit,
        ginkgoDy: Math.sin(t * 8.5) * 26 * unit - 14 * unit,
        ginkgoRot: (t * 220) % 360,
        ginkgoScale: 1.26,
      };
    }

    case "study": {
      const nod = Math.sin(t * 3.0);
      return {
        bodyDy: breath * 3 * unit,
        bodyRot: -3.0,
        bodyScaleX: 1,
        bodyScaleY: 1,
        headRot: -6 + nod * 5.5 + lookX * 4,
        headDy: 4 * unit + nod * 2.5 * unit,
        hairLag: nod * 5,
        leftArmRot: 14 + Math.sin(t * 5.2) * 12,
        rightArmRot: -8 + Math.sin(t * 4.0) * 10,
        leftLegRot: 6,
        rightLegRot: -6,
        leftLegDy: 0,
        rightLegDy: 0,
        ginkgoDx: Math.cos(t * 2.2) * 12 * unit,
        ginkgoDy: Math.sin(t * 3.0) * 8 * unit - 8 * unit,
        ginkgoRot: Math.sin(t * 2.5) * 12,
        ginkgoScale: 1.04,
      };
    }

    case "sleep": {
      const slow = Math.sin(t * 1.6);
      return {
        bodyDy: 6 * unit + slow * 4 * unit,
        bodyRot: -6 + slow * 2.5,
        bodyScaleX: 1.02 - slow * 0.018,
        bodyScaleY: 0.98 + slow * 0.02,
        headRot: -14 + slow * 5.5,
        headDy: 10 * unit + slow * 3 * unit,
        hairLag: -8 + slow * 3.5,
        leftArmRot: -22 + slow * 6,
        rightArmRot: 22 - slow * 6,
        leftLegRot: 8,
        rightLegRot: -8,
        leftLegDy: 0,
        rightLegDy: 0,
        ginkgoDx: 8 * unit,
        ginkgoDy: 18 * unit + slow * 6 * unit,
        ginkgoRot: -12 + slow * 9,
        ginkgoScale: 0.94,
      };
    }

    case "idle":
    default: {
      // Vivid living idle: flowing silk sleeves, subtle weight-shifting legs, periodic friendly hand wave, gaze tracking!
      const idleWaveWindow = Math.max(0, Math.sin(t * 0.65) - 0.55) / 0.45;
      const periodicWave = idleWaveWindow * Math.sin(t * 10.5) * 24;
      const sway = Math.sin(t * 1.65);
      return {
        bodyDy: breath * 4.5 * unit,
        bodyRot: lookX * 4.5 + sway * 2.6,
        bodyScaleX: 1 - breath * 0.014,
        bodyScaleY: 1 + breath * 0.016,
        headRot: lookX * 10 + Math.sin(t * 1.45) * 5.0,
        headDy: lookY * 4 * unit + breath * 1.5 * unit,
        hairLag: lookX * 6 + Math.sin(t * 1.45 - 0.5) * 7.5,
        leftArmRot: 8 + Math.sin(t * 2.3) * 14 + periodicWave,
        rightArmRot: -8 + Math.sin(t * 2.5 + 1.1) * 13,
        leftLegRot: sway * 8,
        rightLegRot: -sway * 8,
        leftLegDy: Math.max(0, sway) * -3 * unit,
        rightLegDy: Math.max(0, -sway) * -3 * unit,
        ginkgoDx: gFloatX,
        ginkgoDy: gFloatY + lookY * 8 * unit,
        ginkgoRot: gRot,
        ginkgoScale: 1 + Math.sin(t * 3.2) * 0.05,
      };
    }
  }
}

export function MascotRigCanvas({
  form,
  action,
  facingLeft,
  dragTilt,
  lookX,
  lookY,
  width,
  height,
}: {
  form: "chibi" | "full";
  action: RigAction;
  facingLeft: boolean;
  dragTilt: number;
  lookX: number;
  lookY: number;
  width: number;
  height: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imagesRef = useRef<Partial<Record<PartName, HTMLImageElement>>>({});
  const [loadedForm, setLoadedForm] = useState<"chibi" | "full" | null>(null);

  const stateRef = useRef({ form, action, facingLeft, dragTilt, lookX, lookY });
  stateRef.current = { form, action, facingLeft, dragTilt, lookX, lookY };

  const curPoseRef = useRef<PoseState>({ ...ZERO_POSE });
  const blinkTimerRef = useRef({ nextAt: 2.2, endAt: 0 });

  useEffect(() => {
    let cancelled = false;
    const bag: Partial<Record<PartName, HTMLImageElement>> = {};
    let loadedCount = 0;

    PART_ORDER.forEach((part) => {
      const img = new Image();
      img.decoding = "async";
      img.src = assetUrl(`/mascot/rig/${form}/${part}.webp`);
      img.onload = () => {
        if (cancelled) return;
        bag[part] = img;
        loadedCount += 1;
        if (loadedCount === PART_ORDER.length) {
          imagesRef.current = bag;
          setLoadedForm(form);
        }
      };
      img.onerror = () => {
        // Keep static fallback if any part fails to load.
      };
    });

    return () => {
      cancelled = true;
    };
  }, [form]);

  useEffect(() => {
    if (loadedForm !== form) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;
    let lastTs = performance.now();
    let elapsed = 0;

    const drawFrame = (now: number) => {
      if (!document.hidden) {
        const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000));
        lastTs = now;
        elapsed += reducedMotion ? 0 : dt;

        const st = stateRef.current;
        const rig = RIG_DATA[st.form];
        const imgs = imagesRef.current;

        const target = reducedMotion
          ? ZERO_POSE
          : computeTargetPose(st.action, elapsed, st.form, st.lookX, st.lookY, st.dragTilt);

        const snappy = st.action === "drag" || st.action === "fling" || st.action === "poke" || st.action === "spin";
        const blend = reducedMotion ? 1 : 1 - Math.exp(-(snappy ? 20 : 12) * dt);
        const p = curPoseRef.current;
        p.bodyDy = lerp(p.bodyDy, target.bodyDy, blend);
        p.bodyRot = st.action === "spin" ? target.bodyRot : lerp(p.bodyRot, target.bodyRot, blend);
        p.bodyScaleX = lerp(p.bodyScaleX, target.bodyScaleX, blend);
        p.bodyScaleY = lerp(p.bodyScaleY, target.bodyScaleY, blend);
        p.headRot = lerp(p.headRot, target.headRot, blend);
        p.headDy = lerp(p.headDy, target.headDy, blend);
        p.hairLag = lerp(p.hairLag, target.hairLag, blend);
        p.leftArmRot = lerp(p.leftArmRot, target.leftArmRot, blend);
        p.rightArmRot = lerp(p.rightArmRot, target.rightArmRot, blend);
        p.leftLegRot = lerp(p.leftLegRot, target.leftLegRot, blend);
        p.rightLegRot = lerp(p.rightLegRot, target.rightLegRot, blend);
        p.leftLegDy = lerp(p.leftLegDy, target.leftLegDy, blend);
        p.rightLegDy = lerp(p.rightLegDy, target.rightLegDy, blend);
        p.ginkgoDx = lerp(p.ginkgoDx, target.ginkgoDx, blend);
        p.ginkgoDy = lerp(p.ginkgoDy, target.ginkgoDy, blend);
        p.ginkgoRot = st.action === "cast" || st.action === "spin" || st.action === "happy"
          ? target.ginkgoRot
          : lerp(p.ginkgoRot, target.ginkgoRot, blend);
        p.ginkgoScale = lerp(p.ginkgoScale, target.ginkgoScale, blend);

        const bt = blinkTimerRef.current;
        let isBlinking = false;
        if (!reducedMotion && elapsed >= bt.nextAt) {
          if (bt.endAt < bt.nextAt) bt.endAt = elapsed + 0.14;
          if (elapsed <= bt.endAt) {
            isBlinking = true;
          } else {
            bt.nextAt = elapsed + 2.4 + Math.random() * 2.4;
          }
        }

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const padX = st.form === "chibi" ? 56 : 74;
        const padTop = st.form === "chibi" ? 42 : 66;
        const padBottom = st.form === "chibi" ? 30 : 38;
        const logicalW = rig.width + padX * 2;
        const logicalH = rig.height + padTop + padBottom;
        const scale = Math.min(width / logicalW, height / logicalH);
        const offX = (width - logicalW * scale) * 0.5;
        const offY = height - logicalH * scale;

        if (st.facingLeft && st.action !== "drag" && st.action !== "fling") {
          ctx.translate(width, 0);
          ctx.scale(-1, 1);
        }
        ctx.translate(offX + padX * scale, offY + padTop * scale);
        ctx.scale(scale, scale);

        // Ground shadow OR Rotating Golden Dongwu Starlight Magic Circle (when casting!)
        if (st.action === "cast") {
          ctx.save();
          ctx.translate(rig.width * 0.5, rig.height - 16);
          ctx.scale(1, 0.28);
          ctx.rotate(elapsed * 2.4);
          ctx.strokeStyle = "rgba(242, 186, 72, 0.85)";
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(0, 0, rig.width * 0.44, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = "rgba(182, 34, 58, 0.78)";
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(0, 0, rig.width * 0.31, 0, Math.PI * 2);
          ctx.stroke();
          // Six-point starlight runes
          for (let k = 0; k < 6; k++) {
            const a = (k * Math.PI) / 3;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * rig.width * 0.31, Math.sin(a) * rig.width * 0.31);
            ctx.lineTo(Math.cos(a) * rig.width * 0.44, Math.sin(a) * rig.width * 0.44);
            ctx.stroke();
          }
          ctx.restore();
        } else {
          const shadowScale = st.action === "drag" || st.action === "fling" ? 0.42 : Math.max(0.5, 1 + p.bodyDy / 85);
          ctx.save();
          ctx.fillStyle = "rgba(38, 28, 34, 0.16)";
          ctx.beginPath();
          ctx.ellipse(
            rig.width * 0.5,
            rig.height - 6,
            (st.form === "chibi" ? 64 : 84) * shadowScale,
            (st.form === "chibi" ? 11 : 14) * shadowScale,
            0,
            0,
            Math.PI * 2,
          );
          ctx.fill();
          ctx.restore();
        }

        const rootX = rig.parts.torso.pivotX;
        const rootY = rig.parts.torso.pivotY;
        ctx.save();
        ctx.translate(rootX, rootY + p.bodyDy);
        ctx.rotate((p.bodyRot * Math.PI) / 180);
        ctx.scale(p.bodyScaleX, p.bodyScaleY);
        ctx.translate(-rootX, -rootY);

        const drawRigPart = (name: PartName, rotDeg: number, dx = 0, dy = 0) => {
          const img = imgs[name];
          if (!img) return;
          const m = rig.parts[name];
          ctx.save();
          ctx.translate(m.pivotX + dx, m.pivotY + dy);
          ctx.rotate((rotDeg * Math.PI) / 180);
          ctx.drawImage(img, m.x - m.pivotX, m.y - m.pivotY, m.w, m.h);
          ctx.restore();
        };

        drawRigPart("back_hair", p.hairLag * 0.72 + p.headRot * 0.32, 0, p.headDy * 0.35);
        drawRigPart("left_leg", p.leftLegRot, 0, p.leftLegDy);
        drawRigPart("right_leg", p.rightLegRot, 0, p.rightLegDy);
        drawRigPart("torso", 0, 0, 0);
        drawRigPart("left_arm", p.leftArmRot, 0, 0);
        drawRigPart("right_arm", p.rightArmRot, 0, 0);

        const headImg = imgs.head;
        if (headImg) {
          const hm = rig.parts.head;
          ctx.save();
          ctx.translate(hm.pivotX, hm.pivotY + p.headDy);
          ctx.rotate((p.headRot * Math.PI) / 180);
          ctx.drawImage(headImg, hm.x - hm.pivotX, hm.y - hm.pivotY, hm.w, hm.h);

          const expr =
            st.action === "happy" || st.action === "dance" || st.action === "eat" || st.action === "wave"
              ? "happy"
              : st.action === "sleep"
                ? "sleep"
                : st.action === "drag" || st.action === "fling" || st.action === "poke"
                  ? "surprise"
                  : isBlinking
                    ? "blink"
                    : "normal";

          if (expr !== "normal") {
            ctx.translate(-hm.pivotX, -hm.pivotY);

            if (expr === "blink" || expr === "happy" || expr === "sleep") {
              for (const side of ["left", "right"] as const) {
                const e = rig.eyes[side];
                ctx.fillStyle = rig.skinColor;
                ctx.beginPath();
                ctx.ellipse(e.cx, e.cy, e.rx, e.ry, 0, 0, Math.PI * 2);
                ctx.fill();

                ctx.strokeStyle = "#4A2622";
                ctx.lineWidth = 3.2;
                ctx.lineCap = "round";
                ctx.beginPath();
                if (expr === "happy") {
                  ctx.arc(e.cx, e.cy + e.ry * 0.25, e.rx * 0.68, Math.PI * 1.12, Math.PI * 1.88);
                } else if (expr === "sleep") {
                  ctx.arc(e.cx, e.cy - e.ry * 0.12, e.rx * 0.68, Math.PI * 0.14, Math.PI * 0.86);
                } else {
                  ctx.moveTo(e.cx - e.rx * 0.68, e.cy + 1.5);
                  ctx.quadraticCurveTo(e.cx, e.cy + 4.5, e.cx + e.rx * 0.68, e.cy + 1.5);
                }
                ctx.stroke();
              }
            }

            if (expr === "sleep" || expr === "surprise" || st.action === "eat") {
              const m = rig.mouth;
              ctx.fillStyle = rig.skinColor;
              ctx.beginPath();
              ctx.ellipse(m.cx, m.cy, m.rx, m.ry, 0, 0, Math.PI * 2);
              ctx.fill();

              ctx.fillStyle = expr === "sleep" ? "#E29596" : "#E57D87";
              ctx.strokeStyle = "#5F302C";
              ctx.lineWidth = 2.0;
              ctx.beginPath();
              const mr = st.action === "eat" ? 4 + Math.abs(Math.sin(elapsed * 11)) * 3.5 : expr === "sleep" ? 4.2 : 6.0;
              ctx.ellipse(m.cx, m.cy + 0.5, mr, mr * 0.95, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }

            if (expr === "happy" || expr === "surprise") {
              for (const side of ["left", "right"] as const) {
                const c = rig.cheeks[side];
                ctx.fillStyle = expr === "happy" ? "rgba(242, 114, 130, 0.42)" : "rgba(242, 130, 140, 0.28)";
                ctx.beginPath();
                ctx.ellipse(c.cx, c.cy, c.rx, c.ry, 0, 0, Math.PI * 2);
                ctx.fill();
              }
            }

            // Panic sweat drop when dragged/flung!
            if (st.action === "drag" || st.action === "fling") {
              const dropX = rig.eyes.right.cx + 26;
              const dropY = rig.eyes.right.cy - 18 + Math.sin(elapsed * 16) * 4;
              ctx.fillStyle = "rgba(122, 204, 255, 0.92)";
              ctx.beginPath();
              ctx.moveTo(dropX, dropY - 12);
              ctx.quadraticCurveTo(dropX + 9, dropY + 4, dropX, dropY + 9);
              ctx.quadraticCurveTo(dropX - 9, dropY + 4, dropX, dropY - 12);
              ctx.fill();
            }
          }

          ctx.restore();
        }

        // Action-specific floating visual props drawn right in-rig!
        if (st.action === "eat") {
          // Cute golden Suzhou osmanthus cake (桂花糕) bobbing near her hands!
          const cx = rig.parts.torso.pivotX - 24;
          const cy = rig.parts.torso.pivotY - (st.form === "full" ? 102 : 42) + Math.sin(elapsed * 11) * 6;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.fillStyle = "#FBE7B2";
          ctx.strokeStyle = "#B87E2A";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(-22, -16, 44, 30, 8);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#E09A2B";
          ctx.beginPath();
          ctx.arc(-8, -4, 4, 0, Math.PI * 2);
          ctx.arc(6, -6, 3.5, 0, Math.PI * 2);
          ctx.arc(2, 4, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else if (st.action === "study") {
          // Glowing floating golden study tome beside her!
          const bx = rig.parts.torso.pivotX - (st.form === "full" ? 105 : 78);
          const by = rig.parts.torso.pivotY - (st.form === "full" ? 56 : 18) + Math.sin(elapsed * 3.4) * 8;
          ctx.save();
          ctx.translate(bx, by);
          ctx.rotate(-0.14);
          ctx.fillStyle = "#8E1F32";
          ctx.strokeStyle = "#F0BE5C";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(-24, -18, 48, 34, 5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#FFF8E8";
          ctx.fillRect(-19, -13, 17, 24);
          ctx.fillRect(2, -13, 17, 24);
          ctx.restore();
        } else if (st.action === "dance") {
          // Floating musical notes ♪ ♫
          ctx.save();
          ctx.font = `700 ${st.form === "full" ? 34 : 26}px sans-serif`;
          ctx.fillStyle = "#E69A28";
          ctx.fillText("♪", rig.width * 0.78 + Math.sin(elapsed * 6) * 8, rig.height * 0.22 - ((elapsed * 40) % 36));
          ctx.fillStyle = "#B82A42";
          ctx.fillText("♫", rig.width * 0.14 + Math.cos(elapsed * 5) * 8, rig.height * 0.34 - ((elapsed * 34 + 18) % 36));
          ctx.restore();
        }

        ctx.restore(); // end root body transform

        // Independent floating crimson-gold Star Spirit
        const gImg = imgs.ginkgo;
        if (gImg) {
          const gm = rig.parts.ginkgo;
          ctx.save();
          ctx.translate(gm.pivotX + p.ginkgoDx, gm.pivotY + p.ginkgoDy);
          ctx.rotate((p.ginkgoRot * Math.PI) / 180);
          ctx.scale(p.ginkgoScale, p.ginkgoScale);
          ctx.drawImage(gImg, gm.x - gm.pivotX, gm.y - gm.pivotY, gm.w, gm.h);
          ctx.restore();
        }

        ctx.restore();
      } else {
        lastTs = now;
      }

      if (!reducedMotion) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [loadedForm, form, width, height, action, facingLeft]);

  return (
    <span className="jn-rig-stage" style={{ width, height }}>
      {loadedForm !== form && (
        <img
          src={assetUrl(form === "chibi" ? "/mascot/su-xiaowu-chibi.webp" : "/mascot/su-xiaowu-full.webp")}
          alt={form === "chibi" ? "苏小吴星穹 Q 版桌宠" : "苏小吴白金星穹立绘桌宠"}
          draggable={false}
          className="jn-mascot-img"
        />
      )}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="jn-mascot-canvas"
        style={{
          width,
          height,
          opacity: loadedForm === form ? 1 : 0,
        }}
      />
    </span>
  );
}
