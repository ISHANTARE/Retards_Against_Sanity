'use client';

// =============================================================================
// RoundView — one round, from the prompt landing to the winner's stamp.
//
//   SUBMISSION        players pick cards; the judge waits
//   INTERCEPTION      answers locked (brief)
//   DELIBERATION      answers revealed; the judge picks one
//   VERDICT_AND_VETO  the pick is final in a moment
//   ROUND_RESULTS     the winning answer is stamped
// =============================================================================

import { useEffect, useMemo, useState } from 'react';
import type { GameStateSnapshot, WhiteCard as WhiteCardType } from '@ras/shared';
import { GAME_DEFAULTS, PlayerStatus } from '@ras/shared';
import { BlackCard, WhiteCard, WinnerStamp } from '@/components/cards';
import { Scoreboard } from '@/components/ui';
import { forcePickForAfkJudge, pickWinner, submitCards } from '@/lib/game-client';
import { useCountdown } from '@/hooks/useCountdown';

export function RoundView({ snap }: { snap: GameStateSnapshot }) {
  const black = snap.blackCard;
  const [judgeChoice, setJudgeChoice] = useState<string | null>(null);
  useEffect(() => setJudgeChoice(null), [snap.round]);

  const judgeName = snap.players.find((p) => p.id === snap.judgePlayerId)?.name ?? 'the judge';
  const result = snap.lastRoundResult;

  // What's written into the black card's blanks right now.
  const answers = useMemo(() => {
    if (result) return result.winningSubmission.whiteCards.map((c) => c.text);
    if (judgeChoice && snap.revealedSubmissions) {
      return snap.revealedSubmissions
        .find((s) => s.submissionId === judgeChoice)
        ?.whiteCards.map((c) => c.text);
    }
    return undefined;
  }, [result, judgeChoice, snap.revealedSubmissions]);

  if (!black) return null;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="min-w-0">
        <div className="flex justify-center pb-4 pt-2">
          <BlackCard key={`black-${snap.round}`} id={black.id} text={black.text} pickCount={black.pickCount} answers={answers} slam>
            {result && <WinnerStamp name={result.winnerName} />}
          </BlackCard>
        </div>

        <PhaseBody
          snap={snap}
          judgeName={judgeName}
          judgeChoice={judgeChoice}
          onJudgeChoice={setJudgeChoice}
        />
      </div>

      <div>
        <Scoreboard snap={snap} />
      </div>
    </div>
  );
}

function PhaseBody({
  snap,
  judgeName,
  judgeChoice,
  onJudgeChoice,
}: {
  snap: GameStateSnapshot;
  judgeName: string;
  judgeChoice: string | null;
  onJudgeChoice: (id: string | null) => void;
}) {
  const { you } = snap;
  const answering = snap.players.filter(
    (p) => p.id !== snap.judgePlayerId && p.status === PlayerStatus.CONNECTED && !p.isEliminated,
  ).length;
  const progress = `${snap.submittedPlayerIds.length} of ${answering} answers in.`;

  switch (snap.phase) {
    case 'SUBMISSION':
      if (you.isJudge) {
        return (
          <Status title="You’re the judge this round.">
            Read the prompt out loud while everyone picks. {progress}
          </Status>
        );
      }
      if (you.isSpectating) {
        return <Status title="You’re watching this round.">You’ll be dealt back in next round.</Status>;
      }
      if (you.hasSubmitted) {
        return <Status title="Your answer is in.">{progress} Then {judgeName} picks a winner.</Status>;
      }
      return <Hand snap={snap} />;

    case 'INTERCEPTION':
      return <Status title="All answers are in.">Shuffling them for {judgeName}…</Status>;

    case 'DELIBERATION':
      return (
        <Deliberation snap={snap} judgeName={judgeName} choice={judgeChoice} onChoice={onJudgeChoice} />
      );

    case 'VERDICT_AND_VETO':
    case 'SCORE_AND_DECAY':
      return <Status title={`${judgeName} has picked.`}>Counting the points…</Status>;

    case 'ROUND_RESULTS': {
      const r = snap.lastRoundResult;
      const last = snap.round >= snap.totalRounds;
      return (
        <Status title={r ? `${r.winnerName} takes the round.` : 'Round over.'}>
          {last ? 'That was the last round. Final scores coming up.' : 'Next round starting…'}
        </Status>
      );
    }
    default:
      return null;
  }
}

