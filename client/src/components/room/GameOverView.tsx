'use client';

import type { GameStateSnapshot } from '@ras/shared';
import { playAgain } from '@/lib/game-client';

/** Final scores. The host can start another game with the same people. */
export function GameOverView({ snap, onLeave }: { snap: GameStateSnapshot; onLeave: () => void }) {
  const scores = snap.finalScores?.finalScores ?? [];
  const top = scores[0]?.score ?? 0;
  const winners = scores.filter((s) => s.score === top);

  return (
    <div className="mx-auto max-w-xl text-center">
      <p className="text-lg font-semibold text-mist">Game over</p>
      <h2 className="mt-2 misprint text-[clamp(2.4rem,9vw,4.5rem)] font-black leading-[0.95] [font-stretch:125%]">
        {winners.length > 1 ? 'It’s a tie' : `${winners[0]?.playerName ?? 'Nobody'} wins`}
      </h2>
      {winners.length > 1 && (
        <p className="mt-2 text-xl font-bold">{winners.map((w) => w.playerName).join(' and ')}</p>
      )}

      <ol className="mt-8 space-y-2 text-left">
        {scores.map((s, i) => (
          <li
            key={s.playerId}
            className={`flex items-center gap-4 rounded-xl px-4 py-3 text-ink shadow-[3px_4px_0_var(--color-table-ink)] ${
              s.score === top ? 'bg-sticker' : 'paper-grain bg-paper'
            }`}
            style={{ transform: `rotate(${i % 2 ? 0.6 : -0.6}deg)` }}
          >
            <span className="w-6 text-lg font-black tabular-nums">{i + 1}</span>
            <span className="marker flex-1 truncate text-xl">
              {s.playerName}
              {s.playerId === snap.you.playerId && <span className="font-sans text-base font-normal"> (you)</span>}
            </span>
            <span className="text-2xl font-black tabular-nums">{s.score}</span>
          </li>
        ))}
      </ol>

      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {snap.you.isHost ? (
          <button type="button" className="btn btn-primary text-lg" onClick={playAgain}>
            Play again
          </button>
        ) : (
          <p className="w-full text-mist">The host can start another game with everyone here.</p>
        )}
        <button type="button" className="btn btn-quiet" onClick={onLeave}>
          Leave room
        </button>
      </div>
    </div>
  );
}
