export const MASCOT_ASSET_VER = "16";

export function assetUrl(path: string) {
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

export type PartName =
  | "back_hair"
  | "left_leg"
  | "right_leg"
  | "torso"
  | "left_arm"
  | "right_arm"
  | "head"
  | "ginkgo";

export interface PartRect {
  x: number;
  y: number;
  w: number;
  h: number;
  pivotX: number;
  pivotY: number;
}

export interface RigMeta {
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
export const RIG_DATA: Record<"chibi" | "full", RigMeta> = {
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

export const PART_ORDER: PartName[] = [
  "back_hair",
  "left_leg",
  "right_leg",
  "torso",
  "left_arm",
  "right_arm",
  "head",
  "ginkgo",
];

export interface PoseState {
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

export const ZERO_POSE: PoseState = {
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
