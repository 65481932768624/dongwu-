"use client";

import { useEffect, useRef, useState } from "react";

import {
  assetUrl,
  PART_ORDER,
  RIG_DATA,
  ZERO_POSE,
  type PartName,
  type PoseState,
  type RigAction,
} from "./mascot/rigData";
import { computeTargetPose, lerp } from "./mascot/rigKinematics";

export type { RigAction };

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
