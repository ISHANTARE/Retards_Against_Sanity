'use client';

// =============================================================================
// RoundView — one round, from the prompt landing to the winner's stamp.
//
//   PROMPT_CHOICE     (The Final Boss) a challenger picks the black card
//   SUBMISSION        players pick cards; the judge waits
//   INTERCEPTION      answers locked; power-ups and wagers
//   DELIBERATION      answers revealed; the judge picks (finalists, accusations)
//   DEBATE            (Unhinged Debate) players contest; the judge keeps or switches
//   VERDICT_AND_VETO  People's Court vote / objection pause for a Reverse Card
//   ROUND_RESULTS     the winning answer is stamped
// =============================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { GameStateSnapshot, WhiteCard as WhiteCardType, WildCardOverride } from '@ras/shared';
import { GAME_DEFAULTS, GameMod, PlayerStatus } from '@ras/shared';
import { BangerStamp, BlackCard, WhiteCard, WinnerStamp } from '@/components/cards';
import { Spotlight } from '@/components/FxLayer';
import { Scoreboard } from '@/components/ui';
import {
  OverflowChoice,
  PowerUpTray,
  ReactionPopup,
  RoundBanners,
  WhiteChoice,
} from '@/components/room/ModsInPlay';
import {
  accuse,
  castVetoVote,
  choosePrompt,
  debateVerdict,
  forcePickForAfkJudge,
  pickFinalists,
  pickWinner,
  placeWager,
  sideDeckDraw,
  submitCards,
} from '@/lib/game-client';
import { useCountdown } from '@/hooks/useCountdown';

const has = (snap: GameStateSnapshot, mod: GameMod) => snap.settings.activeMods.includes(mod);
const nameOf = (snap: GameStateSnapshot, id: string | null | undefined) =>
  snap.players.find((p) => p.id === id)?.name ?? 'Someone';

