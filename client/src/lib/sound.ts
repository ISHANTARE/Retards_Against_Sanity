'use client';

// =============================================================================
// sound.ts — Every sound in the game, synthesized live with Web Audio (M7).
//
// No audio files: each cue is a few oscillators and filtered noise bursts, so
// there's nothing to download, license or cache. Browsers only allow sound
// after the person has tapped or pressed a key, so the audio context is
// created on the first gesture anywhere on the page (see initSound).
// Mute and volume are remembered on this device.
// =============================================================================

import { create } from 'zustand';
import type { AudioCue } from '@ras/shared';

/** The server's cues, plus a few the client plays for interface moments. */
export type Cue = AudioCue | 'UI_ALERT' | 'UI_NOPE' | 'UI_YOUR_TURN' | 'UI_TICK' | 'UI_TICK_LAST';

interface SoundState {
  muted: boolean;
  /** 0 … 1 (applied on a square curve, which sounds even to the ear). */
  volume: number;
  /** The browser has let us start audio (after the first tap or key press). */
  unlocked: boolean;
}

export const useSound = create<SoundState>(() => ({ muted: false, volume: 0.7, unlocked: false }));

const PREFS_KEY = 'ras:sound';
const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.7);

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let started = false;

/** Loads saved preferences and waits for the first gesture to start audio. Call once per page load. */
export function initSound() {
  if (started || typeof window === 'undefined') return;
  started = true;
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null');
    if (saved)
      useSound.setState({ muted: Boolean(saved.muted), volume: clamp01(Number(saved.volume)) });
  } catch {
    // Storage can be blocked; the defaults are fine.
  }
  const unlock = () => {
    if (!startAudio()) return;
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);

  useSound.subscribe((s, prev) => {
    if (s.muted === prev.muted && s.volume === prev.volume) return;
    applyVolume();
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ muted: s.muted, volume: s.volume }));
    } catch {
      // Not remembered this time.
    }
  });
}

/** Starts (or resumes) audio. Must run inside a tap or key press the first time. */
export function startAudio(): boolean {
  if (typeof window === 'undefined') return false;
  if (!ctx) {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    // A gentle compressor keeps stacked cues (a boom plus a cheer) from clipping.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    out = ctx.createGain();
    out.connect(comp).connect(ctx.destination);
    applyVolume();
  }
  if (ctx.state === 'suspended') void ctx.resume();
  if (!useSound.getState().unlocked) useSound.setState({ unlocked: true });
  return true;
}

function applyVolume() {
  if (!ctx || !out) return;
  const { muted, volume } = useSound.getState();
  out.gain.setTargetAtTime(muted ? 0 : volume * volume, ctx.currentTime, 0.02);
}

export const setMuted = (muted: boolean) => useSound.setState({ muted });
export const setVolume = (volume: number) =>
  useSound.setState({ volume: clamp01(volume), muted: false });

const lastPlayed = new Map<Cue, number>();

/** Plays a cue now, or after `delay` seconds. Silent until audio is unlocked, and when muted. */
export function play(cue: Cue, delay = 0) {
  if (!ctx || !out || useSound.getState().muted) return;
  if (delay > 0) {
    window.setTimeout(() => play(cue), delay * 1000);
    return;
  }
  if (ctx.state !== 'running') return;
  // The same cue twice within 60 ms (two events for one moment) plays once.
  const now = performance.now();
  if (now - (lastPlayed.get(cue) ?? -Infinity) < 60) return;
  lastPlayed.set(cue, now);
  try {
    RECIPES[cue]?.(ctx, out);
  } catch {
    // A sound failing must never break the game.
  }
}

// ─── Building blocks ─────────────────────────────────────────────────────────

type Recipe = (c: AudioContext, dest: AudioNode) => void;

