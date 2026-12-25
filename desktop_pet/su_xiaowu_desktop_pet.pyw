#!/usr/bin/env python3
"""
苏小吴 · 苏州大学校徽拟人化 Windows 永久常驻桌面宠物 (Su Xiaowu Desktop Pet)
参考 GitHub 开源 Shimeji / VPet / PyQt-Desktop-Pet 交互架构，采用零额外依赖的
Python tkinter + Pillow 实现真正透明、无边框、始终置顶的 Windows 独立桌宠：
- 支持脱离浏览器永久留在电脑桌面上，支持一键设置 Windows 开机自动启动；
- 支持自由拖拽、松手重力落回任务栏、桌面自主漫步巡游、轻功跳跃、摸头互动、
  25 分钟东吴番茄专注自习、打盹小憩（Zzz 气泡）及一键直达「希望角」网页影院。
"""

from __future__ import annotations

from collections import OrderedDict
import json
import math
import os
import random
import sys
import threading
import time
import webbrowser
import tkinter as tk
from dataclasses import dataclass
from pathlib import Path
from PIL import Image, ImageColor, ImageDraw, ImageTk

APP_URL = "https://65481932768624.github.io/dongwu-/"
HOPE_URL = "https://65481932768624.github.io/dongwu-/?hope=1"
CHROMA_HEX = "#01FF01"
CHROMA_RGB = (1, 255, 1)

QUOTES = {
    "idle": [
        "点我可以打开互动菜单哦！想去「希望角」还是开始自习？",
        "苏小吴一直留在你的桌面上陪着你学习～",
        "天赐庄的钟声在等你上岸，今天也要加油呀！",
    ],
    "walk": [
        "哒哒哒～沿任务栏巡逻中，替你赶走摸鱼怪！",
        "在桌面上散散步，写代码刷题思路更清晰～",
    ],
    "jump": [
        "嘿咻！接住天赐庄的金秋银杏，好运加满！",
        "大鹏一日同风起，今天也要扶摇直上！",
    ],
    "happy": [
        "嘿嘿，谢谢摸头！把双倍好运分给你～",
        "被夸奖啦！我们一起把保研/考研拿下！",
    ],
    "study": [
        "25 分钟东吴专注模式已开启！苏小吴安静陪你冲刺～",
    ],
    "sleep": [
        "呼噜呼噜…小憩片刻，醒来继续元气战斗 Zzz…",
    ],
}


FORTUNE_SLIPS = [
    "【上上签 · 扶摇直上】今日代码一遍过，推免/考研重点一击即破！",
    "【大吉 · 银杏护体】数学专业课全看懂，真题正确率暴涨！",
    "【鸿运 · 东吴贵人】进组套磁或竞赛组队运极佳，大胆出击！",
    "【星火 · 逆风翻盘】每一个专注的今天，都在拉大你与昨天的差距！",
]


def find_sprite_path(form: str = "chibi") -> Path:
    here = Path(__file__).resolve().parent
    fname = "su-xiaowu-full.webp" if form == "full" else "su-xiaowu-chibi.webp"
    candidates = [
        here / fname,
        here.parent / "frontend" / "public" / "mascot" / fname,
        here / "su-xiaowu-chibi.webp",
        here.parent / "frontend" / "public" / "mascot" / "su-xiaowu-chibi.webp",
    ]
    for p in candidates:
        if p.exists():
            return p
    raise FileNotFoundError(f"未找到苏小吴桌宠素材 {fname}")


def startup_vbs_path() -> Path:
    appdata = os.environ.get("APPDATA", "")
    return Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup" / "SuXiaowuDesktopPet.vbs"


def is_autostart_enabled() -> bool:
    return startup_vbs_path().exists()


def toggle_autostart(enable_only: bool = False) -> tuple[bool, str]:
    vbs = startup_vbs_path()
    if vbs.exists():
        if enable_only:
            return True, "Windows 开机自启已处于开启状态！"
        vbs.unlink(missing_ok=True)
        return False, "已取消 Windows 开机自启。"
    script = Path(__file__).resolve()
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    exe = str(pythonw if pythonw.exists() else Path(sys.executable))
    safe_exe = exe.replace('"', '""')
    safe_script = str(script).replace('"', '""')
    content = (
        'Set WshShell = CreateObject("WScript.Shell")\n'
        f'WshShell.Run """{safe_exe}"" ""{safe_script}""", 0, False\n'
    )
    vbs.parent.mkdir(parents=True, exist_ok=True)
    vbs.write_text(content, encoding="utf-16")
    return True, "已设为 Windows 开机自动启动！下次开机苏小吴将自动现身桌面～"


