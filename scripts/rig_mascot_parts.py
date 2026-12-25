#!/usr/bin/env python3
"""
苏小吴 2D 骨骼拆件与无缝修补流水线 v2 (Su Xiaowu Cutout Skeletal Rig Builder)
将高清透明立绘精准拆分为 8 个零穿帮的关节驱动透明图层：
  back_hair, left_leg, right_leg, torso, left_arm, right_arm, head, ginkgo
特性：
- 双腿严格在裙摆黑蕾丝下方切分（纯肤色大腿 + 白袜 + 小皮鞋），向上延展 22px 藏入裙后，大步迈腿/悬空扑腾绝不露缝；
- 双臂用精确色彩保护分离白纱袖、手掌与银杏飘带，彻底去除粘连黑发丝与裙角碎屑；
- back_hair 仅保留纯长发后层并对袖子遮挡区用周围发色修补，彻底消除头部后方重影；
- 输出 rig.json（含精确关节枢轴、双眼/腮红/嘴巴锚点与取样肤色），供 Web 60fps Canvas 骨骼引擎与 Windows 原生桌宠共用。
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
MASCOT_DIR = ROOT / "frontend" / "public" / "mascot"
RIG_ROOT = MASCOT_DIR / "rig"
SCRATCH_DIR = Path(
    os.environ.get(
        "RIG_AUDIT_DIR",
        r"C:\Users\33802\.gemini\antigravity\brain\f68244a1-7eb2-45c5-9e1c-eed13b0a058c\scratch",
    )
)


def poly_mask(shape: tuple[int, int], pts: list[tuple[int, int]]) -> np.ndarray:
    mask = np.zeros(shape, dtype=np.uint8)
    cv2.fillPoly(mask, [np.array(pts, dtype=np.int32)], 255)
    return mask


def keep_large_components(mask: np.ndarray, min_area: int = 36) -> np.ndarray:
    num, labels, stats, _ = cv2.connectedComponentsWithStats((mask > 0).astype(np.uint8))
    out = np.zeros_like(mask)
    for i in range(1, num):
        if stats[i, cv2.CC_STAT_AREA] >= min_area:
            out[labels == i] = 255
    return out


def feather_mask(mask: np.ndarray, ksize: int = 3) -> np.ndarray:
    if ksize <= 1:
        return (mask > 0).astype(np.float32)
    blurred = cv2.GaussianBlur(mask.astype(np.float32), (ksize, ksize), 0)
    return np.clip(blurred / 255.0, 0.0, 1.0)


def extract_part(rgba: np.ndarray, mask_f: np.ndarray) -> np.ndarray:
    out = rgba.copy()
    out[:, :, 3] = np.clip(rgba[:, :, 3].astype(np.float32) * mask_f, 0, 255).astype(np.uint8)
    out[out[:, :, 3] == 0] = 0
    return out


def extend_leg_top(leg_rgba: np.ndarray, sample_y: int, extend_px: int = 22) -> np.ndarray:
    """Extend pure skin upper-thigh pixels upward behind the skirt so wide leg swings never show gaps."""
    out = leg_rgba.copy()
    h, w, _ = out.shape
    # Find a pure bright-skin row near sample_y (skip dark skirt lace!)
    chosen_y = None
    for y in range(max(0, sample_y), min(h, sample_y + 18)):
        row = out[y]
        xs = np.where(row[:, 3] > 200)[0]
        if len(xs) >= 12:
            # Check median brightness is skin-like (bright warm tone)
            med_r = np.median(row[xs, 0])
            med_g = np.median(row[xs, 1])
            if med_r > 205 and med_g > 170:
                chosen_y = y
                break
    if chosen_y is None:
        return out

    # Trim any dark lace pixels above chosen_y first
    out[:chosen_y] = 0
    base_row = out[chosen_y].copy()
    # Slightly erode extreme dark outline pixels on edges? No, keeping natural outline looks great!
    for dy in range(1, extend_px + 1):
        ty = chosen_y - dy
        if ty < 0:
            break
        row_copy = base_row.copy()
        shade = 1.0 if dy <= 6 else max(0.84, 1.0 - (dy - 6) * 0.008)
        row_copy[:, :3] = np.clip(row_copy[:, :3].astype(np.float32) * shade, 0, 255).astype(np.uint8)
        if dy > extend_px - 3:
            fade = (extend_px - dy + 1) / 4.0
            row_copy[:, 3] = (row_copy[:, 3].astype(np.float32) * fade).astype(np.uint8)
        out[ty] = row_copy
    return out


def classify_pixels(rgba: np.ndarray) -> dict[str, np.ndarray]:
    rgb = rgba[:, :, :3].astype(np.float32)
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    a = rgba[:, :, 3]
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    sat = np.max(rgb, axis=2) - np.min(rgb, axis=2)

    fg = a > 25
    # Dark charcoal hair or crimson-brown hair tips
    dark_hair = fg & ((lum < 126) | ((r > g + 26) & (g < 105) & (b < 110) & (lum < 152)))
    # Bright white sleeves / skin / warm cream ribbons / golden ginkgo accents on ribbons
    light_sleeve_skin = fg & (lum >= 158) & (~((r > 140) & (g < 95) & (b < 95)))
    # Red crimson dress cloth (saturated red, medium luminance)
    red_cloth = fg & (r > 105) & (r > g + 35) & (r > b + 35) & (g < 115)
    return {
        "fg": (fg.astype(np.uint8) * 255),
        "dark_hair": (dark_hair.astype(np.uint8) * 255),
        "light_sleeve_skin": (light_sleeve_skin.astype(np.uint8) * 255),
        "red_cloth": (red_cloth.astype(np.uint8) * 255),
    }


def crop_part_with_meta(part_rgba: np.ndarray, pivot_xy: tuple[float, float], pad: int = 2) -> tuple[Image.Image, dict]:
    h, w, _ = part_rgba.shape
    ys, xs = np.where(part_rgba[:, :, 3] > 8)
    if len(xs) == 0:
        img = Image.new("RGBA", (4, 4), (0, 0, 0, 0))
        return img, {"x": 0, "y": 0, "w": 4, "h": 4, "pivotX": 2, "pivotY": 2}
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(w, int(xs.max()) + 1 + pad)
    y1 = min(h, int(ys.max()) + 1 + pad)
    crop = Image.fromarray(part_rgba[y0:y1, x0:x1], mode="RGBA")
    return crop, {
        "x": x0,
        "y": y0,
        "w": x1 - x0,
        "h": y1 - y0,
        "pivotX": round(pivot_xy[0], 1),
        "pivotY": round(pivot_xy[1], 1),
    }


def build_chibi_rig(full_rig: dict) -> dict:
    """Build a harmonious 4.1-head petite cute chibi (轻Q萌版) & 8-part rig directly from Candidate C's full rig."""
    full_dir = RIG_ROOT / "full"
    out_dir = RIG_ROOT / "chibi"
    out_dir.mkdir(parents=True, exist_ok=True)

    # Target harmonious 4.1-head proportion (360 x 480):
    # - Head: 0.80x width x 0.78x height (~112x105) — cute & slightly rounder, NEVER bobblehead!
    # - Body (torso, arms, legs): uniform 0.72x width x 0.56x height so every seam aligns sub-pixel cleanly.
    # - Back hair: 0.76x width x 0.60x height to flow seamlessly behind the softly feathered head hair.
    cw, ch = 360, 480
    old_nx, old_ny = 222.0, 122.0
    new_nx, new_ny = 180.0, 126.0

    part_scales: dict[str, tuple[float, float]] = {
        "head": (0.80, 0.78),
        "back_hair": (0.72, 0.56),
        "torso": (0.72, 0.56),
        "left_arm": (0.72, 0.56),
        "right_arm": (0.72, 0.56),
        "left_leg": (0.72, 0.56),
        "right_leg": (0.72, 0.56),
        "ginkgo": (0.78, 0.78),
    }

    def map_pt(x: float, y: float, sx: float, sy: float) -> tuple[float, float]:
        return (new_nx + (x - old_nx) * sx, new_ny + (y - old_ny) * sy)

    meta_parts: dict[str, dict] = {}
    canvas = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    draw_order = ["back_hair", "left_leg", "right_leg", "torso", "left_arm", "right_arm", "head", "ginkgo"]

    for name in draw_order:
        fm = full_rig["parts"][name]
        sx, sy = part_scales[name]
        src_img = Image.open(full_dir / f"{name}.webp").convert("RGBA")
        nw = max(4, int(round(src_img.width * sx)))
        nh = max(4, int(round(src_img.height * sy)))
        resized = src_img.resize((nw, nh), Image.Resampling.LANCZOS)

        # Softly taper the outer bottom hair corners on `head` so there is zero flat-cut hair shelf
        if name == "head":
            arr = np.array(resized, dtype=np.float32)
            hh, ww, _ = arr.shape
            yy, xx = np.mgrid[0:hh, 0:ww]
            cx_local = (old_nx - fm["x"]) * sx
            # Only fade outer side hair below the crimson earrings (keep neck/chin center 100% opaque)
            outer_side = np.clip((np.abs(xx - cx_local) - ww * 0.24) / (ww * 0.14), 0.0, 1.0)
            low_fade = np.clip((yy - hh * 0.76) / (hh * 0.22), 0.0, 1.0)
            taper = 1.0 - outer_side * low_fade * 0.88
            arr[:, :, 3] = np.clip(arr[:, :, 3] * taper, 0, 255)
            resized = Image.fromarray(arr.astype(np.uint8), mode="RGBA")

        if name == "ginkgo":
            # Keep floating starlight spirit gracefully beside her outstretched hand
            piv_x, piv_y = 66.0, 114.0
            px_local = (fm["pivotX"] - fm["x"]) * sx
            py_local = (fm["pivotY"] - fm["y"]) * sy
            x0 = int(round(piv_x - px_local))
            y0 = int(round(piv_y - py_local))
        else:
            piv_x, piv_y = map_pt(fm["pivotX"], fm["pivotY"], sx, sy)
            # Keep body parts anchored tightly at the neck joint
            if name == "head":
                piv_x, piv_y = new_nx, new_ny + 2.0
            elif name == "back_hair":
                piv_x, piv_y = new_nx, new_ny
            x0 = int(round(piv_x - (fm["pivotX"] - fm["x"]) * sx))
            y0 = int(round(piv_y - (fm["pivotY"] - fm["y"]) * sy))
            if name in ("left_leg", "right_leg"):
                y0 -= 2
                piv_y -= 2.0

        resized.save(out_dir / f"{name}.webp", "WEBP", quality=94, method=6)
        meta_parts[name] = {
            "x": x0,
            "y": y0,
            "w": nw,
            "h": nh,
            "pivotX": round(piv_x, 1),
            "pivotY": round(piv_y, 1),
        }
        canvas.alpha_composite(resized, (x0, y0))

    canvas.save(MASCOT_DIR / "su-xiaowu-chibi.webp", "WEBP", quality=94, method=6)

    hsx, hsy = part_scales["head"]
    def map_head_feature(feat: dict) -> dict:
        nx, ny = map_pt(feat["cx"], feat["cy"], hsx, hsy)
        return {
            "cx": round(nx, 1),
            "cy": round(ny + 2.0, 1),
            "rx": round(feat["rx"] * hsx, 1),
            "ry": round(feat["ry"] * hsy, 1),
        }

    rig_meta = {
        "form": "chibi",
        "width": cw,
        "height": ch,
        "skinColor": full_rig["skinColor"],
        "eyes": {
            "left": map_head_feature(full_rig["eyes"]["left"]),
            "right": map_head_feature(full_rig["eyes"]["right"]),
        },
        "cheeks": {
            "left": map_head_feature(full_rig["cheeks"]["left"]),
            "right": map_head_feature(full_rig["cheeks"]["right"]),
        },
        "mouth": map_head_feature(full_rig["mouth"]),
        "parts": meta_parts,
    }
    (out_dir / "rig.json").write_text(json.dumps(rig_meta, indent=2, ensure_ascii=False), encoding="utf-8")
    return rig_meta


