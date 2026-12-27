export function playBellStrike(kind: "ignite" | "seal" | "burn") {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs = kind === "ignite" ? [146.83, 293.66, 440, 587.33] : kind === "seal" ? [220, 330, 659.25] : [196, 392];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? "sine" : "triangle";
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * (kind === "burn" ? 1.18 : 0.996), now + (kind === "ignite" ? 1.4 : 0.55));
      const peak = (kind === "ignite" ? 0.08 : 0.055) / (idx + 1);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0006, now + (kind === "ignite" ? 1.45 : 0.58));
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + (kind === "ignite" ? 1.5 : 0.6));
    });
    window.setTimeout(() => void ctx.close().catch(() => {}), 1800);
  } catch {
    // Ignore blocked audio context.
  }
}
