'use client';

// =============================================================================
// LobbyView — the room code to share, who's here, and (for the host) the
// game settings and deck selection. Vanilla only for now: mods arrive with
// accounts.
// =============================================================================

import { useEffect, useMemo, useState } from 'react';
import type { DeckInfo, GameStateSnapshot } from '@ras/shared';
import { GAME_DEFAULTS, PlayerStatus, RoomVisibility } from '@ras/shared';
import QRCode from 'qrcode';
import { Scoreboard } from '@/components/ui';
import { ModPicker, PointsToWin } from '@/components/room/ModPicker';
import { SERVER_URL, startGame, updateSettings } from '@/lib/game-client';

const ROUND_OPTIONS = [3, 5, 8, 10, 15, 20];
const TIMER_OPTIONS = [30, 45, 60, 90];
const HAND_OPTIONS = [5, 7, 10];
const DEFAULT_DECK = 'deck_us';

export function LobbyView({ snap }: { snap: GameStateSnapshot }) {
  const isHost = snap.you.isHost;
  const connected = snap.players.filter((p) => p.status !== PlayerStatus.DISCONNECTED).length;
  const missing = Math.max(0, GAME_DEFAULTS.MIN_PLAYERS - connected);
  const host = snap.players.find((p) => p.id === snap.hostPlayerId);
  const hostOffline = host?.status === PlayerStatus.DISCONNECTED;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-6">
        <InvitePanel code={snap.roomCode} />
        <SettingsPanel snap={snap} editable={isHost} />
      </div>

      <div className="space-y-4">
        <Scoreboard snap={snap} />
        {isHost ? (
          <div>
            <button
              type="button"
              className="btn btn-primary w-full text-lg"
              disabled={missing > 0}
              onClick={startGame}
            >
              Start game
            </button>
            {missing > 0 && (
              <p className="mt-2 text-center text-mist">
                Waiting for {missing} more {missing === 1 ? 'player' : 'players'} (3 needed).
              </p>
            )}
          </div>
        ) : hostOffline ? (
          <p className="text-center text-mist" aria-live="polite">
            The host lost their connection. If they’re not back within{' '}
            {GAME_DEFAULTS.HOST_RECONNECT_GRACE_SECONDS} seconds, someone else becomes host.
          </p>
        ) : (
          <p className="text-center text-mist">Waiting for the host to start the game.</p>
        )}
      </div>
    </div>
  );
}

function InvitePanel({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    // Scanning this opens the join page for the room.
    QRCode.toDataURL(`${window.location.origin}/room/${code}`, { margin: 1, width: 176 })
      .then(setQr)
      .catch(() => setQr(null));
  }, [code]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/room/${code}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section
      className="flex flex-wrap items-center justify-between gap-5 rounded-2xl bg-table-deep p-5 sm:p-6"
      aria-label="Invite players"
    >
      <div>
        <p className="font-semibold text-mist">Room code</p>
        <p className="mt-1 text-[clamp(3rem,14vw,5.5rem)] font-black leading-none tracking-[0.12em] text-sticker [font-stretch:125%]">
          {code}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-paper" onClick={copy}>
            {copied ? 'Link copied' : 'Copy invite link'}
          </button>
          <span className="text-mist">Or scan the code with a phone camera.</span>
        </div>
        <p className="mt-3 text-mist">
          Playing in one room?{' '}
          <a
            href={`/tv/${code}`}
            target="_blank"
            rel="noopener"
            className="font-bold text-paper underline underline-offset-4"
          >
            Open the TV screen
          </a>{' '}
          on a laptop or smart TV everyone can see.
        </p>
      </div>
      {qr && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={qr}
          alt={`QR code that opens room ${code}`}
          width={132}
          height={132}
          className="rounded-lg bg-paper p-1.5"
        />
      )}
    </section>
  );
}

