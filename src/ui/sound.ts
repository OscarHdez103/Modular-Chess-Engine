/**
 * Synthesised sound effects (WebAudio): no third-party audio files, so every sound is legally
 * reusable (spec §9). Sound sets change timbre; volume 0 or muted silences everything. Content
 * may supply sound assets (asset kind "sound", data URL) which take precedence per cue.
 */
import type { SoundCue } from "./controller.js";

export type SoundSet = "classic" | "soft" | "wood";
export const SOUND_SETS: { id: SoundSet; label: string }[] = [
  { id: "classic", label: "Classic" },
  { id: "soft", label: "Soft" },
  { id: "wood", label: "Wood" },
];

interface Tone {
  f: number; // frequency Hz
  d: number; // duration s
  t?: number; // start offset s
  type?: OscillatorType;
  g?: number; // gain multiplier
  noise?: boolean;
}

const CUES: Record<SoundCue, Tone[]> = {
  move: [{ f: 220, d: 0.06, noise: true, g: 0.9 }],
  capture: [{ f: 180, d: 0.05, noise: true }, { f: 120, d: 0.08, t: 0.04, noise: true, g: 1.2 }],
  check: [{ f: 660, d: 0.09, type: "triangle" }, { f: 880, d: 0.12, t: 0.09, type: "triangle" }],
  castle: [{ f: 220, d: 0.05, noise: true }, { f: 260, d: 0.05, t: 0.09, noise: true }],
  promote: [{ f: 523, d: 0.08, type: "sine" }, { f: 659, d: 0.08, t: 0.08, type: "sine" }, { f: 784, d: 0.14, t: 0.16, type: "sine" }],
  start: [{ f: 392, d: 0.1, type: "sine" }, { f: 523, d: 0.16, t: 0.1, type: "sine" }],
  end: [{ f: 523, d: 0.12, type: "sine" }, { f: 392, d: 0.12, t: 0.12, type: "sine" }, { f: 262, d: 0.25, t: 0.24, type: "sine" }],
  lowTime: [{ f: 988, d: 0.07, type: "square", g: 0.4 }, { f: 988, d: 0.07, t: 0.14, type: "square", g: 0.4 }],
  illegal: [{ f: 140, d: 0.12, type: "sawtooth", g: 0.35 }],
  ability: [{ f: 440, d: 0.06, type: "triangle" }, { f: 660, d: 0.06, t: 0.05, type: "triangle" }, { f: 990, d: 0.1, t: 0.1, type: "triangle" }],
  notify: [{ f: 740, d: 0.1, type: "sine", g: 0.6 }],
  premove: [{ f: 300, d: 0.04, noise: true, g: 0.5 }],
};

export class SoundPlayer {
  private ctx: AudioContext | null = null;
  volume = 0.6;
  muted = false;
  set: SoundSet = "classic";
  /** Content-supplied overrides: cue → data URL. */
  overrides: Partial<Record<SoundCue, string>> = {};

  private audio(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AC) return null;
    try {
      this.ctx = new AC();
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }

  play(cue: SoundCue): void {
    if (this.muted || this.volume <= 0) return;
    const url = this.overrides[cue];
    if (url) {
      try {
        const a = new Audio(url);
        a.volume = this.volume;
        void a.play().catch(() => undefined);
        return;
      } catch {
        /* fall back to synthesis */
      }
    }
    const ctx = this.audio();
    if (!ctx) return;
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    const now = ctx.currentTime;
    for (const tone of CUES[cue]) this.tone(ctx, now, tone);
  }

  private tone(ctx: AudioContext, now: number, t: Tone): void {
    const start = now + (t.t ?? 0);
    const gain = ctx.createGain();
    const peak = this.volume * 0.25 * (t.g ?? 1) * (this.set === "soft" ? 0.6 : 1);
    const dur = t.d * (this.set === "soft" ? 1.4 : 1);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    gain.connect(ctx.destination);
    if (t.noise) {
      // Short filtered noise burst: a "piece on board" knock. The wood set uses a lower band.
      const len = Math.ceil(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      let seed = 12345;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff; // deterministic noise (no Math.random)
        ch[i] = (seed / 0x7fffffff) * 2 - 1;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = t.f * (this.set === "wood" ? 3 : this.set === "soft" ? 4 : 6);
      filter.Q.value = this.set === "wood" ? 4 : 1.5;
      src.connect(filter);
      filter.connect(gain);
      src.start(start);
      src.stop(start + dur);
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = this.set === "soft" ? "sine" : (t.type ?? "sine");
    osc.frequency.value = t.f * (this.set === "wood" ? 0.75 : 1);
    osc.connect(gain);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }
}