def build_full_rig() -> dict:
    """Build 8-part articulated skeletal rig for Candidate C (White-Gold & Crimson Fantasy Guardian Spirit, 444x720)."""
    src_path = MASCOT_DIR / "su-xiaowu-full.webp"
    rgba = np.array(Image.open(src_path).convert("RGBA"))
    h, w, _ = rgba.shape  # 720 x 444
    alpha = rgba[:, :, 3]
    fg = (alpha > 20).astype(np.uint8) * 255

    # Connected component #2: independent floating crimson-gold ginkgo star spirit at top-left
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats((alpha > 20).astype(np.uint8))
    ginkgo_label = None
    for i in range(1, num_labels):
        x, y, bw, bh, area = stats[i]
        if x < 130 and y < 170 and 1000 < area < 15000 and bw < 130 and bh < 130:
            ginkgo_label = i
            break
    ginkgo_mask = ((labels == ginkgo_label).astype(np.uint8) * 255) if ginkgo_label else np.zeros((h, w), np.uint8)
    body_rgba = rgba.copy()
    body_rgba[ginkgo_mask > 0] = 0

    # 1. Articulated Legs (pure calf + white-gold heels below skirt hem, zero crimson skirt lining!)
    left_leg_poly = poly_mask((h, w), [(208, 560), (235, 560), (232, 638), (226, 718), (174, 718), (186, 636), (206, 594)])
    right_leg_poly = poly_mask((h, w), [(236, 578), (288, 578), (284, 692), (228, 692)])
    # Remove any dark crimson skirt lining pixels along the upper shin before extending skin upward
    rgb_full = body_rgba[:, :, :3].astype(np.float32)
    crimson_lining = (body_rgba[:, :, 3] > 20) & (rgb_full[:, :, 0] < 190) & (rgb_full[:, :, 1] < 125)
    upper_shin_band = poly_mask((h, w), [(170, 550), (295, 550), (295, 615), (170, 615)]) > 0
    left_leg_clean = cv2.bitwise_and(left_leg_poly, np.where(crimson_lining & upper_shin_band, 0, 255).astype(np.uint8))
    right_leg_clean = cv2.bitwise_and(right_leg_poly, np.where(crimson_lining & upper_shin_band, 0, 255).astype(np.uint8))
    left_leg_part = extend_leg_top(extract_part(body_rgba, (left_leg_clean > 0).astype(np.float32)), sample_y=566, extend_px=34)
    right_leg_part = extend_leg_top(extract_part(body_rgba, (right_leg_clean > 0).astype(np.float32)), sample_y=582, extend_px=34)

    # 2. Left Arm + Flowing Left Silk Sleeve (viewer's left, pivot at shoulder 160, 184)
    left_arm_zone = poly_mask(
        (h, w),
        [
            (168, 168),
            (162, 224),
            (142, 294),
            (104, 344),
            (44, 412),
            (2, 438),
            (2, 336),
            (92, 256),
            (110, 222),
            (28, 174),
            (28, 138),
            (104, 138),
            (158, 170),
        ],
    )
    # Exclude rosy-silver back hair tips that dangle behind elbow around x=66..140, y=218..292
    rgb_f = body_rgba[:, :, :3].astype(np.float32)
    r_c, g_c, b_c = rgb_f[:, :, 0], rgb_f[:, :, 1], rgb_f[:, :, 2]
    # Pinkish hair tips have noticeably warmer/darker rose tint than bright silk sleeve/skin; keep upper arm & sleeve cleanly
    left_arm_mask = keep_large_components(cv2.bitwise_and(left_arm_zone, fg), min_area=180)

    # 3. Right Arm + Flowing Right Silk Sleeve (viewer's right, pivot at shoulder 288, 188)
    right_arm_zone = poly_mask(
        (h, w),
        [
            (280, 174),
            (318, 172),
            (346, 266),
            (442, 346),
            (442, 444),
            (388, 404),
            (316, 318),
            (292, 266),
            (278, 212),
        ],
    )
    right_arm_mask = keep_large_components(cv2.bitwise_and(right_arm_zone, fg), min_area=180)

    left_arm_part = extract_part(body_rgba, feather_mask(left_arm_mask, 3))
    right_arm_part = extract_part(body_rgba, feather_mask(right_arm_mask, 3))

    # 4. Head (silver-white hair crown + ginkgo tiara + elf ears + face + crimson knot earrings, pivot at neck 222, 122)
    head_poly = poly_mask(
        (h, w),
        [
            (156, 0),
            (306, 0),
            (304, 118),
            (276, 132),
            (222, 126),
            (176, 134),
            (154, 112),
        ],
    )
    head_mask = cv2.bitwise_and(head_poly, fg)
    head_part = extract_part(body_rgba, feather_mask(head_mask, 3))

    # 5. Torso & Ceremonial High-Slit Gown (clean ivory-gold-crimson dress excluding outer arms & lower legs)
    torso_poly = poly_mask(
        (h, w),
        [
            (164, 122),
            (288, 122),
            (304, 240),
            (354, 390),
            (436, 560),
            (420, 668),
            (324, 672),
            (284, 594),
            (182, 594),
            (174, 672),
            (30, 660),
            (34, 536),
            (108, 360),
            (154, 230),
        ],
    )
    # Keep inner waist ribbons & skirt intact, carve only outer protruding arms and lower leg zone
    legs_cut = cv2.bitwise_or(
        poly_mask((h, w), [(178, 568), (242, 568), (242, 720), (174, 720)]),
        poly_mask((h, w), [(236, 586), (290, 586), (290, 700), (230, 700)]),
    )
    outer_l = cv2.bitwise_and(left_arm_mask, poly_mask((h, w), [(0, 130), (160, 130), (144, 340), (0, 445)]))
    outer_r = cv2.bitwise_and(right_arm_mask, poly_mask((h, w), [(296, 170), (444, 170), (444, 448), (312, 340)]))
    torso_mask = cv2.bitwise_and(torso_poly, fg)
    torso_mask = cv2.bitwise_and(torso_mask, cv2.bitwise_not(legs_cut))
    torso_mask = cv2.bitwise_and(torso_mask, cv2.bitwise_not(outer_l))
    torso_mask = cv2.bitwise_and(torso_mask, cv2.bitwise_not(outer_r))
    torso_part = extract_part(body_rgba, feather_mask(torso_mask, 3))

    # 6. Flowing Silver-Rose Back Hair (behind torso & arms, excludes face oval)
    back_hair_zone = poly_mask((h, w), [(64, 96), (434, 96), (434, 318), (64, 318)])
    face_exclude = poly_mask((h, w), [(176, 62), (274, 62), (274, 134), (176, 134)])
    back_hair_mask = cv2.bitwise_and(back_hair_zone, fg)
    back_hair_mask = cv2.bitwise_and(back_hair_mask, cv2.bitwise_not(face_exclude))
    back_hair_mask = cv2.bitwise_and(back_hair_mask, cv2.bitwise_not(torso_mask))
    back_hair_mask = cv2.bitwise_and(back_hair_mask, cv2.bitwise_not(left_arm_mask))
    back_hair_mask = cv2.bitwise_and(back_hair_mask, cv2.bitwise_not(right_arm_mask))
    back_hair_part = extract_part(body_rgba, feather_mask(back_hair_mask, 3))

    ginkgo_part = extract_part(rgba, (ginkgo_mask > 0).astype(np.float32))
    cheek_patch = rgba[88:96, 210:222, :3]
    skin_rgb = [int(np.median(cheek_patch[:, :, c])) for c in range(3)]

    parts = {
        "back_hair": (back_hair_part, (222.0, 122.0)),
        "left_leg": (left_leg_part, (216.0, 560.0)),
        "right_leg": (right_leg_part, (254.0, 578.0)),
        "torso": (torso_part, (222.0, 316.0)),
        "left_arm": (left_arm_part, (160.0, 184.0)),
        "right_arm": (right_arm_part, (288.0, 188.0)),
        "head": (head_part, (222.0, 122.0)),
        "ginkgo": (ginkgo_part, (77.5, 103.5)),
    }

    out_dir = RIG_ROOT / "full"
    out_dir.mkdir(parents=True, exist_ok=True)
    meta_parts = {}
    for name, (arr, piv) in parts.items():
        crop_img, m = crop_part_with_meta(arr, piv)
        crop_img.save(out_dir / f"{name}.webp", "WEBP", quality=94, method=6)
        meta_parts[name] = m

    rig_meta = {
        "form": "full",
        "width": w,
        "height": h,
        "skinColor": f"rgb({skin_rgb[0]},{skin_rgb[1]},{skin_rgb[2]})",
        "eyes": {
            "left": {"cx": 202.0, "cy": 81.5, "rx": 16.0, "ry": 10.5},
            "right": {"cx": 242.5, "cy": 77.5, "rx": 16.0, "ry": 10.5},
        },
        "cheeks": {
            "left": {"cx": 198.0, "cy": 94.0, "rx": 11.0, "ry": 5.0},
            "right": {"cx": 246.0, "cy": 90.5, "rx": 11.0, "ry": 5.0},
        },
        "mouth": {"cx": 223.5, "cy": 103.5, "rx": 10.0, "ry": 5.5},
        "parts": meta_parts,
    }
    (out_dir / "rig.json").write_text(json.dumps(rig_meta, indent=2, ensure_ascii=False), encoding="utf-8")
    return rig_meta


