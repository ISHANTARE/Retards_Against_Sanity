'use client';

// =============================================================================
// fx.ts — Visual effects (M6): a tiny event bus plus this device's motion
// preferences. Anything can call `emitFx('NUCLEAR_MELTDOWN')`; the <FxLayer>
// on screen decides how (and whether) to show it.
// =============================================================================

import { create } from 'zustand';
import type { AnimationCue } from '@ras/shared';

/** The server's animation cues, plus a few the client adds for its own moments. */
export type FxCue = AnimationCue | 'NOPE_SLAM' | 'TRAITOR_REVEAL';

export interface FxEvent {
  cue: FxCue;
  /** The effect is aimed at this device's player (a Steal on your answer, the Cone on you). */
  atYou?: boolean;
}

interface MotionPrefs {
  /** Screen shake on big moments. Off by default for people who ask for reduced motion. */
  shake: boolean;
}

const PREFS_KEY = 'ras:motion';

export const useMotionPrefs = create<MotionPrefs>(() => ({ shake: true }));

let loaded = false;
/** Loads saved motion preferences. Safe to call more than once. */
export function initMotionPrefs() {
  if (loaded || typeof window === 'undefined') return;
  loaded = true;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  let shake = !reduced;
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null');
    if (saved && typeof saved.shake === 'boolean') shake = saved.shake;
  } catch {
    // Storage blocked: use the default.
  }
  useMotionPrefs.setState({ shake });
  useMotionPrefs.subscribe((s) => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ shake: s.shake }));
    } catch {
      // Not remembered this time.
    }
  });
}

export const setShake = (shake: boolean) => useMotionPrefs.setState({ shake });

type Listener = (e: FxEvent) => void;
const listeners = new Set<Listener>();

export function onFx(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emitFx(cue: FxCue, opts: Omit<FxEvent, 'cue'> = {}) {
  for (const l of listeners) l({ cue, ...opts });
}

// Development only: lets a test or the console fire an effect by name.
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  (window as unknown as { __rasFx?: typeof emitFx }).__rasFx = emitFx;
}
