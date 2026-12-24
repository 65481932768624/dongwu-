# v13.0 Articulated Skeletal Desktop Pet — Codex Read-Only Code Review (`gpt-6.2-sol`, `--effort high`)

- **Verdict**: **0 P0**, 2 P1, 9 P2 (all P1 and high-impact P2 findings resolved before v13.0 commit & push).

## P1 Findings (Resolved)
1. **Menu offscreen clipping on short/landscape viewports** (`DongwuMascotPet.tsx`, `globals.css`): Dynamically measure available space above vs below avatar, open on the larger side, and clamp `maxHeight` to available viewport space.
2. **Tk event-loop stall on form/size switch** (`desktop_pet/su_xiaowu_desktop_pet.pyw`): Add bounded `(form, size)` frame cache + background worker rendering of PIL images with generation-guarded `root.after` main-thread `PhotoImage` conversion.

## P2 Findings (Resolved)
- Cancel pending click timers across keyboard/context-menu/double-click paths; pause patrol immediately on pointer-down (`pointerHeld`).
- Publish rigged parts in `MascotRigCanvas.tsx` only when all 8 parts succeed (`loadedCount === PART_ORDER.length`); re-render static expression when `action` changes under `prefers-reduced-motion`; disable remaining pet CSS animations under reduced motion.
- Mirror `relX` in `handleAvatarDoubleClick` when `facingLeft` is true.
- Drive Pomodoro countdown from wall-clock deadline timestamp (`Date.now()` / `time.monotonic()`) to eliminate timer drift.
- Derive repo root from `Path(__file__).resolve().parents[1]` in `scripts/rig_mascot_parts.py` and write ZIP atomically via temp file + `os.replace()` in `scripts/build_desktop_pet_zip.py`.