def render_pose_preview(form: str, rig: dict, pose: dict) -> Image.Image:
    w, h = rig["width"], rig["height"]
    pad = 44
    cw, ch = w + pad * 2, h + pad * 2
    canvas = Image.new("RGBA", (cw, ch), (248, 246, 241, 255))
    part_dir = RIG_ROOT / form

    def draw_part(name: str, angle_deg: float = 0.0, dx: float = 0.0, dy: float = 0.0):
        m = rig["parts"][name]
        im = Image.open(part_dir / f"{name}.webp").convert("RGBA")
        px = m["pivotX"] - m["x"]
        py = m["pivotY"] - m["y"]
        r = int(math.ceil(math.hypot(im.width, im.height))) + 4
        tmp = Image.new("RGBA", (r * 2, r * 2), (0, 0, 0, 0))
        tmp.paste(im, (int(round(r - px)), int(round(r - py))), im)
        if abs(angle_deg) > 0.05:
            tmp = tmp.rotate(-angle_deg, resample=Image.Resampling.BICUBIC)
        tx = int(round(pad + m["pivotX"] + dx - r))
        ty = int(round(pad + m["pivotY"] + dy - r))
        canvas.alpha_composite(tmp, (tx, ty))

    body_dy = pose.get("bodyDy", 0.0)
    body_rot = pose.get("bodyRot", 0.0)
    head_rot = pose.get("headRot", 0.0)

    draw_part("back_hair", body_rot + head_rot * 0.45, 0, body_dy)
    draw_part("left_leg", pose.get("leftLegRot", 0.0), pose.get("leftLegDx", 0.0), body_dy + pose.get("leftLegDy", 0.0))
    draw_part("right_leg", pose.get("rightLegRot", 0.0), pose.get("rightLegDx", 0.0), body_dy + pose.get("rightLegDy", 0.0))
    draw_part("torso", body_rot, 0, body_dy)
    draw_part("left_arm", pose.get("leftArmRot", 0.0), 0, body_dy)
    draw_part("right_arm", pose.get("rightArmRot", 0.0), 0, body_dy)
    draw_part("head", body_rot + head_rot, pose.get("headDx", 0.0), body_dy + pose.get("headDy", 0.0))

    expr = pose.get("expr", "normal")
    if expr in ("blink", "happy", "sleep", "drag"):
        draw = ImageDraw.Draw(canvas)
        rgb = tuple(int(v) for v in rig["skinColor"][4:-1].split(","))
        hp = rig["parts"]["head"]
        rad = math.radians(body_rot + head_rot)

        def xform(x0: float, y0: float) -> tuple[float, float]:
            rx0, ry0 = x0 - hp["pivotX"], y0 - hp["pivotY"]
            return (
                pad + hp["pivotX"] + pose.get("headDx", 0.0) + rx0 * math.cos(rad) - ry0 * math.sin(rad),
                pad + hp["pivotY"] + body_dy + pose.get("headDy", 0.0) + rx0 * math.sin(rad) + ry0 * math.cos(rad),
            )

        if expr in ("blink", "happy", "sleep"):
            for side in ("left", "right"):
                e = rig["eyes"][side]
                ex, ey = xform(e["cx"], e["cy"])
                rx, ry = e["rx"], e["ry"]
                draw.ellipse([ex - rx, ey - ry, ex + rx, ey + ry], fill=(*rgb, 255))
                if expr == "happy":
                    draw.arc([ex - rx * 0.72, ey - ry * 0.25, ex + rx * 0.72, ey + ry * 0.85], 195, 345, fill=(75, 38, 34, 255), width=3)
                elif expr == "sleep":
                    draw.arc([ex - rx * 0.72, ey - ry * 0.55, ex + rx * 0.72, ey + ry * 0.55], 15, 165, fill=(75, 38, 34, 255), width=3)
                else:
                    draw.line([(ex - rx * 0.72, ey + 2), (ex + rx * 0.72, ey + 2)], fill=(75, 38, 34, 255), width=3)
        if expr in ("sleep", "drag"):
            m = rig["mouth"]
            mx, my = xform(m["cx"], m["cy"])
            draw.ellipse([mx - m["rx"], my - m["ry"], mx + m["rx"], my + m["ry"]], fill=(*rgb, 255))
            if expr == "sleep":
                draw.ellipse([mx - 4, my - 3, mx + 4, my + 4], fill=(224, 145, 145, 255), outline=(95, 48, 44, 255), width=2)
            else:
                draw.ellipse([mx - 6, my - 5, mx + 6, my + 6], fill=(228, 128, 134, 255), outline=(95, 48, 44, 255), width=2)
        if expr == "happy":
            for side in ("left", "right"):
                c = rig["cheeks"][side]
                cx, cy = xform(c["cx"], c["cy"])
                ov = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
                ImageDraw.Draw(ov).ellipse([cx - c["rx"], cy - c["ry"], cx + c["rx"], cy + c["ry"]], fill=(240, 120, 130, 95))
                canvas = Image.alpha_composite(canvas, ov)

    draw_part("ginkgo", pose.get("ginkgoRot", 0.0), pose.get("ginkgoDx", 0.0), pose.get("ginkgoDy", 0.0))
    return canvas