CANVAS_SIZE = (196, 204)
PARTS = ("back_hair", "left_leg", "right_leg", "torso", "left_arm", "right_arm", "head", "ginkgo")
# Sequence length and number of 33 ms ticks to hold each frame.
ANIMATIONS = {
    "idle": (6, 9), "idle_blink": (1, 4), "wave": (6, 3),
    "walk_r": (8, 3), "drag": (6, 2), "jump": (4, 7),
    "spin": (6, 3), "eat": (6, 3), "cast": (6, 4),
    "happy": (6, 3), "poke": (6, 2), "dance": (8, 4),
    "study": (4, 15), "sleep": (4, 22),
}
MIRRORED = {"walk_r": "walk_l", "idle": "idle_l", "idle_blink": "idle_blink_l"}


@dataclass
class Pose:
    # Clockwise degrees, with translations in the rig's coordinate system.
    body: float = 0
    dy: float = 0
    head: float = 0
    nod: float = 0
    hair: float = 0
    left_arm: float = 0
    right_arm: float = 0
    left_leg: float = 0
    right_leg: float = 0
    left_lift: float = 0
    right_lift: float = 0
    leaf_x: float = 0
    leaf_y: float = 0
    leaf_angle: float = 0


def make_pose(action: str, index: int, full: bool) -> Pose:
    phase = math.tau * index / ANIMATIONS[action][0]
    beat, sway = math.sin(phase), math.cos(phase)
    lag = math.sin(phase - 0.55)
    u = 1.4 if full else 1.0
    p = Pose(hair=5 * lag, leaf_x=10 * sway * u, leaf_y=12 * beat * u, leaf_angle=16 * beat)
    if action in ("idle", "idle_blink"):
        p.dy, p.head = -2 * u - 4 * beat * u, 5 * beat
        p.left_arm, p.right_arm = 10 + 16 * beat, -8 + 14 * sway
        p.left_leg, p.right_leg = 7 * sway, -7 * sway
    elif action == "wave":
        p.dy, p.body, p.head = -5 * abs(beat) * u, -3 + 4 * sway, 8 + 6 * beat
        p.left_arm, p.right_arm = 24 + 34 * beat, -12 + 16 * sway
        p.left_leg, p.right_leg = 10 * sway, -10 * sway
        p.hair, p.leaf_y, p.leaf_angle = 9 * lag, -10 * u + 12 * sway * u, 26 * beat
    elif action == "walk_r":
        p.dy, p.body, p.head = -12 * abs(sway) * u, 5 * beat, -8 * beat
        p.left_leg, p.right_leg = 36 * beat, -36 * beat
        p.left_lift, p.right_lift = 14 * u * max(0, sway), 14 * u * max(0, -sway)
        p.left_arm, p.right_arm = -34 * beat, 34 * beat
        p.hair, p.leaf_y = 12 * lag, -8 * u - 14 * abs(sway) * u
    elif action == "drag":
        p.dy, p.body, p.head = -12 * u + 4 * sway * u, 6 * beat, 9 * sway
        p.left_leg, p.right_leg = 44 * beat, -44 * beat
        p.left_lift, p.right_lift = 14 * u * max(0, beat), 14 * u * max(0, -beat)
        p.left_arm, p.right_arm = 32 + 38 * beat, -32 + 38 * beat
        p.hair, p.leaf_y, p.leaf_angle = 16 * lag, -20 * u + 8 * sway * u, 34 * beat
    elif action == "jump":
        lift = (0.45, 1, 0.85, 0.25)[index]
        p.dy, p.head, p.hair = -28 * lift * u, -8 * lift, 16 * lift
        p.left_arm, p.right_arm = 48 * lift, -48 * lift
        p.left_leg, p.right_leg = 34 * lift, -34 * lift
        p.leaf_x, p.leaf_y, p.leaf_angle = 18 * sway * u, -34 * lift * u, 38 * beat
    elif action == "spin":
        frac = index / ANIMATIONS["spin"][0]
        arc = math.sin(frac * math.pi)
        p.dy, p.body, p.head = -32 * arc * u, frac * 360, 10 * beat
        p.left_arm, p.right_arm = 44, -44
        p.left_leg, p.right_leg = 28, -28
        p.leaf_x, p.leaf_y, p.leaf_angle = 26 * sway * u, -18 * arc * u, frac * 360
    elif action == "eat":
        p.dy, p.body, p.head, p.nod = -5 * abs(beat) * u, 4 * sway, 8 * sway, 5 * beat * u
        p.left_arm, p.right_arm = -18 + 16 * beat, 18 - 16 * beat
        p.left_leg, p.right_leg = 12 * sway, -12 * sway
        p.leaf_x, p.leaf_y = 14 * sway * u, -10 * u + 10 * beat * u
    elif action == "cast":
        p.dy, p.body, p.head = (-18 + 8 * beat) * u, 5 * sway, -6 + 6 * beat
        p.left_arm, p.right_arm = 38 + 14 * beat, -38 - 14 * beat
        p.left_leg, p.right_leg = 14 + 14 * beat, -14 - 14 * beat
        p.hair, p.leaf_x, p.leaf_y, p.leaf_angle = 14 + 10 * beat, 36 * sway * u, (-14 + 20 * beat) * u, math.degrees(phase)
    elif action == "happy":
        p.dy, p.body, p.head = -12 * abs(beat) * u, 6 * beat, 11 * beat
        p.left_arm, p.right_arm = 24 + 32 * beat, -24 - 32 * beat
        p.left_leg, p.right_leg = 22 * beat, -22 * beat
        p.hair = 14 * lag
        p.leaf_x, p.leaf_y, p.leaf_angle = 22 * sway * u, -14 * u + 16 * beat * u, math.degrees(phase)
    elif action == "poke":
        p.dy, p.body, p.head = -10 * abs(beat) * u, 11 * beat, -14 * beat
        p.left_arm, p.right_arm = 28 + 34 * beat, -24 - 34 * beat
        p.left_leg, p.right_leg = 26 * beat, -26 * beat
        p.hair, p.leaf_y, p.leaf_angle = 16 * lag, -14 * u + 6 * sway * u, 36 * beat
    elif action == "dance":
        p.dy, p.body, p.head = -16 * abs(sway) * u, 10 * beat, -12 * beat
        p.left_arm, p.right_arm = 22 + 42 * beat, -22 + 42 * beat
        p.left_leg, p.right_leg = 34 * beat, -34 * beat
        p.left_lift, p.right_lift = 14 * u * max(0, beat), 14 * u * max(0, -beat)
        p.hair, p.leaf_x, p.leaf_angle = 16 * lag, 24 * sway * u, 38 * beat
    elif action == "study":
        p.body, p.head, p.nod = -3, -6 + 6 * beat, 4 * u + 3 * beat * u
        p.left_arm, p.right_arm = 14 + 12 * sway, -8 + 10 * beat
    elif action == "sleep":
        p.body, p.head, p.nod = -6, -14 + 5 * beat, 9 * u + 3 * beat * u
        p.left_arm, p.right_arm = -20 + 6 * beat, 20 - 6 * beat
        p.hair, p.leaf_y = -8 + 3 * lag, 16 * u + 6 * beat * u
    return p