/** MIDI note number → Hz. */
const hz = (note: number) => 440 * Math.pow(2, (note - 69) / 12);
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** Attack to `peak`, optionally hold for a fraction of the note, then decay. */
function envelope(p: AudioParam, t0: number, dur: number, peak: number, attack: number, hold = 0) {
  const a = Math.min(attack, dur * 0.5);
  p.setValueAtTime(0.0001, t0);
  p.exponentialRampToValueAtTime(peak, t0 + a);
  if (hold > 0) p.setValueAtTime(peak, t0 + a + (dur - a) * hold);
  p.exponentialRampToValueAtTime(0.0001, t0 + dur);
}

interface ToneOpts {
  type?: OscillatorType;
  gain?: number;
  attack?: number;
  hold?: number;
  /** Start this many seconds from now. */
  at?: number;
  /** Glide to this frequency by the end. */
  to?: number;
  /** Low-pass cutoff (Hz). */
  filter?: number;
  vibrato?: { rate: number; depth: number };
}

function tone(c: AudioContext, dest: AudioNode, freq: number, dur: number, o: ToneOpts = {}) {
  const t0 = c.currentTime + (o.at ?? 0);
  const osc = c.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + dur);
  const g = c.createGain();
  envelope(g.gain, t0, dur, o.gain ?? 0.3, o.attack ?? 0.005, o.hold);
  let node: AudioNode = osc;
  if (o.filter) {
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = o.filter;
    node.connect(f);
    node = f;
  }
  node.connect(g).connect(dest);
  if (o.vibrato) {
    const lfo = c.createOscillator();
    lfo.frequency.value = o.vibrato.rate;
    const depth = c.createGain();
    depth.gain.value = o.vibrato.depth;
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(t0);
    lfo.stop(t0 + dur + 0.05);
  }
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

interface NoiseOpts {
  type?: BiquadFilterType;
  /** Filter frequency (Hz), optionally gliding to `to`. */
  freq?: number;
  to?: number;
  q?: number;
  gain?: number;
  attack?: number;
  hold?: number;
  at?: number;
}

function noise(c: AudioContext, dest: AudioNode, dur: number, o: NoiseOpts = {}) {
  if (!noiseBuffer || noiseBuffer.sampleRate !== c.sampleRate) {
    noiseBuffer = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const t0 = c.currentTime + (o.at ?? 0);
  const src = c.createBufferSource();
  src.buffer = noiseBuffer;
  src.loop = true;
  const f = c.createBiquadFilter();
  f.type = o.type ?? 'bandpass';
  f.frequency.setValueAtTime(o.freq ?? 2000, t0);
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t0 + dur);
  f.Q.value = o.q ?? 1;
  const g = c.createGain();
  envelope(g.gain, t0, dur, o.gain ?? 0.3, o.attack ?? 0.005, o.hold);
  src.connect(f).connect(g).connect(dest);
  src.start(t0, Math.random() * 1.5);
  src.stop(t0 + dur + 0.05);
}

/** Lots of tiny clicks: fire, foil, static. */
function crackle(c: AudioContext, d: AudioNode, dur: number, count: number, at = 0, freq = 3000) {
  for (let i = 0; i < count; i++) {
    noise(c, d, rand(0.01, 0.035), {
      type: 'highpass',
      freq,
      gain: rand(0.08, 0.28),
      attack: 0.001,
      at: at + rand(0, dur),
    });
  }
}

function bell(c: AudioContext, d: AudioNode, freq: number, dur: number, gain: number, at = 0) {
  tone(c, d, freq, dur, { type: 'triangle', gain, at, attack: 0.002 });
  tone(c, d, freq * 2.76, dur * 0.5, { gain: gain * 0.35, at, attack: 0.002 });
}

function knock(c: AudioContext, d: AudioNode, at: number) {
  tone(c, d, 240, 0.13, { type: 'triangle', to: 110, gain: 0.65, at, attack: 0.001 });
  noise(c, d, 0.05, { freq: 1600, q: 2, gain: 0.35, at, attack: 0.001 });
}

