'use client';

// =============================================================================
// PrefsControl — this device's own preferences: sound on/off, volume, and
// screen shake.
// Lives in the room header and on the TV screen. Saved on this device only.
// =============================================================================

import { useEffect, useRef, useState } from 'react';
import { setShake, useMotionPrefs } from '@/lib/fx';
import { play, setMuted, setVolume, startAudio, useSound } from '@/lib/sound';

export function PrefsControl({ big = false }: { big?: boolean }) {
  const muted = useSound((s) => s.muted);
  const volume = useSound((s) => s.volume);
  const shake = useMotionPrefs((s) => s.shake);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const silent = muted || volume === 0;
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label="Sound and motion settings"
        aria-expanded={open}
        title={silent ? 'Sound is off' : 'Sound is on'}
        onClick={() => {
          startAudio();
          setOpen((o) => !o);
        }}
        className={`grid place-items-center rounded-full bg-table-deep font-bold hover:bg-table-ink ${
          big ? 'h-12 w-12 text-2xl' : 'h-9 w-9 text-lg'
        }`}
      >
        <span aria-hidden>{silent ? '🔇' : '🔊'}</span>
      </button>
      {open && (
        <div
          role="group"
          aria-label="Sound and motion settings"
          className="absolute right-0 top-full z-40 mt-2 w-64 rounded-xl bg-paper p-4 text-ink shadow-[4px_5px_0_var(--color-table-ink)]"
        >
          <label className="flex items-center justify-between gap-3 font-bold">
            Sound
            <input
              type="checkbox"
              className="h-5 w-5 accent-table"
              checked={!muted}
              onChange={(e) => {
                setMuted(!e.target.checked);
                if (e.target.checked) play('SFX_CARD_DRAW', 0.05);
              }}
            />
          </label>
          <label htmlFor="prefs-volume" className="mt-3 block text-sm font-semibold">
            Volume
          </label>
          <input
            id="prefs-volume"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            onPointerUp={() => play('SFX_CARD_DRAW')}
            onKeyUp={() => play('SFX_CARD_DRAW')}
            className="mt-1 w-full accent-table"
          />
          <label className="mt-4 flex items-center justify-between gap-3 border-t border-ink/15 pt-3 font-bold">
            Screen shake
            <input
              type="checkbox"
              className="h-5 w-5 accent-table"
              checked={shake}
              onChange={(e) => setShake(e.target.checked)}
            />
          </label>
        </div>
      )}
    </div>
  );
}