def expressive_head(head: Image.Image, rig: dict, expression: str) -> Image.Image:
    # Paint in the unrotated head crop so every mark follows the neck joint.
    result = head.copy()
    draw = ImageDraw.Draw(result)
    origin = rig["parts"]["head"]
    skin = ImageColor.getrgb(rig["skinColor"])

    def ellipse(feature, fill):
        x, y = feature["cx"] - origin["x"], feature["cy"] - origin["y"]
        rx, ry = feature["rx"], feature["ry"]
        draw.ellipse((x - rx, y - ry, x + rx, y + ry), fill=fill)
        return x, y

    if expression in ("idle_blink", "happy", "sleep", "eat", "dance"):
        for eye in rig["eyes"].values():
            x, y = ellipse(eye, skin)
            rx = eye["rx"] * 0.7
            bend = {"idle_blink": 0.16, "happy": -0.52, "eat": -0.52, "dance": -0.52, "sleep": 0.4}[expression] * eye["ry"]
            points = [(x + rx * i / 10, y + 2 + bend * (1 - (i / 10) ** 2)) for i in range(-10, 11)]
            draw.line(points, fill="#4A2622", width=4, joint="curve")

    if expression in ("drag", "poke", "sleep", "wave", "eat"):
        mouth = rig["mouth"]
        x, y = ellipse(mouth, skin)
        if expression == "wave":
            draw.arc((x - mouth["rx"], y - 6, x + mouth["rx"], y + 5), 10, 170, fill="#70352C", width=3)
        else:
            r = mouth["ry"] * (0.55 if expression == "sleep" else 0.78)
            draw.ellipse((x - r, y - r, x + r, y + r), fill="#EF8893", outline="#5F302C", width=2)
    if expression in ("happy", "poke", "eat", "dance"):
        for cheek in rig["cheeks"].values():
            ellipse(cheek, "#FFABB2")
    return result