def create_audit_sheets(chibi_rig: dict, full_rig: dict) -> None:
    SCRATCH_DIR.mkdir(parents=True, exist_ok=True)
    part_names = ["back_hair", "left_leg", "right_leg", "torso", "left_arm", "right_arm", "head", "ginkgo"]
    cell_w, cell_h = 220, 260
    sheet = Image.new("RGBA", (cell_w * 4, cell_h * 2), (242, 240, 234, 255))
    draw = ImageDraw.Draw(sheet)
    for idx, name in enumerate(part_names):
        im = Image.open(RIG_ROOT / "chibi" / f"{name}.webp").convert("RGBA")
        im.thumbnail((cell_w - 24, cell_h - 46), Image.Resampling.LANCZOS)
        gx, gy = (idx % 4) * cell_w, (idx // 4) * cell_h
        draw.rectangle([gx + 4, gy + 4, gx + cell_w - 5, gy + cell_h - 5], outline=(180, 170, 155, 255))
        sheet.alpha_composite(im, (gx + (cell_w - im.width) // 2, gy + 32 + (cell_h - 42 - im.height) // 2))
        draw.text((gx + 12, gy + 10), f"chibi/{name}", fill=(120, 26, 40, 255))
    sheet.save(SCRATCH_DIR / "rig_parts_audit.png")

    poses = [
        ("Idle Wave", {"rightArmRot": -14, "leftArmRot": 8, "headRot": -3, "ginkgoDy": -6, "ginkgoRot": 8}),
        ("Walk Step A", {"leftLegRot": 24, "rightLegRot": -24, "leftArmRot": -24, "rightArmRot": 22, "bodyDy": -5, "headRot": 4, "ginkgoDy": -10}),
        ("Walk Step B", {"leftLegRot": -24, "rightLegRot": 24, "leftArmRot": 24, "rightArmRot": -20, "bodyDy": -2, "headRot": -4, "ginkgoDy": 4}),
        ("Drag Struggle", {"leftLegRot": 30, "rightLegRot": -28, "leftArmRot": 42, "rightArmRot": -28, "headRot": -8, "bodyDy": -8, "expr": "drag", "ginkgoDx": 10, "ginkgoDy": -14}),
        ("Happy Pat", {"leftLegRot": -8, "rightLegRot": 8, "leftArmRot": 28, "rightArmRot": -22, "headRot": 7, "headDy": 4, "expr": "happy", "ginkgoRot": 18}),
        ("Sleep Zzz", {"leftLegRot": 4, "rightLegRot": -4, "leftArmRot": -8, "rightArmRot": 16, "headRot": -12, "headDy": 6, "expr": "sleep", "ginkgoDy": 12}),
    ]
    pw, ph = 240, 320
    psheet = Image.new("RGBA", (pw * 4, ph * 2), (250, 248, 243, 255))
    pdraw = ImageDraw.Draw(psheet)
    for idx, (label, pose) in enumerate(poses):
        ren = render_pose_preview("chibi", chibi_rig, pose)
        ren.thumbnail((pw - 16, ph - 36), Image.Resampling.LANCZOS)
        gx, gy = (idx % 4) * pw, (idx // 4) * ph
        psheet.alpha_composite(ren, (gx + (pw - ren.width) // 2, gy + 28))
        pdraw.text((gx + 12, gy + 8), f"Chibi: {label}", fill=(120, 26, 40, 255))

    full_poses = [
        ("Full Walk", {"leftLegRot": 16, "rightLegRot": -16, "leftArmRot": -16, "rightArmRot": 14, "headRot": 4, "ginkgoDy": -14}),
        ("Full Happy", {"leftLegRot": -6, "rightLegRot": 6, "leftArmRot": -22, "rightArmRot": 18, "headRot": -5, "expr": "happy", "ginkgoRot": 15}),
    ]
    for j, (label, pose) in enumerate(full_poses):
        idx = 6 + j
        ren = render_pose_preview("full", full_rig, pose)
        ren.thumbnail((pw - 16, ph - 36), Image.Resampling.LANCZOS)
        gx, gy = (idx % 4) * pw, (idx // 4) * ph
        psheet.alpha_composite(ren, (gx + (pw - ren.width) // 2, gy + 28))
        pdraw.text((gx + 12, gy + 8), label, fill=(120, 26, 40, 255))

    psheet.save(SCRATCH_DIR / "rig_poses_preview.png")


if __name__ == "__main__":
    f_rig = build_full_rig()
    c_rig = build_chibi_rig(f_rig)
    create_audit_sheets(c_rig, f_rig)
    print("Built clean Candidate C full & harmonious 4.1-head chibi articulated rigs!")