export function RoundView({ snap }: { snap: GameStateSnapshot }) {
  const black = snap.blackCard;
  const [judgeChoice, setJudgeChoice] = useState<string | null>(null);
  useEffect(() => setJudgeChoice(null), [snap.round, snap.phase]);

  const judgeName = nameOf(snap, snap.judgePlayerId);
  const result = snap.lastRoundResult;
  const streak = result
    ? (snap.players.find((p) => p.id === result.winnerPlayerId)?.winStreak ?? 0)
    : 0;

  // What's written into the black card's blanks right now.
  const answers = useMemo(() => {
    if (result) return result.winningSubmission.whiteCards.map((c) => c.text);
    const focus = judgeChoice ?? snap.debate?.submissionId ?? null;
    if (focus && snap.revealedSubmissions) {
      return snap.revealedSubmissions
        .find((s) => s.submissionId === focus)
        ?.whiteCards.map((c) => c.text);
    }
    return undefined;
  }, [result, judgeChoice, snap.debate, snap.revealedSubmissions]);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <Spotlight on={snap.phase === 'DELIBERATION' || snap.phase === 'DEBATE'} />
      <div className="min-w-0">
        <RoundBanners snap={snap} />
        {snap.phase === 'PROMPT_CHOICE' ? (
          <PromptChoice snap={snap} />
        ) : (
          black && (
            <>
              <div className="flex justify-center pb-4 pt-2">
                <BlackCard
                  key={`black-${snap.round}`}
                  id={black.id}
                  text={black.text}
                  pickCount={black.pickCount}
                  answers={answers}
                  foil={streak >= 2}
                  slam
                >
                  {result && (
                    <>
                      <WinnerStamp name={result.winnerName} />
                      <BangerStamp />
                    </>
                  )}
                </BlackCard>
              </div>
              <PhaseBody
                snap={snap}
                judgeName={judgeName}
                judgeChoice={judgeChoice}
                onJudgeChoice={setJudgeChoice}
              />
            </>
          )
        )}
        <PowerUpTray snap={snap} />
      </div>

      <div>
        <Scoreboard snap={snap} />
      </div>

      <ReactionPopup snap={snap} />
      <OverflowChoice snap={snap} />
      <WhiteChoice snap={snap} />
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
        return (
          <Status title="You’re watching this round.">You’ll be dealt back in next round.</Status>
        );
      }
      if (you.hasSubmitted) {
        return (
          <Status title="Your answer is in.">
            {progress} Then {judgeName} picks a winner.
          </Status>
        );
      }
      return <Hand snap={snap} />;

    case 'INTERCEPTION':
      return (
        <>
          <Status title="All answers are in.">
            Shuffling them for {judgeName}… Last chance for power-ups.
          </Status>
          {has(snap, GameMod.THE_AUCTION) && !you.isJudge && you.hasSubmitted && (
            <Wager snap={snap} />
          )}
        </>
      );

    case 'DELIBERATION':
      return (
        <Deliberation
          snap={snap}
          judgeName={judgeName}
          choice={judgeChoice}
          onChoice={onJudgeChoice}
        />
      );

    case 'DEBATE':
      return <Debate snap={snap} judgeName={judgeName} />;

    case 'VERDICT_AND_VETO':
      return <Verdict snap={snap} judgeName={judgeName} />;

    case 'SCORE_AND_DECAY':
      return <Status title={`${judgeName} has picked.`}>Counting the points…</Status>;

    case 'ROUND_RESULTS': {
      const r = snap.lastRoundResult;
      const streak = r ? (snap.players.find((p) => p.id === r.winnerPlayerId)?.winStreak ?? 0) : 0;
      const last = snap.round >= snap.totalRounds;
      return (
        <>
          <Status
            title={
              r ? (
                <>
                  <span className="marker text-[1.15em] text-sticker">{r.winnerName}</span> takes the round.
                </>
              ) : (
                'Round over.'
              )
            }
          >
            {last ? 'That was the last round. Final scores coming up.' : 'Next round starting…'}
          </Status>
          {r && streak >= 2 && (
            <p className="mx-auto mt-3 max-w-md text-center text-lg font-black text-sticker">
              🔥 {r.winnerName} has won {streak} in a row.
            </p>
          )}
          {r?.traitor && (
            <p className="mx-auto mt-3 max-w-md rounded-xl bg-table-deep px-4 py-2 text-center font-semibold">
              🕵️ The Traitor was {r.traitor.playerName}.{' '}
              {r.traitor.caught
                ? `Caught by ${r.traitor.votes} accusation${r.traitor.votes === 1 ? '' : 's'}: −1 point.`
                : 'They got away with it: +1 point.'}
            </p>
          )}
          {r?.strike && (
            <p className="mx-auto mt-3 max-w-md rounded-xl bg-paper px-4 py-2 text-center font-bold text-ink">
              ❌ Strike {r.strike.strikes} for {r.strike.playerName}
              {r.strike.eliminated ? '. They’re out!' : '.'}
            </p>
          )}
        </>
      );
    }
    default:
      return null;
  }
}

function Status({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto mt-4 max-w-md text-center" aria-live="polite">
      <p className="text-2xl font-black [font-stretch:112%]">{title}</p>
      <p className="mt-2 text-lg text-mist">{children}</p>
    </div>
  );
}

// ─── Your hand ───────────────────────────────────────────────────────────────

/**
 * Pick the number of cards the prompt asks for, in order, then play them.
 * Double Down: pick a second answer too (scores +1 if either wins, −1 if neither).
 * Blank cards need your text; Impersonate cards need someone to copy.
 */