class PetRig:
    def __init__(self, directory: Path) -> None:
        self.data = json.loads((directory / "rig.json").read_text(encoding="utf-8"))
        self.images = {}
        for name in PARTS:
            with Image.open(directory / f"{name}.webp") as part:
                self.images[name] = part.convert("RGBA")
        self.heads = {expr: expressive_head(self.images["head"], self.data, expr)
                      for expr in ("idle_blink", "happy", "sleep", "drag", "poke", "wave", "eat", "dance")}

    def render(self, action: str, pose: Pose, height: int) -> Image.Image:
        # Compose at source resolution, leaving room beyond the original cutouts.
        scale = height / self.data["height"]
        width, depth = (round(n / scale) for n in CANVAS_SIZE)
        canvas = Image.new("RGBA", (width, depth))
        parts = self.data["parts"]
        root = parts["torso"]
        ox = width / 2 - root["pivotX"]
        oy = depth - self.data["height"] - round(12 / scale)
        angle = math.radians(pose.body)
        cos, sin = math.cos(angle), math.sin(angle)

        def draw(name, rotation=0, dx=0, dy=0):
            part = parts[name]
            img = self.images[name]
            if name == "head":
                img = self.heads.get(action, img)
            px, py = part["pivotX"], part["pivotY"]
            # Rotate the joint about the waist, then the crop about its own joint.
            if name == "ginkgo":
                x, y = px + dx, py + dy
            else:
                u, v = px + dx - root["pivotX"], py + dy - root["pivotY"]
                x = root["pivotX"] + cos * u - sin * v
                y = root["pivotY"] + sin * u + cos * v + pose.dy
                rotation += pose.body
            u, v = part["x"] + part["w"] / 2 - px, part["y"] + part["h"] / 2 - py
            theta = math.radians(rotation)
            x += math.cos(theta) * u - math.sin(theta) * v
            y += math.sin(theta) * u + math.cos(theta) * v
            if rotation:
                img = img.rotate(-rotation, resample=Image.Resampling.BICUBIC, expand=True)
            canvas.alpha_composite(img, (round(ox + x - img.width / 2), round(oy + y - img.height / 2)))

        draw("back_hair", pose.hair + pose.head * 0.3, dy=pose.nod * 0.35)
        draw("left_leg", pose.left_leg, dy=-pose.left_lift)
        draw("right_leg", pose.right_leg, dy=-pose.right_lift)
        draw("torso")
        draw("left_arm", pose.left_arm)
        draw("right_arm", pose.right_arm)
        draw("head", pose.head, dy=pose.nod)
        draw("ginkgo", pose.leaf_angle, pose.leaf_x, pose.leaf_y)
        return canvas.resize(CANVAS_SIZE, Image.Resampling.LANCZOS)


def load_rig(form: str) -> PetRig | None:
    here = Path(__file__).resolve().parent
    for base in (here, here.parent / "frontend" / "public" / "mascot"):
        try:
            return PetRig(base / "rig" / form)
        except FileNotFoundError:
            continue
    return None


def chroma_frame(frame: Image.Image) -> Image.Image:
    canvas = Image.new("RGB", CANVAS_SIZE, CHROMA_RGB)
    mask = frame.getchannel("A").point(lambda a: 255 if a >= 140 else 0)
    canvas.paste(frame.convert("RGB"), mask=mask)
    return canvas


def build_raw_frames(form: str, height: int) -> dict[str, list[Image.Image]]:
    rig = load_rig(form)
    if rig is None:
        with Image.open(find_sprite_path(form)) as sprite:
            size = (round(sprite.width * height / sprite.height), height)
            single = sprite.convert("RGBA").resize(size, Image.Resampling.LANCZOS)
    raw_frames: dict[str, list[Image.Image]] = {}
    for action, (count, _) in ANIMATIONS.items():
        frames = []
        for index in range(count):
            pose = make_pose(action, index, form == "full")
            if rig is not None:
                frame = rig.render(action, pose, height)
            else:
                frame = Image.new("RGBA", CANVAS_SIZE)
                tile = single.rotate(-pose.body - pose.head / 3, Image.Resampling.BICUBIC, expand=True)
                x = (frame.width - tile.width) // 2
                y = frame.height - tile.height - 12 + round(pose.dy * height / 360)
                frame.alpha_composite(tile, (x, y))
            frames.append(chroma_frame(frame))
        raw_frames[action] = frames
        if action in MIRRORED:
            raw_frames[MIRRORED[action]] = [frame.transpose(Image.Transpose.FLIP_LEFT_RIGHT) for frame in frames]
    return raw_frames