function Status({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto mt-4 max-w-md text-center" aria-live="polite">
      <p className="text-2xl font-black [font-stretch:112%]">{title}</p>
      <p className="mt-2 text-lg text-mist">{children}</p>
    </div>
  );
}

/** Your hand: pick the number of cards the prompt asks for, in order, then play them. */
function Hand({ snap }: { snap: GameStateSnapshot }) {
  const pick = snap.blackCard?.pickCount ?? 1;
  const cards: WhiteCardType[] = snap.you.hand.whiteCards;
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => setSelected([]), [snap.round]);

  const toggle = (id: string) =>
    setSelected((cur) =>
      cur.includes(id) ? cur.filter((c) => c !== id) : cur.length >= pick ? [...cur.slice(1), id] : [...cur, id],
    );

  const ready = selected.length === pick;
  const instruction =
    pick === 1 ? 'Pick your funniest card.' : `Pick ${pick} cards. They go into the blanks in the order you tap them.`;

  return (
    <section aria-label="Your hand" className="mt-4">
      <p className="mb-5 text-center text-lg font-semibold">{instruction}</p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 xl:grid-cols-4">
        {cards.map((c) => {
          const index = selected.indexOf(c.id);
          return (
            <li key={c.id}>
              <WhiteCard
                id={c.id}
                text={c.text}
                selected={index >= 0}
                order={pick > 1 && index >= 0 ? index + 1 : undefined}
                onSelect={() => toggle(c.id)}
              />
            </li>
          );
        })}
      </ul>
      {/* Pinned to the bottom of the screen so it's reachable without scrolling past the hand. */}
      <div className="sticky bottom-0 z-20 -mx-5 mt-6 flex justify-center bg-gradient-to-t from-table via-table/95 to-transparent px-5 pb-5 pt-10 sm:-mx-8 sm:px-8">
        <button
          type="button"
          className="btn btn-primary w-full max-w-xs text-lg"
          disabled={!ready}
          onClick={() => submitCards(selected)}
        >
          {pick === 1 ? 'Play this card' : `Play ${pick} cards`}
        </button>
      </div>
    </section>
  );
}

/** The anonymous answers. The judge taps one to try it in the prompt, then confirms. */
function Deliberation({
  snap,
  judgeName,
  choice,
  onChoice,
}: {
  snap: GameStateSnapshot;
  judgeName: string;
  choice: string | null;
  onChoice: (id: string | null) => void;
}) {
  const isJudge = snap.you.isJudge;
  const subs = snap.revealedSubmissions ?? [];
  const remaining = useCountdown(snap.phaseEndsAt);
  const judge = snap.players.find((p) => p.id === snap.judgePlayerId);
  const judgeGone = judge?.status === PlayerStatus.DISCONNECTED;
  const waited = remaining !== null ? GAME_DEFAULTS.DEFAULT_JUDGE_TIMER - remaining : 0;
  const canHurry = !isJudge && (judgeGone || waited >= GAME_DEFAULTS.JUDGE_AFK_GRACE);

  return (
    <section aria-label="Answers" className="mt-4">
      <p className="mb-5 text-center text-lg font-semibold">
        {isJudge
          ? 'Tap an answer to read it in the prompt, then crown your favourite.'
          : `${judgeName} is choosing a winner.`}
      </p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 xl:grid-cols-4">
        {subs.map((s, i) => (
          <li key={s.submissionId}>
            <WhiteCard
              id={s.submissionId}
              text={s.whiteCards.map((c) => c.text).join(' / ')}
              label={`Answer ${i + 1}: ${s.whiteCards.map((c) => c.text).join(', ')}`}
              selected={choice === s.submissionId}
              onSelect={isJudge ? () => onChoice(s.submissionId) : undefined}
            />
          </li>
        ))}
      </ul>

      <div className="mt-6 flex flex-col items-center gap-3">
        {isJudge && (
          <button
            type="button"
            className="btn btn-primary w-full max-w-xs text-lg"
            disabled={!choice}
            onClick={() => choice && pickWinner(choice)}
          >
            Crown this answer
          </button>
        )}
        {canHurry && (
          <button type="button" className="btn btn-quiet" onClick={forcePickForAfkJudge}>
            {judgeGone ? 'Judge left. Pick a random winner' : 'Judge is taking too long. Pick at random'}
          </button>
        )}
      </div>
    </section>
  );
}
