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

import math
import os
import random
import sys
import webbrowser
import tkinter as tk
from pathlib import Path
from PIL import Image, ImageTk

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


def prepare_chroma_photo(img_rgba: Image.Image, target_h: int = 136, flip: bool = False, squash: tuple[float, float] = (1.0, 1.0), rotate: float = 0.0) -> ImageTk.PhotoImage:
    im = img_rgba.copy()
    if flip:
        im = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    w = max(24, int(im.width * (target_h / im.height) * squash[0]))
    h = max(24, int(target_h * squash[1]))
    im = im.resize((w, h), Image.Resampling.LANCZOS)
    if abs(rotate) > 0.1:
        im = im.rotate(rotate, resample=Image.Resampling.BICUBIC, expand=True)
    # Composite cleanly onto exact chroma key with crisp alpha threshold (no green fringe)
    canvas = Image.new("RGB", (170, 170), CHROMA_RGB)
    px = (170 - im.width) // 2
    py = 170 - im.height - 6
    alpha = im.split()[3]
    mask = alpha.point(lambda a: 255 if a >= 135 else 0)
    canvas.paste(im.convert("RGB"), (px, max(0, py)), mask)
    return ImageTk.PhotoImage(canvas)


class SuXiaowuDesktopPet:
    def __init__(self) -> None:
        self.root = tk.Tk()
        self.root.title("苏小吴 · 东吴桌面守护灵")
        self.root.overrideredirect(True)
        self.root.attributes("-topmost", True)
        self.root.configure(bg=CHROMA_HEX)
        self.root.attributes("-transparentcolor", CHROMA_HEX)

        self.win_w = 170
        self.win_h = 170
        self.screen_w = self.root.winfo_screenwidth()
        self.screen_h = self.root.winfo_screenheight()
        self.floor_y = self.screen_h - self.win_h - 46

        self.x = float(self.screen_w - self.win_w - 42)
        self.y = float(self.floor_y)
        self.vx = -2.2
        self.vy = 0.0

        self.action = "idle"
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
        self.transient_ticks = 0
        self.pomodoro_sec = 0
        self.popup_menu: tk.Menu | None = None
        self.click_after: str | None = None
        self.sprite_form = "chibi"
        self.sprite_scale_h = 136

        self.sprites: dict[str, ImageTk.PhotoImage] = {}
        self.reload_sprites()

        self.label = tk.Label(self.root, image=self.sprites["idle_r"], bg=CHROMA_HEX, bd=0, highlightthickness=0, cursor="hand2")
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

    def reload_sprites(self) -> None:
        raw = Image.open(find_sprite_path(self.sprite_form)).convert("RGBA")
        h = self.sprite_scale_h
        self.sprites = {
            "idle_r": prepare_chroma_photo(raw, h, flip=False),
            "idle_l": prepare_chroma_photo(raw, h, flip=True),
            "walk_r1": prepare_chroma_photo(raw, h, flip=False, rotate=3.0),
            "walk_r2": prepare_chroma_photo(raw, h, flip=False, rotate=-3.0),
            "walk_l1": prepare_chroma_photo(raw, h, flip=True, rotate=3.0),
            "walk_l2": prepare_chroma_photo(raw, h, flip=True, rotate=-3.0),
            "jump": prepare_chroma_photo(raw, h, flip=False, squash=(0.94, 1.07)),
            "happy1": prepare_chroma_photo(raw, h, flip=False, squash=(1.09, 0.92), rotate=-6.0),
            "happy2": prepare_chroma_photo(raw, h, flip=False, squash=(0.95, 1.06), rotate=6.0),
            "sleep": prepare_chroma_photo(raw, max(96, h - 2), flip=False, rotate=-7.0),
        }
        if hasattr(self, "label"):
            self.label.config(image=self.sprites["idle_r"])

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
        self.dragging = True
        self.drag_moved = False
        self.drag_start_x = event.x_root
        self.drag_start_y = event.y_root
        self.win_start_x = self.x
        self.win_start_y = self.y
        self.vy = 0.0

    def on_drag(self, event: tk.Event) -> None:
        dx = event.x_root - self.drag_start_x
        dy = event.y_root - self.drag_start_y
        if abs(dx) > 5 or abs(dy) > 5:
            self.drag_moved = True
        if self.drag_moved:
            self.x = max(0.0, min(self.screen_w - self.win_w, self.win_start_x + dx))
            self.y = max(0.0, min(self.screen_h - self.win_h, self.win_start_y + dy))
            self.apply_geometry()

    def on_release(self, event: tk.Event) -> None:
        self.dragging = False
        if not self.drag_moved:
            if self.click_after:
                self.root.after_cancel(self.click_after)
            rx, ry = event.x_root, event.y_root
            self.click_after = self.root.after(210, lambda: self._open_deferred_menu(rx, ry))

    def _open_deferred_menu(self, rx: int, ry: int) -> None:
        self.click_after = None
        evt = tk.Event()
        evt.x_root = rx
        evt.y_root = ry
        self.show_menu(evt)

    def on_double_click(self, _event: tk.Event) -> None:
        if self.click_after:
            self.root.after_cancel(self.click_after)
            self.click_after = None
        self.do_happy()

    def show_menu(self, event: tk.Event) -> None:
        if self.popup_menu is not None:
            try:
                self.popup_menu.destroy()
            except tk.TclError:
                pass
        menu = tk.Menu(self.root, tearoff=0, bg="#FFFEFA", fg="#192432", activebackground="#FAF0F1", activeforeground="#8E1F32", font=("Microsoft YaHei UI", 9))
        self.popup_menu = menu
        menu.add_command(label="🔥 打开「希望角」高燃影院", command=lambda: webbrowser.open(HOPE_URL))
        menu.add_command(label="🏛️ 打开东吴学途参谋主页", command=lambda: webbrowser.open(APP_URL))
        menu.add_command(label="📜 抽一支东吴今日运势签", command=self.draw_fortune)
        menu.add_separator()
        menu.add_command(label="⏸️ 暂停桌面漫步" if self.action == "walk" else "🚶 开启桌面漫步巡游", command=self.toggle_walk)
        menu.add_command(label="✨ 轻功跳跃 · 撒银杏叶", command=self.do_jump)
        menu.add_command(label="💖 摸摸头 · 元气互动", command=self.do_happy)
        menu.add_command(label="⏹️ 结束 25 分钟自习" if self.action == "study" else "🍅 开启 25 分钟东吴专注自习", command=self.toggle_study)
        menu.add_command(label="☀️ 叫醒苏小吴" if self.action == "sleep" else "😴 打个小盹（Zzz）", command=self.toggle_sleep)
        menu.add_separator()
        menu.add_command(label=f"🪄 切换形态（当前：{'Q版' if self.sprite_form == 'chibi' else '立绘'}）", command=self.toggle_form)
        menu.add_command(label="🔍 切换桌宠大小（小 / 中 / 大）", command=self.cycle_size)
        menu.add_command(label=f"🧲 重力落回任务栏：{'已开启' if self.gravity_enabled else '已关闭'}", command=self.toggle_gravity)
        menu.add_command(label=f"📌 窗口始终置顶：{'已开启' if self.topmost else '已关闭'}", command=self.toggle_topmost)
        menu.add_command(label=f"🚀 {'取消' if is_autostart_enabled() else '设为'} Windows 开机永久常驻", command=self.on_toggle_autostart)
        menu.add_separator()
        menu.add_command(label="❌ 退出苏小吴桌宠", command=self.root.destroy)
        try:
            menu.tk_popup(event.x_root, event.y_root)
        finally:
            menu.grab_release()

    def draw_fortune(self) -> None:
        self.action = "happy"
        self.transient_ticks = 36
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
            self.action = "idle"
            self.say("好哒，安静停在这里陪你学习～")
        else:
            self.pomodoro_sec = 0
            self.action = "walk"
            self.say(random.choice(QUOTES["walk"]))

    def do_jump(self) -> None:
        self.action = "jump"
        self.transient_ticks = 36
        self.vy = -13.5
        self.say(random.choice(QUOTES["jump"]))

    def do_happy(self) -> None:
        self.action = "happy"
        self.transient_ticks = 40
        self.say(random.choice(QUOTES["happy"]))

    def toggle_study(self) -> None:
        if self.action == "study":
            self.action = "idle"
            self.pomodoro_sec = 0
            self.say("已结束本次专注时钟，随时再叫我陪你冲刺！")
        else:
            self.action = "study"
            self.pomodoro_sec = 25 * 60
            self.say(QUOTES["study"][0], 6000)

    def toggle_sleep(self) -> None:
        if self.action == "sleep":
            self.do_happy()
        else:
            self.pomodoro_sec = 0
            self.action = "sleep"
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
        if self.action == "study" and self.pomodoro_sec > 0:
            self.pomodoro_sec -= 1
            if self.pomodoro_sec % 60 == 0 and self.pomodoro_sec > 0:
                mins = self.pomodoro_sec // 60
                self.say(f"🍅 东吴专注倒计时：还剩 {mins} 分钟，稳住节奏！", 3500)
            elif self.pomodoro_sec == 0:
                self.do_happy()
                self.say("🎉 25 分钟专注打卡完成！休息 5 分钟再继续加油吧！", 8000)
        self.root.after(1000, self.tick_pomodoro)

    def loop(self) -> None:
        self.frame_tick += 1
        if not self.dragging:
            # Gravity drop back to taskbar floor
            if self.gravity_enabled and (self.y < self.floor_y or self.vy < 0):
                self.vy += 0.95
                self.y = max(0.0, self.y + self.vy)
                if self.y >= self.floor_y:
                    self.y = float(self.floor_y)
                    self.vy = 0.0

            if self.action == "walk":
                self.x += self.vx
                if self.x <= 12:
                    self.x = 12.0
                    self.vx = abs(self.vx)
                    self.facing_left = False
                elif self.x >= self.screen_w - self.win_w - 12:
                    self.x = float(self.screen_w - self.win_w - 12)
                    self.vx = -abs(self.vx)
                    self.facing_left = True
                step = (self.frame_tick // 7) % 2
                key = ("walk_l1" if step == 0 else "walk_l2") if self.facing_left else ("walk_r1" if step == 0 else "walk_r2")
                self.label.config(image=self.sprites[key])
            elif self.action == "jump":
                self.label.config(image=self.sprites["jump"])
                self.transient_ticks -= 1
                if self.transient_ticks <= 0 and (not self.gravity_enabled or self.y >= self.floor_y - 1):
                    self.action = "idle"
            elif self.action == "happy":
                key = "happy1" if (self.frame_tick // 6) % 2 == 0 else "happy2"
                self.label.config(image=self.sprites[key])
                self.transient_ticks -= 1
                if self.transient_ticks <= 0:
                    self.action = "idle"
            elif self.action == "sleep":
                self.label.config(image=self.sprites["sleep"])
                if self.frame_tick % 160 == 0:
                    self.say("Zzz… 东吴银杏落满肩…", 3000)
            else:
                # Subtle idle bobbing
                bob = math.sin(self.frame_tick * 0.10) * 1.2
                self.label.config(image=self.sprites["idle_l" if self.facing_left else "idle_r"])
                if not self.gravity_enabled:
                    self.y = max(0.0, min(self.screen_h - self.win_h, self.y + bob * 0.2))

            self.apply_geometry()
        self.root.after(33, self.loop)

    def run(self) -> None:
        self.root.mainloop()


if __name__ == "__main__":
    if "--enable-autostart" in sys.argv:
        _, msg = toggle_autostart(enable_only=True)
        print(msg)
        sys.exit(0)
    SuXiaowuDesktopPet().run()
