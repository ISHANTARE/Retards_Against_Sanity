'use client';

// =============================================================================
// FxLayer — shows visual effects (M6) on top of whatever it wraps.
//
// One technique per job: the Web Animations API for screen shake (it leaves
// no transform behind, so fixed popups inside still sit on the viewport),
// Motion for the slam-in banners and overlays, and a canvas for particles.
//
// Reduced motion: no shake, no flashes, no particles, no sweeping overlays.
// Banners still appear (they fade instead of slamming) because they tell you
// what just happened.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { onFx, useMotionPrefs, type FxCue, type FxEvent } from '@/lib/fx';

type Overlay =
  'flash-white' | 'flash-red' | 'ring' | 'static' | 'swipe' | 'scan' | 'shimmer' | 'gavel';
type Burst = 'embers' | 'sparks' | 'confetti';

interface Effect {
  shake?: number;
  overlays?: Overlay[];
  burst?: Burst;
  banner?: { emoji: string; text: string };
}

const EFFECTS: Partial<Record<FxCue, Effect>> = {
  CARD_SLAM: { shake: 3 },
  NUCLEAR_MELTDOWN: {
    shake: 14,
    overlays: ['flash-white'],
    burst: 'embers',
    banner: { emoji: '☢️', text: 'Nuclear option' },
  },
  HAND_KNOCKOUT_SHOCKWAVE: {
    shake: 10,
    overlays: ['ring'],
    burst: 'sparks',
    banner: { emoji: '🥊', text: 'K.O.!' },
  },
  CARD_BURN: { burst: 'sparks' },
  CARD_SHRED: { burst: 'sparks' },
  EMP_STATIC: { shake: 4, overlays: ['static'], banner: { emoji: '⚡', text: 'EMP!' } },
  STEAL_HEIST: { overlays: ['swipe'], banner: { emoji: '🦹', text: 'Yoink!' } },
  REVERSE_REWIND: { shake: 5, overlays: ['swipe'], banner: { emoji: '🔄', text: 'Reversed!' } },
  XRAY_SCAN: { overlays: ['scan'], banner: { emoji: '🩻', text: 'X-ray' } },
  TINFOIL_SHIMMER: { overlays: ['shimmer'], banner: { emoji: '🛸', text: 'Tinfoil hat' } },
  MULLIGAN_SWEEP: { overlays: ['swipe'], banner: { emoji: '🔁', text: 'Mulligan' } },
  DOUBLE_DOWN_GAMBLE: { banner: { emoji: '🎰', text: 'Double down' } },
  RHYME_TIME_ALERT: { banner: { emoji: '🎤', text: 'Rhyme time' } },
  PUNISHMENT_STRIKE: {
    shake: 6,
    overlays: ['flash-red'],
    banner: { emoji: '❌', text: 'Strike!' },
  },
  GAVEL_SLAM: { shake: 4, overlays: ['gavel'] },
  CONFETTI_BURST: { burst: 'confetti' },
  EVENT_CARD_FLIP: { banner: { emoji: '🃏', text: 'Event!' } },
  CHARACTER_REVEAL: { banner: { emoji: '🎭', text: 'Plot twist' } },
  TRAITOR_REVEAL: { banner: { emoji: '🕵️', text: 'The Traitor' } },
  WILD_IMPERSONATE: { banner: { emoji: '🎭', text: 'Impersonator' } },
  AUCTION_BID: { banner: { emoji: '💰', text: 'Wager' } },
  NOPE_SLAM: { shake: 5, banner: { emoji: '🚫', text: 'NOPE!' } },
};

/** The Cone of Shame lands on you: a banner only you see. */
const AT_YOU_BANNER: Partial<Record<FxCue, { emoji: string; text: string }>> = {
  PUNISHMENT_STRIKE: { emoji: '📣', text: 'Shame!' },
  STEAL_HEIST: { emoji: '🦹', text: 'Robbed!' },
};

let nextId = 1;

