'use client';

import { useEffect } from 'react';
import type { GameStateSnapshot } from '@ras/shared';
import { PlayerStatus } from '@ras/shared';
import { dismissError, kickPlayer, useGame } from '@/lib/game-client';
import { useCountdown } from '@/hooks/useCountdown';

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
    <section aria-label="Players" className="rounded-2xl bg-table-deep p-4">
      <h2 className="mb-3 text-lg font-black [font-stretch:112%]">
        Players <span className="font-semibold text-mist">{players.length}</span>
      </h2>
      <ul className="space-y-1.5">
        {players.map((p) => {
          const gone = p.status === PlayerStatus.DISCONNECTED;
          const isYou = p.id === snap.you.playerId;
          return (
            <li
              key={p.id}
              className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${isYou ? 'bg-table' : ''} ${
                gone ? 'opacity-50' : ''
              }`}
            >
              <span className="min-w-0 flex-1 truncate font-semibold">
                {p.name}
                {isYou && <span className="font-normal text-mist"> (you)</span>}
              </span>
              {p.id === snap.judgePlayerId && inGame && (
                <span className="rounded-full bg-sticker px-2 py-0.5 text-xs font-black text-ink">Judge</span>
              )}
              {p.isHost && !inGame && (
                <span className="rounded-full bg-paper px-2 py-0.5 text-xs font-bold text-ink">Host</span>
              )}
              {inGame && submitted.has(p.id) && snap.phase === 'SUBMISSION' && (
                <span className="text-xs font-bold text-mist">Played</span>
              )}
              {p.id === snap.finalBoss?.bossId && inGame && (
                <span className="rounded-full bg-paper px-2 py-0.5 text-xs font-black text-ink" title="The Final Boss">
                  👑 Boss
                </span>
              )}
              {inGame && p.winStreak >= 2 && (
                <span
                  className="text-sm font-black text-sticker"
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
                <span className="text-xs font-black text-sticker" aria-label={`${p.strikes} strikes`}>
                  {'✕'.repeat(p.strikes)}
                </span>
              )}
              {p.isEliminated && <span className="text-xs font-bold text-mist">Out</span>}
              {gone && <span className="text-xs font-bold text-mist">Offline</span>}
              {inGame && <span className="w-8 text-right text-lg font-black tabular-nums">{p.score}</span>}
              {snap.you.isHost && !isYou && !inGame && (
                <button
                  type="button"
                  onClick={() => kickPlayer(p.id)}
                  className="rounded-md px-1.5 text-sm font-bold text-mist hover:text-paper"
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
