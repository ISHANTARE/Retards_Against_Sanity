'use client';

// =============================================================================
// useTableEffects — turns changes between snapshots into sounds (M7) and
// visual effects (M6).
//
// Works for a player's view (GameStateSnapshot) and for the TV (TableSnapshot).
// Effects that come with a server event (a power-up going off) start where
// the event arrives, in game-client.ts; this hook covers the moments you can
// only see by comparing one snapshot with the next.
// =============================================================================

import { useEffect, useRef } from 'react';
import type { GameStateSnapshot, TableSnapshot } from '@ras/shared';
import { useGame } from '@/lib/game-client';
import { emitFx, initMotionPrefs } from '@/lib/fx';
import { initSound, play } from '@/lib/sound';

type View = GameStateSnapshot | TableSnapshot;

const youOf = (v: View) => ('you' in v ? v.you : null);

export function useTableEffects(view: View | null) {
  const prev = useRef<View | null>(null);

  useEffect(() => {
    initSound();
    initMotionPrefs();
  }, []);

  useEffect(() => {
    const p = prev.current;
    prev.current = view;
    if (!view || !p || p.roomCode !== view.roomCode) return;

    const me = youOf(view);
    const phaseChanged = p.phase !== view.phase;
    const newRound = p.round !== view.round;

    // A new prompt lands on the table.
    if (view.phase === 'SUBMISSION' && (phaseChanged || newRound)) {
      play('SFX_CARD_SLAM');
      // The card's slam animation lands ~0.27 s in.
      window.setTimeout(() => emitFx('CARD_SLAM'), 270);
    }
    if (view.activeEventCard && view.activeEventCard.id !== p.activeEventCard?.id) {
      play('SFX_EVENT_FANFARE', 0.35);
      window.setTimeout(() => emitFx('EVENT_CARD_FLIP'), 350);
    }

    // The Final Boss: it's your turn to pick the prompt.
    if (
      me &&
      view.promptChoice?.chooserId === me.playerId &&
      p.promptChoice?.chooserId !== me.playerId
    ) {
      play('UI_YOUR_TURN');
    }

    // Answers flip over one by one.
    if (view.phase === 'DELIBERATION' && phaseChanged) {
      const n = Math.min(view.revealedSubmissions?.length ?? 0, 8);
      for (let i = 0; i < n; i++) play('SFX_CARD_DRAW', i * 0.12);
      if (me?.isJudge) play('UI_YOUR_TURN', n * 0.12 + 0.1);
    }
    if (view.phase === 'DEBATE' && phaseChanged) play('SFX_AIRHORN');

    // The verdict.
    if (view.phase === 'ROUND_RESULTS' && phaseChanged && view.lastRoundResult) {
      const r = view.lastRoundResult;
      play('SFX_GAVEL_SLAM', 0.25);
      emitFx('GAVEL_SLAM');
      if (!me || me.playerId === r.winnerPlayerId) play('SFX_CROWD_CHEER', 0.55);
      if (r.traitor) {
        play('SFX_CHARACTER_STING', 1.2);
        window.setTimeout(() => emitFx('TRAITOR_REVEAL'), 1200);
      }
      if (r.strike) {
        const at = r.traitor ? 2.6 : 1.2;
        play('SFX_PUNISHMENT_BUZZ', at);
        window.setTimeout(
          () => emitFx('PUNISHMENT_STRIKE', { atYou: me?.playerId === r.strike!.playerId }),
          at * 1000,
        );
      }
    }
    if (view.phase === 'GAME_OVER' && phaseChanged) {
      play('SFX_VICTORY_FANFARE');
      emitFx('CONFETTI_BURST');
    }

    // NOPE! windows: an alarm if it's aimed at you; a buzzer whenever a NOPE! lands.
    const r = view.reaction;
    const pr = p.reaction;
    if (r && !pr) {
      const aimedAtYou = 'role' in r && r.role === 'TARGET';
      const tv = !me;
      if (aimedAtYou || tv) play('UI_ALERT');
    }
    if (r && pr && r.cancelled !== pr.cancelled) {
      play('UI_NOPE');
      emitFx('NOPE_SLAM');
    }
  }, [view]);

  useLastSecondsTicks(view);
}

/** Ticks through the last five seconds, but only for whoever is holding things up (and the TV). */
function useLastSecondsTicks(view: View | null) {
  const clockOffset = useGame((s) => s.clockOffset);
  const endsAt = view?.phaseEndsAt ?? null;
  const mustAct = view ? needsToAct(view) : false;

  useEffect(() => {
    if (endsAt === null || !mustAct) return;
    let last = Number.POSITIVE_INFINITY;
    const id = window.setInterval(() => {
      const left = Math.ceil((endsAt - (Date.now() + clockOffset)) / 1000);
      if (left !== last && left >= 1 && left <= 5) play(left === 1 ? 'UI_TICK_LAST' : 'UI_TICK');
      last = left;
    }, 200);
    return () => window.clearInterval(id);
  }, [endsAt, mustAct, clockOffset]);
}

function needsToAct(v: View): boolean {
  const me = youOf(v);
  if (!me) return ['SUBMISSION', 'DELIBERATION', 'PROMPT_CHOICE', 'DEBATE'].includes(v.phase);
  switch (v.phase) {
    case 'SUBMISSION':
      return !me.isJudge && !me.hasSubmitted && !me.isSpectating;
    case 'DELIBERATION':
    case 'DEBATE':
      return me.isJudge;
    case 'PROMPT_CHOICE':
      return v.promptChoice?.chooserId === me.playerId;
    default:
      return false;
  }
}
