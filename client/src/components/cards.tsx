'use client';

// =============================================================================
// cards.tsx — The black prompt card and white answer cards.
//
// Cards are physical objects on the table: each one is tilted a little (a
// stable tilt derived from its id, so it doesn't jitter between renders) and
// throws a hard printed shadow.
// =============================================================================

import type { CSSProperties, ReactNode } from 'react';

const BLANK = /_{3,}/g;

/** A stable small tilt (−2.4° … +2.4°) for a card, derived from its id. */
export function tiltFor(id: string, spread = 2.4): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return ((Math.abs(h) % 1000) / 1000) * spread * 2 - spread;
}

/** Strips the trailing full stop from an answer so it reads well inside a prompt. */
const trimAnswer = (t: string) => t.replace(/\.\s*$/, '');

/**
 * Renders prompt text with blanks either shown as lines or filled in with
 * answers. Prompts without a blank (questions) get the answers appended.
 */
function PromptText({ text, answers }: { text: string; answers?: string[] }) {
  const parts = text.split(BLANK);
  const blanks = parts.length - 1;
  const out: ReactNode[] = [];
  parts.forEach((part, i) => {
    out.push(<span key={`t${i}`}>{part}</span>);
    if (i < blanks) {
      const answer = answers?.[i];
      out.push(
        answer ? (
          <span key={`a${i}`} className="text-sticker">
            {trimAnswer(answer)}
          </span>
        ) : (
          <span
            key={`b${i}`}
            className="inline-block w-[4.5em] translate-y-[0.15em] border-b-[3px] border-current"
          >
            <span className="sr-only">blank</span>
          </span>
        ),
      );
    }
  });
  return (
    <>
      {out}
      {blanks === 0 && answers && answers.length > 0 && (
        <span className="mt-3 block text-sticker">{answers.map(trimAnswer).join(' / ')}.</span>
      )}
    </>
  );
}

interface BlackCardProps {
  id: string;
  text: string;
  pickCount: number;
  answers?: string[];
  /** Play the landing animation (once per round). */
  slam?: boolean;
  size?: 'lg' | 'md';
  children?: ReactNode;
}

export function BlackCard({ id, text, pickCount, answers, slam, size = 'lg', children }: BlackCardProps) {
  const tilt = tiltFor(id, 1.6);
  return (
    <div
      className={`card-shadow relative flex flex-col justify-between rounded-2xl bg-ink text-paper ${
        size === 'lg' ? 'min-h-56 w-full max-w-md p-6 sm:min-h-64 sm:p-7' : 'min-h-44 w-full max-w-sm p-5'
      } ${slam ? 'slam' : ''}`}
      style={{ transform: `rotate(${tilt}deg)`, '--tilt': `${tilt}deg` } as CSSProperties}
    >
      <p
        className={`font-bold leading-snug ${size === 'lg' ? 'text-2xl sm:text-[1.7rem]' : 'text-xl'}`}
      >
        <PromptText text={text} answers={answers} />
      </p>
      <div className="mt-6 flex items-end justify-between gap-3 text-sm">
        <span className="font-black [font-stretch:125%]">RAS</span>
        {pickCount > 1 && (
          <span className="rounded-full bg-paper px-2.5 py-1 font-bold text-ink">
            Pick {pickCount}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

interface WhiteCardProps {
  id: string;
  text: string;
  /** Selection order (1-based) when picking several cards; shown on the card. */
  order?: number;
  selected?: boolean;
  onSelect?: () => void;
  disabled?: boolean;
  /** Highlight as the winning card. */
  winner?: boolean;
  size?: 'md' | 'sm';
  label?: string;
}

export function WhiteCard({
  id,
  text,
  order,
  selected,
  onSelect,
  disabled,
  winner,
  size = 'md',
  label,
}: WhiteCardProps) {
  const tilt = tiltFor(id);
  const lifted = selected ? 'translateY(-14px)' : '';
  const body = (
    <>
      <span className={`block text-left font-bold leading-snug ${size === 'md' ? 'text-lg' : 'text-base'}`}>
        {text}
      </span>
      <span className="mt-4 flex items-end justify-between text-xs">
        <span className="font-black text-ink/70 [font-stretch:125%]">RAS</span>
        {order !== undefined && (
          <span className="grid h-7 w-7 place-items-center rounded-full bg-table font-black text-paper">
            {order}
          </span>
        )}
      </span>
    </>
  );
  const className = `card-shadow relative flex flex-col justify-between rounded-xl bg-paper text-ink transition-transform duration-150 motion-reduce:transition-none ${
    size === 'md' ? 'min-h-40 w-full p-4' : 'min-h-32 w-full p-3.5'
  } ${selected ? 'outline-[3px] outline-sticker outline-solid' : ''} ${
    winner ? 'outline-[4px] outline-sticker outline-solid' : ''
  }`;
  const style = { transform: `${lifted} rotate(${tilt}deg)` };

  if (!onSelect) {
    return (
      <div className={className} style={style} aria-label={label}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      className={`${className} cursor-pointer disabled:cursor-not-allowed disabled:opacity-60`}
      style={style}
      onClick={onSelect}
      disabled={disabled}
      aria-pressed={selected}
      aria-label={label ?? text}
    >
      {body}
    </button>
  );
}

/** The yellow sticker slapped on the round's winning card. */
export function WinnerStamp({ name }: { name: string }) {
  return (
    <div
      className="stamp absolute -top-4 -right-3 z-10 rounded-lg bg-sticker px-3 py-1.5 text-center text-ink shadow-[3px_3px_0_var(--color-table-ink)]"
      style={{ transform: 'rotate(-9deg)' }}
    >
      <span className="block text-sm font-black leading-none [font-stretch:115%]">{name}</span>
      <span className="text-xs font-bold">wins the round</span>
    </div>
  );
}