def build_sprites(form: str, height: int) -> dict[str, list[ImageTk.PhotoImage]]:
    return {
        action: [ImageTk.PhotoImage(frame) for frame in frames]
        for action, frames in build_raw_frames(form, height).items()
    }


class SuXiaowuDesktopPet:
    def __init__(self) -> None:
        self.root = tk.Tk()
        self.root.title("苏小吴 · 东吴桌面守护灵")
        self.root.overrideredirect(True)
        self.root.attributes("-topmost", True)
        self.root.configure(bg=CHROMA_HEX)
        self.root.attributes("-transparentcolor", CHROMA_HEX)

        self.win_w, self.win_h = CANVAS_SIZE
        self.screen_w = self.root.winfo_screenwidth()
        self.screen_h = self.root.winfo_screenheight()
        self.floor_y = max(0, self.screen_h - self.win_h - 46)

        self.x = float(max(0, self.screen_w - self.win_w - 42))
        self.y = float(self.floor_y)
        self.vx = -2.2
        self.vy = 0.0

        self.action = "wave"
        self.topmost = True
        self.gravity_enabled = True
        self.facing_left = False
        self.dragging = False
        self.drag_moved = False
        self.drag_start_x = 0
        self.drag_start_y = 0
        self.win_start_x = 0.0
        self.win_start_y = 0.0
        self.frame_tick = 0
        self.transient_ticks = 54
        self.next_blink = random.randint(106, 151)
        self.blink_ticks = 0
        self.pomodoro_sec = 0
        self.pomodoro_end_at = 0.0
        self.last_pomodoro_min = -1
        self.popup_menu: tk.Menu | None = None
        self.click_after: str | None = None
        self.sprite_form = "full"
        self.sprite_scale_h = 158
        self._sprite_cache: OrderedDict[tuple[str, int], dict[str, list[ImageTk.PhotoImage]]] = OrderedDict()
        self._reload_gen = 0

        self.reload_sprites(sync=True)

        self.current_image = self.sprites["wave"][0]
        self.label = tk.Label(self.root, image=self.current_image, bg=CHROMA_HEX, bd=0, highlightthickness=0, cursor="hand2")
        self.label.pack(fill="both", expand=True)

        # Floating Xuan-paper speech bubble window
        self.bubble = tk.Toplevel(self.root)
        self.bubble.overrideredirect(True)
        self.bubble.attributes("-topmost", True)
        self.bubble.configure(bg="#A67626")
        self.bubble_text = tk.Label(
            self.bubble,
            text="",
            bg="#FFFEFA",
            fg="#192432",
            font=("Microsoft YaHei UI", 9),
            wraplength=210,
            justify="left",
            padx=10,
            pady=6,
        )
        self.bubble_text.pack(padx=1, pady=1)
        self.bubble.withdraw()
        self.bubble_hide_after: str | None = None

        # Bind drag, deferred click menu, right-click menu, double-click pat
        self.label.bind("<ButtonPress-1>", self.on_press)
        self.label.bind("<B1-Motion>", self.on_drag)
        self.label.bind("<ButtonRelease-1>", self.on_release)
        self.label.bind("<Button-3>", self.show_menu)
        self.label.bind("<Double-Button-1>", self.on_double_click)

        self.apply_geometry()
        self.say("苏小吴已在你的 Windows 桌面安家啦！点击我可打开互动菜单～", 6500)
        self.root.after(33, self.loop)
        self.root.after(1000, self.tick_pomodoro)

    def reload_sprites(self, sync: bool = False) -> None:
        key = (self.sprite_form, self.sprite_scale_h)
        if key in self._sprite_cache:
            self._sprite_cache.move_to_end(key)
            self.sprites = self._sprite_cache[key]
            if hasattr(self, "label"):
                self.show_frame()
            return
        self._reload_gen += 1
        gen = self._reload_gen
        if sync or not hasattr(self, "label"):
            built = build_sprites(*key)
            self._store_sprite_cache(key, built)
            self.sprites = built
            if hasattr(self, "label"):
                self.show_frame()
            return

        def worker() -> None:
            raw = build_raw_frames(*key)
            try:
                self.root.after(0, lambda: self._apply_raw_sprites(gen, key, raw))
            except tk.TclError:
                pass

        threading.Thread(target=worker, daemon=True).start()

    def _store_sprite_cache(self, key: tuple[str, int], built: dict[str, list[ImageTk.PhotoImage]]) -> None:
        self._sprite_cache[key] = built
        self._sprite_cache.move_to_end(key)
        while len(self._sprite_cache) > 4:
            self._sprite_cache.popitem(last=False)

    def _apply_raw_sprites(self, gen: int, key: tuple[str, int], raw: dict[str, list[Image.Image]]) -> None:
        if gen != self._reload_gen:
            return
        built = {
            action: [ImageTk.PhotoImage(frame) for frame in frames]
            for action, frames in raw.items()
        }
        self._store_sprite_cache(key, built)
        self.sprites = built
        self.show_frame()

    def show_frame(self) -> None:
        action = self.action
        if self.dragging and self.drag_moved:
            action = "drag"
        elif action == "walk":
            action = "walk_r"
        elif action == "idle" and self.blink_ticks:
            action = "idle_blink"

        cadence = ANIMATIONS[action][1]
        if self.facing_left:
            action = MIRRORED.get(action, action)
        frames = self.sprites[action]
        image = frames[(self.frame_tick // cadence) % len(frames)]
        if image is not self.current_image:
            self.label.config(image=image)
            self.current_image = image

    def apply_geometry(self) -> None:
        cx = max(0, min(self.screen_w - self.win_w, int(self.x)))
        cy = max(0, min(self.screen_h - self.win_h, int(self.y)))
        self.root.geometry(f"{self.win_w}x{self.win_h}+{cx}+{cy}")
        if self.bubble.state() != "withdrawn":
            bx = max(12, min(self.screen_w - 245, cx - 35))
            by = max(12, cy - 52)
            self.bubble.geometry(f"+{bx}+{by}")

    def say(self, text: str, duration_ms: int = 4800) -> None:
        self.bubble_text.config(text=text)
        self.bubble.deiconify()
        self.apply_geometry()
        if self.bubble_hide_after:
            self.root.after_cancel(self.bubble_hide_after)
        self.bubble_hide_after = self.root.after(duration_ms, self.bubble.withdraw)

    def on_press(self, event: tk.Event) -> None:
        self.cancel_click()
        self.dragging = True
        self.drag_moved = False
        self.drag_start_x = event.x_root
        self.drag_start_y = event.y_root
        self.win_start_x = self.x
        self.win_start_y = self.y
        self.vy = 0.0

    def on_drag(self, event: tk.Event) -> None:
        if not self.dragging:
            return
        dx = event.x_root - self.drag_start_x
        dy = event.y_root - self.drag_start_y
        if abs(dx) > 5 or abs(dy) > 5:
            if not self.drag_moved:
                self.frame_tick = 0
                self.drag_moved = True
                self.show_frame()
        if self.drag_moved:
            self.x = max(0.0, min(self.screen_w - self.win_w, self.win_start_x + dx))
            self.y = max(0.0, min(self.screen_h - self.win_h, self.win_start_y + dy))
            self.apply_geometry()

    def on_release(self, event: tk.Event) -> None:
        # A double-click consumes its second press and release as one gesture.
        if not self.dragging:
            return
        self.dragging = False
        if self.drag_moved:
            self.show_frame()
        else:
            rx, ry = event.x_root, event.y_root
            self.click_after = self.root.after(210, lambda: self._open_deferred_menu(rx, ry))

    def _open_deferred_menu(self, rx: int, ry: int) -> None:
        self.click_after = None
        evt = tk.Event()
        evt.x_root = rx
        evt.y_root = ry
        self.show_menu(evt)

    def cancel_click(self) -> None:
        if self.click_after:
            self.root.after_cancel(self.click_after)
            self.click_after = None

    def on_double_click(self, event: tk.Event) -> None:
        self.cancel_click()
        self.dragging = False
        if event.y < self.win_h / 2:
            self.do_happy()
        else:
            self.play("poke", 24)
            self.say("呀！有点痒呀～")

    def show_menu(self, event: tk.Event) -> None:
        self.cancel_click()
        if self.popup_menu is not None:
            try:
                self.popup_menu.destroy()
            except tk.TclError:
                pass
        menu = tk.Menu(self.root, tearoff=0, bg="#FFFEFA", fg="#192432", activebackground="#FAF0F1", activeforeground="#8E1F32", font=("Microsoft YaHei UI", 9))
        self.popup_menu = menu
        menu.add_command(label="🔥 打开「希望角」东吴燃志殿", command=lambda: webbrowser.open(HOPE_URL))
        menu.add_command(label="🏛️ 打开东吴学途参谋主页", command=lambda: webbrowser.open(APP_URL))
        menu.add_command(label="📜 抽一支东吴今日运势签", command=self.draw_fortune)
        menu.add_separator()
        menu.add_command(label="🍡 投喂姑苏桂花糕", command=lambda: (self.play("eat", 60), self.say("嚼嚼嚼～姑苏桂花糕好香！元气满格啦！")))
        menu.add_command(label="✨ 释放东吴星穹守护法阵", command=lambda: (self.play("cast", 72), self.say("以百年东吴之名——展开星穹守护法阵！")))
        menu.add_command(label="🤸 360° 轻功旋转空翻", command=lambda: (self.play("spin", 36), self.say("看我的 360° 星穹旋转空翻！")))
        menu.add_command(label="⏸️ 暂停桌面漫步" if self.action == "walk" else "🚶 开启桌面漫步巡游", command=self.toggle_walk)
        menu.add_command(label="👋 挥舞广袖打招呼", command=lambda: self.play("wave", 54))
        menu.add_command(label="💃 东吴星穹应援舞", command=lambda: self.play("dance", 96))
        menu.add_command(label="✨ 轻功跳跃 · 撒银杏叶", command=self.do_jump)
        menu.add_command(label="💖 摸摸头 · 元气互动", command=self.do_happy)
        menu.add_command(label="⏹️ 结束 25 分钟自习" if self.pomodoro_sec else "🍅 开启 25 分钟东吴专注自习", command=self.toggle_study)
        menu.add_command(label="☀️ 叫醒苏小吴" if self.action == "sleep" else "😴 打个小盹（Zzz）", command=self.toggle_sleep)
        menu.add_separator()
        menu.add_command(label=f"🪄 切换形态（当前：{'星穹Q版' if self.sprite_form == 'chibi' else '星穹立绘'}）", command=self.toggle_form)
        menu.add_command(label="🔍 切换桌宠大小（小 / 中 / 大）", command=self.cycle_size)
        menu.add_command(label=f"🧲 重力落回任务栏：{'已开启' if self.gravity_enabled else '已关闭'}", command=self.toggle_gravity)
        menu.add_command(label=f"📌 窗口始终置顶：{'已开启' if self.topmost else '已关闭'}", command=self.toggle_topmost)
        menu.add_command(label=f"🚀 {'取消' if is_autostart_enabled() else '设为'} Windows 开机永久常驻", command=self.on_toggle_autostart)
        menu.add_separator()
        menu.add_command(label="❌ 退出苏小吴桌宠", command=self.root.destroy)
        try:
            menu.tk_popup(max(0, event.x_root), max(0, event.y_root))
        finally:
            menu.grab_release()

    def play(self, action: str, ticks: int = 0) -> None:
        self.action = action
        self.frame_tick = 0
        self.transient_ticks = ticks
        self.blink_ticks = 0
        self.show_frame()

    def draw_fortune(self) -> None:
        self.play("happy", 36)
        self.say(random.choice(FORTUNE_SLIPS), 7200)

    def toggle_form(self) -> None:
        self.sprite_form = "full" if self.sprite_form == "chibi" else "chibi"
        self.reload_sprites()
        self.say("切换为「东吴守护灵 · 全立绘」啦！" if self.sprite_form == "full" else "变回软萌「Q 版小桌宠」～")

    def cycle_size(self) -> None:
        sizes = [108, 136, 158]
        idx = (sizes.index(self.sprite_scale_h) + 1) % len(sizes) if self.sprite_scale_h in sizes else 1
        self.sprite_scale_h = sizes[idx]
        self.reload_sprites()
        labels = {108: "小号", 136: "中号", 158: "大号"}
        self.say(f"已切换为 {labels[self.sprite_scale_h]} 尺寸！")

    def toggle_walk(self) -> None:
        if self.action == "walk":
            self.play("idle")
            self.say("好哒，安静停在这里陪你学习～")
        else:
            self.pomodoro_sec = 0
            self.pomodoro_end_at = 0.0
            self.last_pomodoro_min = -1
            self.facing_left = self.vx < 0
            self.play("walk")
            self.say(random.choice(QUOTES["walk"]))

    def do_jump(self) -> None:
        self.play("jump", 36)
        self.vy = -13.5
        self.say(random.choice(QUOTES["jump"]))

    def do_happy(self) -> None:
        self.play("happy", 36)
        self.say(random.choice(QUOTES["happy"]))

    def toggle_study(self) -> None:
        if self.pomodoro_sec:
            self.play("idle")
            self.pomodoro_sec = 0
            self.pomodoro_end_at = 0.0
            self.last_pomodoro_min = -1
            self.say("已结束本次专注时钟，随时再叫我陪你冲刺！")
        else:
            self.play("study")
            self.pomodoro_sec = 25 * 60
            self.pomodoro_end_at = time.monotonic() + self.pomodoro_sec
            self.last_pomodoro_min = 25
            self.say(QUOTES["study"][0], 6000)

    def toggle_sleep(self) -> None:
        if self.action == "sleep":
            self.do_happy()
        else:
            self.pomodoro_sec = 0
            self.pomodoro_end_at = 0.0
            self.last_pomodoro_min = -1
            self.play("sleep")
            self.say(QUOTES["sleep"][0])

    def toggle_gravity(self) -> None:
        self.gravity_enabled = not self.gravity_enabled
        self.say("已开启重力，松手会落回任务栏～" if self.gravity_enabled else "已关闭重力，可以悬浮停在桌面任何高度！")

    def toggle_topmost(self) -> None:
        self.topmost = not self.topmost
        self.root.attributes("-topmost", self.topmost)
        self.bubble.attributes("-topmost", self.topmost)
        self.say("已始终置顶显示在所有窗口上方！" if self.topmost else "已取消置顶，可被其他窗口覆盖。")

    def on_toggle_autostart(self) -> None:
        _, msg = toggle_autostart()
        self.say(msg, 6500)

    def tick_pomodoro(self) -> None:
        if self.pomodoro_end_at > 0.0:
            rem = max(0, int(math.ceil(self.pomodoro_end_at - time.monotonic())))
            self.pomodoro_sec = rem
            mins = rem // 60
            if rem > 0 and rem % 60 == 0 and mins != self.last_pomodoro_min:
                self.last_pomodoro_min = mins
                self.say(f"🍅 东吴专注倒计时：还剩 {mins} 分钟，稳住节奏！", 3500)
            elif rem == 0:
                self.pomodoro_end_at = 0.0
                self.last_pomodoro_min = -1
                self.do_happy()
                self.say("🎉 25 分钟专注打卡完成！休息 5 分钟再继续加油吧！", 8000)
        self.root.after(1000, self.tick_pomodoro)

    def loop(self) -> None:
        self.frame_tick += 1
        if not self.dragging:
            if self.gravity_enabled and (self.y != self.floor_y or self.vy < 0):
                self.vy += 0.95
                self.y = max(0.0, self.y + self.vy)
                if self.y >= self.floor_y:
                    self.y = float(self.floor_y)
                    self.vy = 0.0

            if self.action == "walk":
                self.x += self.vx
                edge = max(12, self.screen_w - self.win_w - 12)
                if self.x <= 12:
                    self.x = 12.0
                    self.vx = abs(self.vx)
                elif self.x >= edge:
                    self.x = float(edge)
                    self.vx = -abs(self.vx)
                self.facing_left = self.vx < 0
            elif self.action == "idle":
                self.next_blink -= 1
                if self.next_blink <= 0:
                    self.blink_ticks = 4
                    self.next_blink = random.randint(106, 151)
                elif self.blink_ticks:
                    self.blink_ticks -= 1
            elif self.action == "sleep" and self.frame_tick % 160 == 0:
                self.say("Zzz… 东吴银杏落满肩…", 3000)

            if self.transient_ticks:
                self.transient_ticks -= 1
                if not self.transient_ticks:
                    self.play("study" if self.pomodoro_sec else "idle")
            self.apply_geometry()
        self.show_frame()
        self.root.after(33, self.loop)

    def run(self) -> None:
        self.root.mainloop()


if __name__ == "__main__":
    if "--enable-autostart" in sys.argv:
        _, msg = toggle_autostart(enable_only=True)
        print(msg)
        sys.exit(0)
    SuXiaowuDesktopPet().run()