function Hand({ snap }: { snap: GameStateSnapshot }) {
  const pick = snap.blackCard?.pickCount ?? 1;
  const cards: WhiteCardType[] = snap.you.hand.whiteCards;
  const me = snap.players.find((p) => p.id === snap.you.playerId);
  const [selected, setSelected] = useState<string[]>([]);
  const [doubleDown, setDoubleDown] = useState(false);
  const [blankText, setBlankText] = useState<Record<string, string>>({});
  const [copyTarget, setCopyTarget] = useState<Record<string, string>>({});
  /** Set while a card is being flicked, so the click that ends the drag doesn't deselect it. */
  const flicking = useRef(false);
  useEffect(() => {
    setSelected([]);
    setDoubleDown(false);
  }, [snap.round]);

  const canDoubleDown =
    (me?.score ?? 0) >= 1 &&
    (snap.you.hand.doubleDownCharges > 0 ||
      (has(snap, GameMod.POWERUPS) &&
        snap.you.hand.powerUps.some((p) => p.type === 'DOUBLE_DOWN')));
  const needed = doubleDown ? pick * 2 : pick;

  const toggle = (id: string) =>
    setSelected((cur) =>
      cur.includes(id)
        ? cur.filter((c) => c !== id)
        : cur.length >= needed
          ? [...cur.slice(1), id]
          : [...cur, id],
    );

  const chosen = selected.map((id) => cards.find((c) => c.id === id)!).filter(Boolean);
  const wildsReady = chosen.every((c) =>
    c.wildType === 'BLANK'
      ? (blankText[c.id] ?? '').trim().length > 0
      : c.wildType === 'IMPERSONATE'
        ? Boolean(copyTarget[c.id])
        : true,
  );
  const ready = selected.length === needed && wildsReady;
  const copyable = snap.players.filter(
    (p) =>
      p.id !== snap.you.playerId &&
      p.id !== snap.judgePlayerId &&
      !p.isEliminated &&
      p.status === PlayerStatus.CONNECTED,
  );

  const play = () => {
    const overrides: WildCardOverride[] = chosen
      .filter((c) => c.wildType)
      .map((c) =>
        c.wildType === 'BLANK'
          ? { cardId: c.id, customText: blankText[c.id].trim() }
          : { cardId: c.id, targetPlayerId: copyTarget[c.id] },
      );
    submitCards(selected.slice(0, pick), overrides, doubleDown ? selected.slice(pick) : []);
  };

  const instruction = doubleDown
    ? `Double Down: tap ${pick === 1 ? 'two cards' : `${pick * 2} cards`}. The first ${pick === 1 ? 'is answer one' : `${pick} are answer one`}, the rest answer two.`
    : pick === 1
      ? 'Pick your funniest card.'
      : `Pick ${pick} cards. They go into the blanks in the order you tap them.`;

  return (
    <section aria-label="Your hand" className="mt-4">
      <p className="mb-3 text-center text-lg font-semibold">{instruction}</p>
      <div className="mb-5 flex flex-wrap justify-center gap-2">
        {canDoubleDown && (
          <button
            type="button"
            aria-pressed={doubleDown}
            className={`rounded-lg px-3 py-2 font-bold ${doubleDown ? 'bg-sticker text-ink' : 'bg-table-deep'}`}
            onClick={() => {
              setDoubleDown((d) => !d);
              setSelected([]);
            }}
          >
            🎰 Double Down {doubleDown ? 'on' : 'off'}
          </button>
        )}
        {snap.you.hand.sideDeckDrawAvailable && (
          <button
            type="button"
            className="rounded-lg bg-table-deep px-3 py-2 font-bold"
            onClick={sideDeckDraw}
          >
            🂠 Pull 2 cards{snap.settings.sideDeckCostsPoint === false ? '' : ' (−1 point)'}
          </button>
        )}
      </div>

      <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 xl:grid-cols-4">
        {cards.map((c, i) => {
          const index = selected.indexOf(c.id);
          // Once your answer is complete, flick a chosen card up to play it.
          const flickable = ready && index >= 0;
          return (
            <motion.li
              key={c.id}
              className="space-y-2"
              initial={{ opacity: 0, y: 48 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                delay: Math.min(i, 12) * 0.045,
                type: 'spring',
                stiffness: 380,
                damping: 28,
              }}
              drag={flickable ? 'y' : false}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0.85, bottom: 0.05 }}
              dragSnapToOrigin
              onDragStart={() => {
                flicking.current = true;
              }}
              onDragEnd={(_, info) => {
                window.setTimeout(() => {
                  flicking.current = false;
                }, 0);
                if (info.offset.y < -90 || info.velocity.y < -600) play();
              }}
              style={flickable ? { touchAction: 'none' } : undefined}
            >
              <WhiteCard
                id={c.id}
                text={
                  c.wildType === 'BLANK'
                    ? 'Blank card: write your own answer'
                    : c.wildType === 'IMPERSONATE'
                      ? 'Impersonate: copy another player’s answer'
                      : c.text
                }
                selected={index >= 0}
                order={needed > 1 && index >= 0 ? index + 1 : undefined}
                onSelect={() => !flicking.current && toggle(c.id)}
              />
              {index >= 0 && c.wildType === 'BLANK' && (
                <input
                  className="field text-base"
                  aria-label="Your answer for the blank card"
                  maxLength={GAME_DEFAULTS.BLANK_CARD_MAX_LENGTH}
                  placeholder="Write your answer"
                  value={blankText[c.id] ?? ''}
                  onChange={(e) => setBlankText((t) => ({ ...t, [c.id]: e.target.value }))}
                />
              )}
              {index >= 0 && c.wildType === 'IMPERSONATE' && (
                <select
                  className="field text-base"
                  aria-label="Whose answer to copy"
                  value={copyTarget[c.id] ?? ''}
                  onChange={(e) => setCopyTarget((t) => ({ ...t, [c.id]: e.target.value }))}
                >
                  <option value="">Copy whose answer?</option>
                  {copyable.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </motion.li>
          );
        })}
      </ul>

      {/* Pinned to the bottom of the screen so it's reachable without scrolling past the hand. */}
      <div className="pointer-events-none sticky bottom-0 z-20 mt-8 flex justify-center pb-5 pt-4">
        <div className="pointer-events-auto flex w-full max-w-xs flex-col items-center gap-2">
          <button
            type="button"
            className="btn btn-primary w-full py-4 text-lg"
            disabled={!ready}
            onClick={play}
          >
            {doubleDown
              ? 'Play both answers'
              : pick === 1
                ? 'Play this card'
                : `Play ${pick} cards`}
          </button>
          {ready && (
            <p className="rounded-full bg-table-ink/90 px-3 py-1 text-sm text-mist [@media(pointer:fine)]:hidden">
              …or flick your card up to play it.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

// ─── Deliberation ────────────────────────────────────────────────────────────

/**
 * The anonymous answers. The judge taps one to try it in the prompt, then
 * confirms. Defense Attorney: the judge first sends two finalists to defend
 * themselves. The Traitor: everyone else can accuse someone meanwhile.
 */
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

  const defense = has(snap, GameMod.DEFENSE_ATTORNEY);
  const finalists = snap.defenseFinalistIds;
  const [shortlist, setShortlist] = useState<string[]>([]);
  const pickingFinalists = isJudge && defense && !finalists;
  const visible = finalists ? subs.filter((s) => finalists.includes(s.submissionId)) : subs;

  const tap = (id: string) => {
    if (pickingFinalists) {
      setShortlist((l) =>
        l.includes(id) ? l.filter((x) => x !== id) : l.length >= 2 ? [l[1], id] : [...l, id],
      );
    } else {
      onChoice(id);
    }
  };

  const title = finalists
    ? isJudge
      ? 'The two finalists are defending themselves. Then crown one.'
      : 'Two finalists! Whoever played them: make your case.'
    : pickingFinalists
      ? 'Pick your two favourite answers. Their players get to defend them.'
      : isJudge
        ? 'Tap an answer to read it in the prompt, then crown your favourite.'
        : `${judgeName} is choosing a winner.`;

  return (
    <section aria-label="Answers" className="mt-4">
      <p className="mb-5 text-center text-lg font-semibold">{title}</p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 xl:grid-cols-4">
        {visible.map((s, i) => (
          <motion.li
            key={s.submissionId}
            initial={{ opacity: 0, rotateY: -90 }}
            animate={{ opacity: 1, rotateY: 0 }}
            transition={{ delay: Math.min(i, 8) * 0.12, duration: 0.35, ease: 'easeOut' }}
            style={{ transformPerspective: 900 }}
          >
            <WhiteCard
              id={s.submissionId}
              text={s.whiteCards.map((c) => c.text).join(' / ')}
              label={`Answer ${i + 1}: ${s.whiteCards.map((c) => c.text).join(', ')}`}
              selected={
                pickingFinalists ? shortlist.includes(s.submissionId) : choice === s.submissionId
              }
              onSelect={isJudge ? () => tap(s.submissionId) : undefined}
            />
          </motion.li>
        ))}
      </ul>

      <div className="mt-6 flex flex-col items-center gap-3">
        {pickingFinalists ? (
          <button
            type="button"
            className="btn btn-primary w-full max-w-xs text-lg"
            disabled={shortlist.length !== 2}
            onClick={() => pickFinalists([shortlist[0], shortlist[1]])}
          >
            Send these two to the defence
          </button>
        ) : (
          isJudge && (
            <button
              type="button"
              className="btn btn-primary w-full max-w-xs text-lg"
              disabled={!choice}
              onClick={() => choice && pickWinner(choice)}
            >
              Crown this answer
            </button>
          )
        )}
        {canHurry && (
          <button type="button" className="btn btn-quiet" onClick={forcePickForAfkJudge}>
            {judgeGone
              ? 'Judge left. Pick a random winner'
              : 'Judge is taking too long. Pick at random'}
          </button>
        )}
        {has(snap, GameMod.THE_TRAITOR) && !isJudge && !snap.you.isSpectating && (
          <Accuse snap={snap} />
        )}
      </div>
    </section>
  );
}

/** The Traitor (D9): accuse someone while the judge deliberates. */
function Accuse({ snap }: { snap: GameStateSnapshot }) {
  const options = snap.players.filter(
    (p) =>
      p.id !== snap.you.playerId &&
      p.id !== snap.judgePlayerId &&
      !p.isEliminated &&
      p.status === PlayerStatus.CONNECTED,
  );
  return (
    <label className="mt-2 flex flex-wrap items-center justify-center gap-2 font-semibold">
      🕵️ Who’s the Traitor?
      <select
        className="field w-auto"
        value={snap.you.accusedPlayerId ?? ''}
        onChange={(e) => e.target.value && accuse(e.target.value)}
      >
        <option value="">Accuse someone</option>
        {options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}

// ─── Debate, verdict, prompt choice, wagers ─────────────────────────────────

/** Unhinged Debate (D12): everyone argues against the pick; the judge keeps it or switches. */
function Debate({ snap, judgeName }: { snap: GameStateSnapshot; judgeName: string }) {
  const contested = snap.debate?.submissionId;
  const subs = snap.revealedSubmissions ?? [];
  const [alt, setAlt] = useState<string | null>(null);
  return (
    <section aria-label="Debate" className="mt-4">
      <p className="mb-5 text-center text-lg font-semibold">
        {snap.you.isJudge
          ? 'Hear them out. Then keep your pick or switch to another answer.'
          : `${judgeName} picked the highlighted answer. Argue against it!`}
      </p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 xl:grid-cols-4">
        {subs.map((s) => (
          <li key={s.submissionId}>
            <WhiteCard
              id={s.submissionId}
              text={s.whiteCards.map((c) => c.text).join(' / ')}
              winner={s.submissionId === contested}
              selected={alt === s.submissionId}
              onSelect={
                snap.you.isJudge && s.submissionId !== contested
                  ? () => setAlt(s.submissionId)
                  : undefined
              }
            />
          </li>
        ))}
      </ul>
      {snap.you.isJudge && (
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" className="btn btn-primary" onClick={() => debateVerdict(null)}>
            Keep my pick
          </button>
          <button
            type="button"
            className="btn btn-paper"
            disabled={!alt}
            onClick={() => alt && debateVerdict(alt)}
          >
            Switch to the selected answer
          </button>
        </div>
      )}
    </section>
  );
}

/** People's Court vote, or the short objection pause for a Reverse Card (D5). */
function Verdict({ snap, judgeName }: { snap: GameStateSnapshot; judgeName: string }) {
  const [voted, setVoted] = useState(false);
  useEffect(() => setVoted(false), [snap.round]);
  const w = snap.vetoWindow;
  if (!w) {
    return (
      <Status title={`${judgeName} has picked.`}>
        {has(snap, GameMod.POWERUPS) ? 'Last chance to play a Reverse Card…' : 'Locking it in…'}
      </Status>
    );
  }
  const canVote = !snap.you.isJudge && !snap.you.isSpectating && !voted;
  return (
    <div className="mx-auto mt-4 max-w-md text-center">
      <p className="text-2xl font-black [font-stretch:112%]">🏛️ The People’s Court</p>
      <p className="mt-2 text-lg text-mist">
        {judgeName} picked {nameOf(snap, w.initialWinnerId)}’s answer. {w.requiredVotes} votes
        overturn it ({w.votesCast} cast).
      </p>
      {canVote ? (
        <div className="mt-4 flex justify-center gap-3">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              castVetoVote(true);
              setVoted(true);
            }}
          >
            Overrule
          </button>
          <button
            type="button"
            className="btn btn-paper"
            onClick={() => {
              castVetoVote(false);
              setVoted(true);
            }}
          >
            Let it stand
          </button>
        </div>
      ) : (
        voted && <p className="mt-3 font-semibold">Vote cast.</p>
      )}
    </div>
  );
}

/** The Final Boss (D11): a challenger picks the black card from three. */
function PromptChoice({ snap }: { snap: GameStateSnapshot }) {
  const pc = snap.promptChoice;
  if (!pc) return null;
  const mine = pc.chooserId === snap.you.playerId;
  return (
    <section aria-label="Choose the prompt" className="mt-2">
      <p className="mb-2 text-center text-2xl font-black [font-stretch:112%]">
        👑 {nameOf(snap, snap.finalBoss?.bossId)} is the Final Boss.
      </p>
      <p className="mb-6 text-center text-lg text-mist">
        {mine
          ? 'Your turn to challenge: pick the prompt for this round.'
          : `${nameOf(snap, pc.chooserId)} is choosing this round’s prompt.`}
      </p>
      <ul className="grid gap-5 md:grid-cols-3">
        {pc.options.map((b) => (
          <li key={b.id}>
            {mine ? (
              <button
                type="button"
                className="block w-full text-left"
                onClick={() => choosePrompt(b.id)}
                aria-label={`Choose: ${b.text}`}
              >
                <BlackCard id={b.id} text={b.text} pickCount={b.pickCount} size="md" />
              </button>
            ) : (
              <BlackCard id={b.id} text={b.text} pickCount={b.pickCount} size="md" />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The Auction: wager points on your own answer during interception. */
function Wager({ snap }: { snap: GameStateSnapshot }) {
  const [placed, setPlaced] = useState<number | null>(null);
  const score = snap.players.find((p) => p.id === snap.you.playerId)?.score ?? 0;
  const options = [0, 1, 2].filter((n) => n <= Math.min(score, GAME_DEFAULTS.AUCTION_MAX_WAGER));
  return (
    <div className="mt-4 flex flex-wrap items-center justify-center gap-2" aria-label="The Auction">
      <span className="font-semibold">💰 Bet on your answer:</span>
      {options.map((n) => (
        <button
          key={n}
          type="button"
          aria-pressed={placed === n}
          className={`rounded-lg px-3 py-2 font-bold ${placed === n ? 'bg-sticker text-ink' : 'bg-table-deep'}`}
          onClick={() => {
            placeWager(n);
            setPlaced(n);
          }}
        >
          {n === 0 ? 'No bet' : `${n} point${n === 1 ? '' : 's'}`}
        </button>
      ))}
    </div>
  );
}
