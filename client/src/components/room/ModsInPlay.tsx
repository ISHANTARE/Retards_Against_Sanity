'use client';

// =============================================================================
// ModsInPlay — everything a modded round adds on top of vanilla:
//   • PowerUpTray      your power-ups, with targeting
//   • ReactionPopup    the 5-second NOPE! window ("Your card is being stolen!")
//   • OverflowChoice   a 6th power-up: keep it (burn one) or burn it
//   • WhiteChoice      pulled cards over the hand cap: choose which to keep
//   • RoundBanners     event card, Rhyme Time, plot twist, your role, EMP
// =============================================================================

import { useState } from 'react';
import type { GameStateSnapshot, PowerUpCard, PowerUpType } from '@ras/shared';
import { GameMod, POWERUP_REGISTRY, PlayerStatus } from '@ras/shared';
import { WhiteCard } from '@/components/cards';
import { useCountdown } from '@/hooks/useCountdown';
import {
  activatePowerUp,
  discardPowerUp,
  playNope,
  resolveWhiteChoice,
} from '@/lib/game-client';

const IN_ROUND = ['PROMPT_CHOICE', 'SUBMISSION', 'INTERCEPTION', 'DELIBERATION', 'DEBATE', 'VERDICT_AND_VETO'];
const TIMING_PHASES: Record<string, string[]> = {
  ANY: IN_ROUND,
  INSTANT: IN_ROUND,
  PASSIVE: IN_ROUND,
  ROUND_INIT: ['SUBMISSION'],
  SUBMISSION: ['SUBMISSION'],
  INTERCEPTION: ['INTERCEPTION'],
  BEFORE_VERDICT: ['SUBMISSION', 'INTERCEPTION', 'DELIBERATION'],
  POST_JUDGING: ['VERDICT_AND_VETO'],
};
const WHEN: Record<string, string> = {
  ANY: 'any time',
  INSTANT: 'any time',
  PASSIVE: 'any time',
  ROUND_INIT: 'while picking cards',
  SUBMISSION: 'while picking cards',
  INTERCEPTION: 'once all answers are in',
  BEFORE_VERDICT: 'before the judge picks',
  POST_JUDGING: 'right after the judge picks',
};
const TARGETED = new Set(['STEAL_YOUR_ANSWER', 'HAND_SHACKLE', 'CONE_OF_SHAME']);

const cardName = (type: PowerUpType) => POWERUP_REGISTRY[type].name;

// ─── Power-up tray ───────────────────────────────────────────────────────────