function brass(c: AudioContext, d: AudioNode, freq: number, at: number, dur: number, gain = 0.16) {
  tone(c, d, freq, dur, { type: 'sawtooth', gain, filter: 2400, at, attack: 0.02, hold: 0.75 });
  tone(c, d, freq * 2, dur, {
    type: 'square',
    gain: gain * 0.2,
    filter: 3200,
    at,
    attack: 0.02,
    hold: 0.75,
  });
}

function trombone(
  c: AudioContext,
  d: AudioNode,
  freq: number,
  at: number,
  dur: number,
  wobble = false,
) {
  tone(c, d, freq, dur, {
    type: 'sawtooth',
    gain: 0.2,
    filter: 950,
    at,
    attack: 0.05,
    hold: 0.8,
    vibrato: wobble ? { rate: 6, depth: freq * 0.035 } : undefined,
  });
}

function horn(c: AudioContext, d: AudioNode, at: number, dur: number) {
  for (const f of [466, 471, 587]) {
    tone(c, d, f, dur, { type: 'sawtooth', gain: 0.1, filter: 2800, at, attack: 0.01, hold: 0.85 });
  }
}

// ─── The cues ────────────────────────────────────────────────────────────────

const RECIPES: Record<Cue, Recipe> = {
  SFX_CARD_SLIDE: (c, d) =>
    noise(c, d, 0.14, { freq: 2500, to: 5200, q: 0.8, gain: 0.32, attack: 0.02 }),
  SFX_CARD_SLAM: (c, d) => {
    tone(c, d, 150, 0.28, { to: 45, gain: 0.8 });
    noise(c, d, 0.09, { type: 'lowpass', freq: 1400, gain: 0.45 });
  },
  SFX_CARD_DRAW: (c, d) => {
    noise(c, d, 0.07, { type: 'highpass', freq: 3000, gain: 0.16, attack: 0.01 });
    tone(c, d, 1800, 0.04, { type: 'triangle', gain: 0.05, at: 0.02 });
  },
  SFX_FLAME_IGNITE: (c, d) => {
    noise(c, d, 0.75, { freq: 600, to: 2600, q: 0.6, gain: 0.35, attack: 0.15, hold: 0.4 });
    crackle(c, d, 0.7, 14);
  },
  SFX_ASH_CRUMBLE: (c, d) => {
    noise(c, d, 0.8, { type: 'lowpass', freq: 1200, to: 200, gain: 0.3, attack: 0.03 });
    crackle(c, d, 0.6, 8, 0.1, 1500);
  },
  SFX_SIREN_MELTDOWN: (c, d) => {
    for (let i = 0; i < 3; i++) {
      tone(c, d, 620, 0.36, {
        type: 'sawtooth',
        to: 940,
        gain: 0.15,
        at: i * 0.38,
        filter: 2200,
        attack: 0.03,
        hold: 0.6,
      });
    }
    tone(c, d, 90, 0.9, { to: 35, gain: 0.8, at: 1.15 });
    noise(c, d, 0.8, { type: 'lowpass', freq: 700, to: 120, gain: 0.4, at: 1.15 });
  },
  SFX_STEAL_WHOOSH: (c, d) => {
    noise(c, d, 0.25, { freq: 400, to: 4500, q: 2, gain: 0.55, attack: 0.08 });
    noise(c, d, 0.25, { freq: 4500, to: 500, q: 2, gain: 0.45, at: 0.22 });
  },
  SFX_REVERSE_TAPE: (c, d) => {
    tone(c, d, 880, 0.45, { type: 'sawtooth', to: 120, gain: 0.16, filter: 1800, hold: 0.7 });
    tone(c, d, 120, 0.3, {
      type: 'sawtooth',
      to: 880,
      gain: 0.16,
      filter: 1800,
      at: 0.45,
      hold: 0.7,
    });
  },
  SFX_KNOCKOUT_PUNCH: (c, d) => {
    tone(c, d, 130, 0.3, { to: 38, gain: 0.95 });
    noise(c, d, 0.1, { type: 'lowpass', freq: 900, gain: 0.6 });
    bell(c, d, 1250, 1.2, 0.3, 0.12);
  },
  SFX_EMP_ZAP: (c, d) => {
    tone(c, d, 1400, 0.35, { type: 'square', to: 70, gain: 0.12 });
    crackle(c, d, 0.35, 10);
  },
  SFX_XRAY_HUM: (c, d) => {
    tone(c, d, 110, 0.9, {
      type: 'sawtooth',
      gain: 0.12,
      filter: 700,
      attack: 0.1,
      hold: 0.7,
      vibrato: { rate: 6, depth: 4 },
    });
    tone(c, d, 165.5, 0.9, { type: 'sawtooth', gain: 0.08, filter: 900, attack: 0.1, hold: 0.7 });
  },
  SFX_GAVEL_SLAM: (c, d) => {
    knock(c, d, 0);
    knock(c, d, 0.16);
  },
  SFX_AIRHORN: (c, d) => {
    horn(c, d, 0, 0.16);
    horn(c, d, 0.2, 0.12);
    horn(c, d, 0.36, 0.55);
  },
  SFX_VINE_BOOM: (c, d) => {
    tone(c, d, 85, 1.1, { to: 38, gain: 1, attack: 0.004 });
    tone(c, d, 170, 0.4, { type: 'triangle', to: 70, gain: 0.25 });
    noise(c, d, 0.3, { type: 'lowpass', freq: 400, gain: 0.4 });
  },
  SFX_CASH_REGISTER: (c, d) => {
    noise(c, d, 0.08, { type: 'highpass', freq: 2500, gain: 0.25 });
    bell(c, d, 2093, 0.7, 0.16, 0.08);
    bell(c, d, 2637, 0.7, 0.12, 0.08);
  },
  SFX_COUNTDOWN_TICK: (c, d) =>
    tone(c, d, 1000, 0.05, { type: 'square', gain: 0.06, filter: 3000 }),
  SFX_VICTORY_FANFARE: (c, d) => {
    [72, 76, 79].forEach((n, i) => brass(c, d, hz(n), i * 0.13, 0.14));
    brass(c, d, hz(84), 0.39, 1.0, 0.18);
    brass(c, d, hz(76), 0.39, 1.0, 0.1);
    brass(c, d, hz(79), 0.39, 1.0, 0.1);
  },
  SFX_CROWD_CHEER: (c, d) => {
    noise(c, d, 1.5, { freq: 1100, q: 0.5, gain: 0.3, attack: 0.25, hold: 0.5 });
    noise(c, d, 1.3, { freq: 2600, q: 0.8, gain: 0.1, attack: 0.3, hold: 0.4, at: 0.05 });
    for (let i = 0; i < 5; i++) {
      const f = rand(480, 760);
      tone(c, d, f, 0.38, {
        type: 'triangle',
        to: f * 1.6,
        gain: 0.04,
        at: 0.1 + i * 0.15,
        vibrato: { rate: 9, depth: 15 },
      });
    }
    for (let i = 0; i < 16; i++) {
      noise(c, d, 0.03, {
        type: 'highpass',
        freq: 1800,
        gain: rand(0.06, 0.14),
        at: 0.05 + i * 0.075 + rand(0, 0.04),
        attack: 0.001,
      });
    }
  },
  SFX_CROWD_BOO: (c, d) => {
    const boo = {
      type: 'sawtooth' as const,
      to: 110,
      filter: 600,
      attack: 0.15,
      hold: 0.6,
      vibrato: { rate: 5, depth: 3 },
    };
    tone(c, d, 140, 1.0, { ...boo, gain: 0.1 });
    tone(c, d, 147, 1.0, { ...boo, gain: 0.08 });
    noise(c, d, 1.0, { type: 'lowpass', freq: 500, gain: 0.15, attack: 0.2, hold: 0.5 });
  },
  SFX_TINFOIL_CRINKLE: (c, d) => crackle(c, d, 0.6, 26, 0, 5000),
  SFX_MULLIGAN_SWOOSH: (c, d) =>
    noise(c, d, 0.35, { freq: 300, to: 3200, q: 1.5, gain: 0.6, attack: 0.1 }),
  SFX_COIN_FLIP: (c, d) => {
    let t = 0;
    for (let i = 0; i < 7; i++) {
      bell(c, d, i % 2 ? 3400 : 2600, 0.12, 0.07, t);
      t += 0.05 + i * 0.02;
    }
    bell(c, d, 3000, 0.5, 0.11, t + 0.05);
  },
  SFX_EVENT_FANFARE: (c, d) => {
    brass(c, d, hz(67), 0, 0.12);
    brass(c, d, hz(67), 0.14, 0.12);
    brass(c, d, hz(72), 0.28, 0.6);
  },
  // Dun, dun, DUNNN.
  SFX_CHARACTER_STING: (c, d) => {
    brass(c, d, hz(50), 0, 0.22, 0.2);
    brass(c, d, hz(49), 0.26, 0.22, 0.2);
    brass(c, d, hz(46), 0.52, 0.9, 0.24);
  },
  SFX_IMPERSONATE: (c, d) => {
    tone(c, d, 300, 0.18, { to: 620, gain: 0.25 });
    tone(c, d, 620, 0.25, { to: 280, gain: 0.25, at: 0.18, vibrato: { rate: 14, depth: 25 } });
  },
  SFX_PUNISHMENT_BUZZ: (c, d) => {
    tone(c, d, 110, 0.55, { type: 'square', gain: 0.11, filter: 1200, hold: 0.85 });
    tone(c, d, 116, 0.55, { type: 'sawtooth', gain: 0.09, filter: 1200, hold: 0.85 });
  },
  // Cone of Shame (D7), on the shamed player's device: the sad trombone.
  SFX_EMBARRASSED: (c, d) => {
    [55, 54, 53].forEach((n, i) => trombone(c, d, hz(n), i * 0.42, 0.38));
    trombone(c, d, hz(52), 1.26, 1.1, true);
  },
  UI_ALERT: (c, d) => {
    for (let i = 0; i < 3; i++)
      tone(c, d, i % 2 ? 990 : 1320, 0.1, {
        type: 'square',
        gain: 0.08,
        filter: 4000,
        at: i * 0.13,
      });
  },
  // "Nuh-uh."
  UI_NOPE: (c, d) => {
    tone(c, d, 220, 0.12, { type: 'square', gain: 0.12, filter: 1500 });
    tone(c, d, 165, 0.26, { type: 'square', gain: 0.12, filter: 1500, at: 0.13 });
  },
  UI_YOUR_TURN: (c, d) => {
    bell(c, d, 1319, 0.5, 0.1);
    bell(c, d, 1760, 0.7, 0.1, 0.12);
  },
  UI_TICK: (c, d) => tone(c, d, 1000, 0.05, { type: 'square', gain: 0.06, filter: 3000 }),
  UI_TICK_LAST: (c, d) => tone(c, d, 1500, 0.09, { type: 'square', gain: 0.08, filter: 3500 }),
};

// Development only: renders every cue offline (silently) so a check can prove
// each one runs without errors and actually makes a sound.
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  (
    window as unknown as { __rasSoundCheck?: () => Promise<Record<string, string>> }
  ).__rasSoundCheck = async () => {
    const report: Record<string, string> = {};
    for (const [cue, recipe] of Object.entries(RECIPES)) {
      const off = new OfflineAudioContext(1, 44100 * 3, 44100);
      try {
        recipe(off as unknown as AudioContext, off.destination);
        const buf = await off.startRendering();
        const data = buf.getChannelData(0);
        let peak = 0;
        for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
        report[cue] =
          peak > 0.01 ? `ok (peak ${peak.toFixed(2)})` : `SILENT (peak ${peak.toFixed(4)})`;
      } catch (err) {
        report[cue] = `ERROR ${(err as Error).message}`;
      }
    }
    return report;
  };
}