export function FxLayer({ children }: { children: React.ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  const shakeOn = useMotionPrefs((s) => s.shake);
  const shakeRef = useRef<HTMLDivElement>(null);
  const particles = useRef<ParticleCanvasHandle | null>(null);
  const [overlays, setOverlays] = useState<Array<{ id: number; kind: Overlay }>>([]);
  const [banner, setBanner] = useState<{ id: number; emoji: string; text: string } | null>(null);

  const show = useCallback(
    (e: FxEvent) => {
      const fx = EFFECTS[e.cue];
      if (!fx) return;
      const bannerFor = (e.atYou && AT_YOU_BANNER[e.cue]) || fx.banner;
      if (bannerFor) {
        const id = nextId++;
        setBanner({ id, ...bannerFor });
        window.setTimeout(() => setBanner((b) => (b?.id === id ? null : b)), 1400);
      }
      if (reduced) return;
      if (fx.shake && shakeOn) shake(shakeRef.current, fx.shake);
      for (const kind of fx.overlays ?? []) {
        const id = nextId++;
        setOverlays((o) => [...o, { id, kind }]);
        window.setTimeout(() => setOverlays((o) => o.filter((x) => x.id !== id)), 1200);
      }
      if (fx.burst) particles.current?.burst(fx.burst);
    },
    [reduced, shakeOn],
  );

  useEffect(() => onFx(show), [show]);

  return (
    <>
      <div ref={shakeRef}>{children}</div>
      <div aria-hidden className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
        <AnimatePresence>
          {overlays.map((o) => (
            <OverlayView key={o.id} kind={o.kind} />
          ))}
        </AnimatePresence>
        <ParticleCanvas handle={particles} />
      </div>
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-0 z-[61] grid place-items-center"
      >
        <AnimatePresence>
          {banner && (
            <motion.p
              key={banner.id}
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 2.2, rotate: -14 }}
              animate={{ opacity: 1, scale: 1, rotate: -6 }}
              exit={{ opacity: 0, scale: reduced ? 1 : 0.9 }}
              transition={
                reduced ? { duration: 0.2 } : { type: 'spring', stiffness: 520, damping: 22 }
              }
              className="rounded-2xl bg-sticker px-7 py-4 text-center text-[clamp(2rem,8vw,4.5rem)] font-black uppercase leading-none text-ink shadow-[6px_7px_0_var(--color-table-ink)] [font-stretch:125%]"
            >
              <span aria-hidden className="mr-3">
                {banner.emoji}
              </span>
              {banner.text}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}

/** A quick decaying shake. WAAPI animations end with no leftover transform. */
function shake(el: HTMLElement | null, amp: number) {
  if (!el?.animate) return;
  const frames: Keyframe[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const decay = 1 - i / steps;
    const x = i === steps ? 0 : (i % 2 ? -1 : 1) * amp * decay * (0.6 + Math.random() * 0.4);
    const y = i === steps ? 0 : (Math.random() - 0.5) * amp * 0.6 * decay;
    frames.push({ transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)` });
  }
  el.animate(frames, { duration: 260 + amp * 22, easing: 'ease-out' });
}

function OverlayView({ kind }: { kind: Overlay }) {
  switch (kind) {
    case 'flash-white':
    case 'flash-red':
      return (
        <motion.div
          className={`absolute inset-0 ${kind === 'flash-white' ? 'bg-paper' : 'bg-[#ff3b30]'}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, kind === 'flash-white' ? 0.7 : 0.35, 0] }}
          transition={{ duration: 0.9, times: [0, 0.12, 1] }}
        />
      );
    case 'ring':
      return (
        <motion.div
          className="absolute left-1/2 top-1/2 h-40 w-40 -translate-x-1/2 -translate-y-1/2 rounded-full border-[10px] border-sticker"
          initial={{ scale: 0.2, opacity: 1 }}
          animate={{ scale: 9, opacity: 0 }}
          transition={{ duration: 0.75, ease: 'easeOut' }}
        />
      );
    case 'static':
      return (
        <motion.div
          className="fx-static absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 0.55, 0.35, 0.5, 0] }}
          transition={{ duration: 0.8 }}
        />
      );
    case 'swipe':
      return (
        <motion.div
          className="absolute inset-y-0 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-paper/50 to-transparent"
          initial={{ left: '-40%' }}
          animate={{ left: '110%' }}
          transition={{ duration: 0.5, ease: 'easeInOut' }}
        />
      );
    case 'scan':
      return (
        <motion.div
          className="absolute inset-x-0 h-24 bg-gradient-to-b from-transparent via-[#38ff9c]/45 to-transparent"
          initial={{ top: '-15%' }}
          animate={{ top: '105%' }}
          transition={{ duration: 0.9, ease: 'linear' }}
        />
      );
    case 'shimmer':
      return (
        <motion.div
          className="absolute inset-0 bg-[linear-gradient(115deg,transparent_30%,rgba(230,236,255,0.6)_45%,rgba(180,190,220,0.3)_55%,transparent_70%)] bg-[length:250%_100%]"
          initial={{ backgroundPosition: '120% 0', opacity: 1 }}
          animate={{ backgroundPosition: '-60% 0', opacity: [1, 1, 0] }}
          transition={{ duration: 1 }}
        />
      );
    case 'gavel':
      return (
        <motion.svg
          viewBox="0 0 120 120"
          className="absolute left-1/2 top-[18%] h-36 w-36 -translate-x-1/2 drop-shadow-[5px_6px_0_var(--color-table-ink)]"
          style={{ originX: '85%', originY: '85%' }}
          initial={{ rotate: -55, opacity: 0 }}
          animate={{ rotate: [-55, 12, 0, 0], opacity: [0, 1, 1, 0] }}
          transition={{ duration: 1.1, times: [0, 0.25, 0.4, 1] }}
        >
          {/* Head */}
          <rect
            x="18"
            y="14"
            width="62"
            height="34"
            rx="8"
            transform="rotate(-35 49 31)"
            fill="#7a4a24"
          />
          <rect
            x="22"
            y="20"
            width="10"
            height="22"
            rx="3"
            transform="rotate(-35 49 31)"
            fill="#ffe24a"
          />
          <rect
            x="66"
            y="20"
            width="10"
            height="22"
            rx="3"
            transform="rotate(-35 49 31)"
            fill="#ffe24a"
          />
          {/* Handle */}
          <rect
            x="54"
            y="38"
            width="12"
            height="70"
            rx="6"
            transform="rotate(-35 60 73)"
            fill="#5a3418"
          />
        </motion.svg>
      );
  }
}