export function PowerUpTray({ snap }: { snap: GameStateSnapshot }) {
  const [aiming, setAiming] = useState<PowerUpCard | null>(null);
  if (!snap.settings.activeMods.includes(GameMod.POWERUPS)) return null;
  const cards = snap.you.hand.powerUps;
  const jammed = snap.powerupsDisabledRoundsLeft > 0;
  const busy = snap.reaction !== null;

  const targets = snap.players.filter(
    (p) => p.id !== snap.you.playerId && !p.isEliminated && p.status !== PlayerStatus.DISCONNECTED,
  );

  return (
    <section aria-label="Your power-ups" className="mt-6 rounded-2xl bg-table-deep p-4">
      <h2 className="font-black [font-stretch:112%]">
        Power-ups <span className="font-semibold text-mist">{cards.length}/5</span>
      </h2>
      {jammed && (
        <p className="mt-1 text-sm font-semibold text-sticker">
          EMP: power-ups are jammed for {snap.powerupsDisabledRoundsLeft} more round
          {snap.powerupsDisabledRoundsLeft === 1 ? '' : 's'} (Tinfoil Hat wearers excepted).
        </p>
      )}
      {cards.length === 0 ? (
        <p className="mt-1 text-sm text-mist">None yet. Refills can bring you one.</p>
      ) : (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {cards.map((c) => {
            const def = POWERUP_REGISTRY[c.type];
            const isNope = c.type === 'NOPE';
            const playable = !isNope && !busy && TIMING_PHASES[def.timing]?.includes(snap.phase);
            return (
              <li key={c.id} className="flex gap-3 rounded-xl bg-paper p-3 text-ink">
                <span aria-hidden="true" className="text-2xl leading-none">
                  {def.emoji}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{def.name}</span>
                  <span className="block text-sm text-ink/75">{def.description}</span>
                  <span className="mt-1 block text-xs font-semibold text-ink/60">
                    {isNope ? 'Played when a power-up is aimed at you or the table.' : `Play ${WHEN[def.timing]}.`}
                  </span>
                </span>
                {!isNope && (
                  <button
                    type="button"
                    className="btn btn-primary self-center px-3 py-2 text-sm"
                    disabled={!playable}
                    onClick={() => (TARGETED.has(c.type) ? setAiming(c) : activatePowerUp(c.id))}
                  >
                    Play
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {aiming && (
        <Modal title={`${cardName(aiming.type)}: pick a player`} onClose={() => setAiming(null)}>
          <ul className="grid gap-2">
            {targets.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="btn btn-paper w-full justify-between"
                  onClick={() => {
                    activatePowerUp(aiming.id, p.id);
                    setAiming(null);
                  }}
                >
                  {p.name}
                  <span className="tabular-nums">{p.score}</span>
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </section>
  );
}

// ─── The NOPE! window ────────────────────────────────────────────────────────

const TARGET_MESSAGE: Partial<Record<PowerUpType, string>> = {
  STEAL_YOUR_ANSWER: 'Your card is being stolen!',
  HAND_SHACKLE: 'Someone is shackling your hand!',
  CONE_OF_SHAME: 'Someone is putting the Cone of Shame on you!',
};

export function ReactionPopup({ snap }: { snap: GameStateSnapshot }) {
  const r = snap.reaction;
  const remaining = useCountdown(r?.endsAt ?? null);
  if (!r) return null;
  const name = cardName(r.powerUpType);

  let title: string;
  let detail: string;
  if (r.role === 'TARGET') {
    title = r.cancelled ? 'You NOPE’d it… for now.' : (TARGET_MESSAGE[r.powerUpType] ?? `${name} is coming for you!`);
    detail = r.cancelled ? 'They might NOPE! your NOPE!.' : 'Play a NOPE! to stop it.';
  } else if (r.role === 'PLAYER') {
    title = r.cancelled ? `Your ${name} got NOPE’d!` : `${name} is about to go off…`;
    detail = r.cancelled ? 'NOPE! them back to make it count.' : 'Unless someone stops it.';
  } else {
    title = r.cancelled ? `${name} was NOPE’d.` : `Someone played ${name}!`;
    detail = r.cancelled ? 'Unless that gets NOPE’d too…' : 'NOPE! it before it goes off.';
  }

  return (
    <div
      role="alertdialog"
      aria-live="assertive"
      aria-label={title}
      className="fixed inset-x-4 bottom-6 z-50 mx-auto max-w-md rounded-2xl bg-ink p-5 text-paper shadow-[5px_6px_0_var(--color-table-ink)]"
    >
      <div className="flex items-start gap-3">
        <p className="flex-1 text-xl font-black [font-stretch:112%]">{title}</p>
        <span className="rounded-full bg-sticker px-3 py-1 text-lg font-black tabular-nums text-ink">
          {remaining ?? 0}s
        </span>
      </div>
      <p className="mt-1 text-mist">{detail}</p>
      {r.canNope && (
        <button type="button" className="btn btn-primary mt-4 w-full text-lg" onClick={() => playNope(r.id)}>
          NOPE!
        </button>
      )}
    </div>
  );
}

// ─── Keep-or-burn and keep-which-cards ───────────────────────────────────────

export function OverflowChoice({ snap }: { snap: GameStateSnapshot }) {
  const pending = snap.you.hand.pendingPowerUp;
  if (!pending) return null;
  const all = [pending, ...snap.you.hand.powerUps];
  return (
    <Modal title="Your power-up tray is full">
      <p className="mb-3 text-ink/75">
        You drew <strong>{cardName(pending.type)}</strong>. Tap a card to burn it; the other five stay.
      </p>
      <ul className="grid gap-2">
        {all.map((c) => (
          <li key={c.id}>
            <button type="button" className="btn btn-paper w-full justify-between text-left" onClick={() => discardPowerUp(c.id)}>
              <span>
                {POWERUP_REGISTRY[c.type].emoji} {cardName(c.type)}
                {c.id === pending.id && <span className="font-semibold"> (new)</span>}
              </span>
              <span className="text-sm font-semibold">Burn</span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export function WhiteChoice({ snap }: { snap: GameStateSnapshot }) {
  const choice = snap.you.hand.pendingWhiteChoice;
  const [keep, setKeep] = useState<string[]>([]);
  if (!choice) return null;
  const toggle = (id: string) =>
    setKeep((k) => (k.includes(id) ? k.filter((x) => x !== id) : k.length < choice.keepCount ? [...k, id] : k));
  return (
    <Modal title="Your hand is full">
      <p className="mb-3 text-ink/75">
        Keep {choice.keepCount} of these {choice.offeredCards.length} cards. The rest are discarded.
      </p>
      <ul className="grid grid-cols-2 gap-3">
        {choice.offeredCards.map((c) => (
          <li key={c.id}>
            <WhiteCard id={c.id} text={c.text} size="sm" selected={keep.includes(c.id)} onSelect={() => toggle(c.id)} />
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="btn btn-primary mt-4 w-full"
        disabled={keep.length === 0}
        onClick={() => {
          resolveWhiteChoice(keep);
          setKeep([]);
        }}
      >
        Keep {keep.length === 1 ? 'this card' : 'these cards'}
      </button>
    </Modal>
  );
}

// ─── Round banners ───────────────────────────────────────────────────────────

export const PLOT_TWISTS: Record<string, string> = {
  LITERAL_INTERPRETATION: 'Plot twist: every answer is read completely literally.',
  WORST_ANSWER_WINS: 'Plot twist: the worst answer wins this round.',
  SUPREME_COURT_DEFENSE: 'Plot twist: defend your answer like it’s a Supreme Court case.',
  ANONYMOUS_SUBMISSIONS: 'Plot twist: no hints about who played what.',
};

export function RoundBanners({ snap }: { snap: GameStateSnapshot }) {
  const role = snap.you.hand.assignedCharacterCard;
  const items: Array<{ key: string; text: string; strong?: boolean }> = [];
  if (snap.activeEventCard) {
    items.push({
      key: 'event',
      text: `${snap.activeEventCard.emoji} ${snap.activeEventCard.name}: ${snap.activeEventCard.description}`,
      strong: true,
    });
  }
  if (snap.rhymeTimeActive) items.push({ key: 'rhyme', text: '🎤 Rhyme Time: answers must rhyme this round.' });
  if (snap.activePlotTwist) items.push({ key: 'twist', text: PLOT_TWISTS[snap.activePlotTwist] ?? 'Plot twist!' });
  if (snap.judgeCharacterCard) {
    items.push({
      key: 'persona',
      text: `${snap.judgeCharacterCard.emoji} The judge is ${snap.judgeCharacterCard.name}: ${snap.judgeCharacterCard.description}`,
    });
  }
  if (role) {
    const secret = role.isSecret || role.roleTarget === 'JUDGE';
    items.push({
      key: 'role',
      text: `${role.emoji} ${secret ? 'Secret role: ' : 'Your role: '}${role.name}. ${role.description}`,
      strong: true,
    });
  }
  if (items.length === 0) return null;
  return (
    <ul className="mx-auto mb-4 max-w-xl space-y-2" aria-label="This round">
      {items.map((i) => (
        <li
          key={i.key}
          className={`rounded-xl px-4 py-2 text-center font-semibold ${i.strong ? 'bg-sticker text-ink' : 'bg-table-deep'}`}
        >
          {i.text}
        </li>
      ))}
    </ul>
  );
}

// ─── Modal ───────────────────────────────────────────────────────────────────

export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose?: () => void;
}) {
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-table-ink/70 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-paper p-5 text-ink shadow-[5px_6px_0_var(--color-table-ink)]">
        <div className="mb-3 flex items-start gap-3">
          <h2 className="flex-1 text-xl font-black [font-stretch:112%]">{title}</h2>
          {onClose && (
            <button type="button" onClick={onClose} className="font-bold underline">
              Cancel
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
