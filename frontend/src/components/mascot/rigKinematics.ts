import type { PoseState, RigAction } from "./rigData";

export function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export function computeTargetPose(
  action: RigAction,
  t: number,
  form: "chibi" | "full",
  lookX: number,
  lookY: number,
  dragTilt: number,
): PoseState {
  const unit = form === "full" ? 1.4 : 1.0;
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
