// =============================================================================
// events.ts — Table-wide Event Card Registry
//
// Event Cards are drawn alongside the Black Card at ROUND_INIT when
// GameMod.EVENT_CARDS is enabled. They alter rules for the entire table
// for that single round.
// =============================================================================

import { EventCardType } from '../types/cards';

export interface EventCardDefinition {
  type: EventCardType;
  name: string;
  description: string;
  emoji: string;
}

export const EVENT_CARD_REGISTRY: Record<EventCardType, EventCardDefinition> = {
  [EventCardType.COMMUNIST_ROUND]: {
    type: EventCardType.COMMUNIST_ROUND,
    name: 'Communist Round',
    description: 'Everyone passes their entire White Card hand to the next player.',
    emoji: '🚩',
  },
  [EventCardType.DOUBLE_JEOPARDY]: {
    type: EventCardType.DOUBLE_JEOPARDY,
    name: 'Double Jeopardy',
    description: 'Winning this round awards +2 points instead of +1!',
    emoji: '💎',
  },
  [EventCardType.WORST_ANSWER_WINS]: {
    type: EventCardType.WORST_ANSWER_WINS,
    name: 'Opposite Day',
    description: 'The Judge must award the round to the objectively WORST answer.',
    emoji: '🙃',
  },
  [EventCardType.EXTRA_DRAW]: {
    type: EventCardType.EXTRA_DRAW,
    name: 'Supply Drop',
    description: 'All non-judge players draw +2 bonus White Cards for this round.',
    emoji: '📦',
  },
  [EventCardType.RUSH_HOUR]: {
    type: EventCardType.RUSH_HOUR,
    name: 'Rush Hour',
    description: 'Submission timer is halved for this round — play fast!',
    emoji: '⚡',
  },
};