function SettingsPanel({ snap, editable }: { snap: GameStateSnapshot; editable: boolean }) {
  const s = snap.settings;
  return (
    <section className="rounded-2xl bg-table-deep p-5 sm:p-6" aria-label="Game settings">
      <h2 className="text-xl font-black [font-stretch:112%]">Game settings</h2>
      {!editable && <p className="mt-1 text-mist">Only the host can change these.</p>}

      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Choice
          label="Rounds"
          value={s.maxRounds}
          options={ROUND_OPTIONS}
          disabled={!editable}
          onChange={(v) => updateSettings({ maxRounds: v })}
        />
        <Choice
          label="Seconds to answer"
          value={s.turnTimerSeconds}
          options={TIMER_OPTIONS}
          disabled={!editable}
          onChange={(v) => updateSettings({ turnTimerSeconds: v })}
        />
        <Choice
          label="Cards in hand"
          value={s.handSize}
          options={HAND_OPTIONS}
          disabled={!editable}
          onChange={(v) => updateSettings({ handSize: v })}
        />
        <PointsToWin value={s.pointsToWin ?? 0} editable={editable} />
      </div>

      <fieldset className="mt-5" disabled={!editable}>
        <legend className="mb-2 font-bold">Who can find this room</legend>
        <div className="flex flex-wrap gap-2">
          {[
            { value: RoomVisibility.PUBLIC, label: 'Listed on the home page' },
            { value: RoomVisibility.PRIVATE, label: 'Only people with the code' },
          ].map((o) => (
            <label
              key={o.value}
              className={`cursor-pointer rounded-lg px-3 py-2 font-semibold ${
                s.visibility === o.value ? 'bg-paper text-ink' : 'bg-table text-paper'
              }`}
            >
              <input
                type="radio"
                name="visibility"
                className="sr-only"
                checked={s.visibility === o.value}
                onChange={() => updateSettings({ visibility: o.value })}
              />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>

      <DeckPicker selected={s.selectedDeckIds} editable={editable} />

      <ModPicker snap={snap} editable={editable} />

      {editable && <PasswordField hasPassword={s.hasPassword} />}
    </section>
  );
}

function Choice({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  options: number[];
  disabled: boolean;
  onChange: (v: number) => void;
}) {
  const id = `setting-${label.replace(/\s+/g, '-').toLowerCase()}`;
  const all = options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-bold">
        {label}
      </label>
      <select
        id={id}
        className="field disabled:opacity-70"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {all.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Chosen decks first, then the biggest sets (base games before mini packs). */
function sortDecks(decks: DeckInfo[], chosen: Set<string>): DeckInfo[] {
  const size = (d: DeckInfo) => d.blackCardCount + d.whiteCardCount;
  return [...decks].sort(
    (a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)) || size(b) - size(a),
  );
}

function DeckPicker({ selected, editable }: { selected: string[]; editable: boolean }) {
  const [decks, setDecks] = useState<DeckInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const chosen = useMemo(() => new Set(selected.length > 0 ? selected : [DEFAULT_DECK]), [selected]);

  useEffect(() => {
    fetch(`${SERVER_URL}/api/decks`)
      .then((r) => r.json())
      .then((d) => setDecks(d.decks))
      .catch(() => setFailed(true));
  }, []);

  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    if (next.size === 0) return; // at least one deck
    updateSettings({ selectedDeckIds: [...next] });
  };

  const totals = decks
    ? decks
        .filter((d) => chosen.has(d.id))
        .reduce((t, d) => ({ b: t.b + d.blackCardCount, w: t.w + d.whiteCardCount }), { b: 0, w: 0 })
    : null;

  return (
    <fieldset className="mt-6" disabled={!editable}>
      <legend className="font-bold">Decks</legend>
      <p className="mt-1 text-mist">
        {totals
          ? `${chosen.size} ${chosen.size === 1 ? 'deck' : 'decks'}: ${totals.b} prompts and ${totals.w} answers.`
          : failed
            ? 'Couldn’t load the deck list.'
            : 'Loading decks…'}
      </p>
      {decks && (
        <ul className="mt-3 grid max-h-72 gap-1 overflow-y-auto rounded-xl bg-table p-2 sm:grid-cols-2">
          {sortDecks(decks, chosen).map((d) => (
            <li key={d.id}>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-table-deep">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--color-sticker)]"
                  checked={chosen.has(d.id)}
                  onChange={() => toggle(d.id)}
                />
                <span className="min-w-0 flex-1 truncate font-semibold">{d.name}</span>
                <span className="text-sm tabular-nums text-mist">{d.blackCardCount + d.whiteCardCount}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

/** Host: lock the room with a password (players are asked for it when joining). */
function PasswordField({ hasPassword }: { hasPassword: boolean }) {
  const [value, setValue] = useState('');
  return (
    <form
      className="mt-6"
      onSubmit={(e) => {
        e.preventDefault();
        updateSettings({ password: value.trim() });
        setValue('');
      }}
    >
      <label htmlFor="room-password" className="mb-1.5 block font-bold">
        Room password
      </label>
      <p className="mb-2 text-sm text-mist">
        {hasPassword ? 'This room has a password.' : 'Anyone with the code can join.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          id="room-password"
          className="field max-w-xs"
          type="password"
          value={value}
          maxLength={64}
          placeholder={hasPassword ? 'New password' : 'Set a password'}
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="submit" className="btn btn-paper" disabled={!value.trim()}>
          {hasPassword ? 'Change password' : 'Set password'}
        </button>
        {hasPassword && (
          <button type="button" className="btn btn-quiet" onClick={() => updateSettings({ password: '' })}>
            Remove password
          </button>
        )}
      </div>
    </form>
  );
}