// ─── Particles (canvas) ──────────────────────────────────────────────────────

interface ParticleCanvasHandle {
  burst: (kind: Burst) => void;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  life: number;
  max: number;
  size: number;
  color: string;
  rot: number;
  vr: number;
  rect: boolean;
}

const EMBER = ['#ffe24a', '#ff9f1c', '#ff5a1f', '#fff3b0'];
const CONFETTI = ['#ffe24a', '#ffffff', '#000000', '#ff5d8f', '#c9d1ff', '#38ff9c'];
const MAX_PARTICLES = 420;

function ParticleCanvas({ handle }: { handle: React.RefObject<ParticleCanvasHandle | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    let parts: Particle[] = [];
    let raf = 0;
    let last = 0;
    let w = 0;
    let h = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const tick = (t: number) => {
      const dt = last ? Math.min((t - last) / 16.67, 3) : 1;
      last = t;
      ctx.clearRect(0, 0, w, h);
      parts = parts.filter((p) => (p.life += dt) < p.max && p.y < h + 40 && p.y > -80);
      for (const p of parts) {
        p.vy += p.gravity * dt;
        p.vx *= Math.pow(0.985, dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        const fade = 1 - p.life / p.max;
        ctx.globalAlpha = p.rect ? Math.min(1, fade * 3) : fade * (0.7 + Math.random() * 0.3);
        ctx.fillStyle = p.color;
        if (p.rect) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillRect(-p.size / 2, -p.size * 0.8, p.size, p.size * 1.6);
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (0.5 + fade * 0.5), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      raf = parts.length > 0 ? requestAnimationFrame(tick) : 0;
      if (!raf) last = 0;
    };

    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

    handle.current = {
      burst(kind) {
        const add: Particle[] = [];
        if (kind === 'embers') {
          for (let i = 0; i < 160; i++) {
            add.push({
              x: rnd(0, w),
              y: h + rnd(0, 30),
              vx: rnd(-1.2, 1.2),
              vy: rnd(-11, -4),
              gravity: 0.06,
              life: 0,
              max: rnd(60, 120),
              size: rnd(2, 5),
              color: pick(EMBER),
              rot: 0,
              vr: 0,
              rect: false,
            });
          }
        } else if (kind === 'sparks') {
          for (let i = 0; i < 90; i++) {
            const a = rnd(0, Math.PI * 2);
            const s = rnd(3, 12);
            add.push({
              x: w / 2,
              y: h / 2,
              vx: Math.cos(a) * s,
              vy: Math.sin(a) * s,
              gravity: 0.18,
              life: 0,
              max: rnd(35, 70),
              size: rnd(1.5, 4),
              color: pick(EMBER),
              rot: 0,
              vr: 0,
              rect: false,
            });
          }
        } else {
          for (let i = 0; i < 200; i++) {
            add.push({
              x: rnd(0, w),
              y: rnd(-60, -10),
              vx: rnd(-2, 2),
              vy: rnd(1, 4),
              gravity: 0.07,
              life: 0,
              max: rnd(200, 300),
              size: rnd(6, 10),
              color: pick(CONFETTI),
              rot: rnd(0, 6),
              vr: rnd(-0.2, 0.2),
              rect: true,
            });
          }
        }
        parts = parts.concat(add).slice(-MAX_PARTICLES);
        if (!raf) raf = requestAnimationFrame(tick);
      },
    };

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      handle.current = null;
    };
  }, [handle]);

  return <canvas ref={canvas} className="absolute inset-0 h-full w-full" />;
}

/**
 * The courtroom spotlight while the judge deliberates. It sits under the page
 * content (negative z-index), so it darkens the table, never the cards.
 */
export function Spotlight({ on }: { on: boolean }) {
  return (
    <AnimatePresence>
      {on && (
        <motion.div
          aria-hidden
          className="spotlight pointer-events-none fixed inset-0 -z-10"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.6 }}
        />
      )}
    </AnimatePresence>
  );
}
