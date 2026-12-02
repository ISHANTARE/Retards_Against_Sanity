'use client';

import { useEffect } from 'react';
import type { GameStateSnapshot } from '@ras/shared';
import { PlayerStatus } from '@ras/shared';
import { dismissError, kickPlayer, useGame } from '@/lib/game-client';
import { useCountdown } from '@/hooks/useCountdown';
import { tiltFor } from '@/components/cards';

/** Server errors, shown as a banner that clears itself. */
export function ErrorBanner() {
  const error = useGame((s) => s.error);
  useEffect(() => {
    if (!error) return;
    const id = window.setTimeout(dismissError, 6000);
    return () => window.clearTimeout(id);
  }, [error]);
  if (!error) return null;
  return (
    <div
      role="alert"
      className="fixed inset-x-4 top-4 z-50 mx-auto flex max-w-lg items-start gap-3 rounded-xl bg-paper p-4 text-ink shadow-[4px_5px_0_var(--color-table-ink)]"
    >
      <p className="flex-1 font-semibold">{error.message}</p>
      <button type="button" onClick={dismissError} className="font-bold underline">
        Dismiss
      </button>
    </div>
  );
}

/** The phase countdown, as a sticker. Turns urgent in the last 10 seconds. */
export function TimerPill({ endsAt }: { endsAt: number | null }) {
  const remaining = useCountdown(endsAt);
  if (remaining === null) return null;
  const urgent = remaining <= 10;
  return (
    <span
      role="timer"
      aria-label={`${remaining} seconds left`}
      className={`inline-flex min-w-16 justify-center rounded-full px-3 py-1.5 text-lg font-black tabular-nums ${
        urgent ? 'bg-paper text-ink' : 'bg-sticker text-ink'
      }`}
    >
      {remaining}s
    </span>
  );
}

/** Players and scores. The host can remove players from here. */
export function Scoreboard({ snap }: { snap: GameStateSnapshot }) {
  const players = [...snap.players].sort((a, b) => b.score - a.score);
  const submitted = new Set(snap.submittedPlayerIds);
  const inGame = snap.phase !== 'LOBBY';
  return (
    <section aria-label="Players">
      <h2 className="mb-3 flex items-baseline gap-2 text-xl font-black [font-stretch:112%]">
        Players <span className="text-base font-semibold text-mist">{players.length}</span>
      </h2>
      <ul className={inGame ? 'space-y-2' : 'space-y-3'}>
        {players.map((p) => {
          const gone = p.status === PlayerStatus.DISCONNECTED;
          const isYou = p.id === snap.you.playerId;
          const tilt = tiltFor(p.id, inGame ? 0.8 : 1.8);
          const name = (
            <span className="marker min-w-0 flex-1 truncate leading-tight">
              {p.name}
              {isYou && <span className="font-sans text-sm font-semibold text-ink/55"> (you)</span>}
            </span>
          );
          const notes = (
            <>
              {inGame && submitted.has(p.id) && snap.phase === 'SUBMISSION' && (
                <span className="text-xs font-bold text-ink/55">Played</span>
              )}
              {p.id === snap.finalBoss?.bossId && inGame && (
                <span className="rounded-full bg-ink px-2 py-0.5 text-xs font-black text-paper" title="The Final Boss">
                  👑 Boss
                </span>
              )}
              {inGame && p.winStreak >= 2 && (
                <span
                  className="text-sm font-black text-pop"
                  title={`${p.winStreak} wins in a row`}
                  aria-label={`${p.winStreak} wins in a row`}
                >
                  🔥{p.winStreak}
                </span>
              )}
              {p.hasCone && (
                <span className="text-sm" title="Wearing the Cone of Shame" aria-label="Wearing the Cone of Shame">
                  📣
                </span>
              )}
              {p.strikes > 0 && (
                <span className="text-xs font-black text-pop" aria-label={`${p.strikes} strikes`}>
                  {'✕'.repeat(p.strikes)}
                </span>
              )}
              {p.isEliminated && <span className="text-xs font-bold text-ink/55">Out</span>}
              {gone && <span className="text-xs font-bold text-ink/55">Offline</span>}
            </>
          );

          // In a game: a score slip. You're on yellow; the judge wears a sticker.
          if (inGame) {
            return (
              <li
                key={p.id}
                className={`relative flex items-center gap-2 rounded-lg py-2 pl-3 pr-2 text-ink shadow-[2px_3px_0_var(--color-table-ink)] ${
                  isYou ? 'bg-sticker' : 'paper-grain bg-paper'
                } ${gone ? 'opacity-55' : ''}`}
                style={{ transform: `rotate(${tilt}deg)` }}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2 text-lg">{name}</span>
                {p.id === snap.judgePlayerId && (
                  <span className="rounded-full bg-pop px-2 py-0.5 text-xs font-black text-paper">Judge</span>
                )}
                {notes}
                <span className="w-8 text-right text-2xl font-black tabular-nums">{p.score}</span>
              </li>
            );
          }

          // In the lobby: everyone's name tag.
          return (
            <li key={p.id} className={gone ? 'opacity-55' : ''} style={{ transform: `rotate(${tilt}deg)` }}>
              <div className="nametag">
                <span className="nametag-band px-3 py-1 text-left text-[0.7rem] [font-stretch:105%]">
                  Hello, my name is
                </span>
                <div className="flex items-center gap-2 px-3 pb-2 pt-1.5">
                  <span className="flex min-w-0 flex-1 items-center text-2xl">{name}</span>
                  {notes}
                  {p.isHost && (
                    <span className="rotate-3 rounded-md bg-sticker px-2 py-0.5 text-xs font-black text-ink">
                      Host
                    </span>
                  )}
                </div>
              </div>
              {snap.you.isHost && !isYou && (
                <button
                  type="button"
                  onClick={() => kickPlayer(p.id)}
                  className="mt-1 px-1 text-sm font-bold text-mist hover:text-paper"
                  aria-label={`Remove ${p.name} from the room`}
                >
                  Remove
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Shown when the connection to the game server drops. */
export function ConnectionNotice() {
  const connection = useGame((s) => s.connection);
  if (connection !== 'reconnecting') return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 bg-sticker py-2 text-center font-bold text-ink">
      Connection lost. Reconnecting…
    </div>
  );
}

/** "Hello, my name is": the name field, as a party name tag you write on. */
export function NameTag({
  id,
  value,
  onChange,
  autoFocus,
  className = '',
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  className?: string;
}) {
  return (
    <div className={`nametag w-full ${className}`}>
      <label htmlFor={id} className="nametag-band px-4 pb-2 pt-2.5">
        <span className="block text-2xl">Hello</span>{' '}
        <span className="block text-xs font-bold [font-stretch:100%]">my name is</span>
      </label>
      <input
        id={id}
        className={`marker w-full bg-transparent px-4 pb-4 pt-3 text-center text-ink placeholder:text-ink/30 focus-visible:outline-offset-[-6px] ${
          // Write smaller as the name gets longer, like you would on a real tag.
          value.length > 18 ? 'text-xl' : value.length > 13 ? 'text-2xl' : 'text-3xl'
        }`}
        value={value}
        maxLength={24}
        autoComplete="nickname"
        autoFocus={autoFocus}
        placeholder="write it here"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
