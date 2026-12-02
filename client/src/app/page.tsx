'use client';

// =============================================================================
// Home: the wordmark and a hand already on the table, then two ways in:
// start a room or join one by code. Public rooms are listed below.
// =============================================================================

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PublicRoomSummary } from '@ras/shared';
import { useServerHealth } from '@/hooks/useServerHealth';
import { BlackCard, WhiteCard } from '@/components/cards';
import { ErrorBanner } from '@/components/ui';
import { SERVER_URL, createRoom, normalizeCode, useGame } from '@/lib/game-client';
import { loadName } from '@/lib/session';

const EXIT_MESSAGES = {
  kicked: 'The host removed you from that room.',
  replaced: 'You opened this game somewhere else, so this tab left the room.',
  'room-closed': 'That room has closed. The server may have restarted, or everyone left. Start a new room to keep playing.',
  'server-restarting': 'The game server restarted, so your game ended. Give it a minute, then start a new room.',
} as const;

export default function HomePage() {
  const router = useRouter();
  const health = useServerHealth();
  const snapshot = useGame((s) => s.snapshot);
  const pending = useGame((s) => s.pending);
  const exitReason = useGame((s) => s.exitReason);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [rooms, setRooms] = useState<PublicRoomSummary[] | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => setName(loadName()), []);

  // After "Create room", the server's first snapshot takes us to the new room.
  useEffect(() => {
    if (creating && snapshot) router.push(`/room/${snapshot.roomCode}`);
  }, [creating, snapshot, router]);
  // If creating failed, stop waiting for the redirect.
  const error = useGame((s) => s.error);
  useEffect(() => {
    if (error) setCreating(false);
  }, [error]);

  useEffect(() => {
    if (health.status !== 'online') return;
    let cancelled = false;
    const load = () =>
      fetch(`${SERVER_URL}/api/rooms`)
        .then((r) => r.json())
        .then((d) => !cancelled && setRooms(d.rooms))
        .catch(() => !cancelled && setRooms([]));
    load();
    const id = window.setInterval(load, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [health.status]);

  const trimmedName = name.trim();
  const online = health.status === 'online';

  return (
    <main className="mx-auto max-w-5xl px-5 pb-16 pt-10 sm:px-8 sm:pt-14">
      <ErrorBanner />

      {snapshot && !creating && (
        <p className="mb-6 flex flex-wrap items-center gap-3 rounded-xl bg-table-deep p-4 font-semibold">
          You’re still in room {snapshot.roomCode}.
          <button
            type="button"
            className="btn btn-paper px-4 py-2 text-sm"
            onClick={() => router.push(`/room/${snapshot.roomCode}`)}
          >
            Back to the room
          </button>
        </p>
      )}

      {exitReason && (
        <p className="mb-6 rounded-xl bg-table-deep p-4 font-semibold" role="status">
          {EXIT_MESSAGES[exitReason]}
        </p>
      )}

      {/* ── The wordmark and a hand on the table ───────────────────────── */}
      <div className="grid items-center gap-10 md:grid-cols-[1.15fr_1fr]">
        <h1 className="select-none text-[clamp(2.7rem,9vw,5.6rem)] font-black uppercase leading-[0.86] tracking-tight [font-stretch:125%]">
          Retards
          <br />
          <span className="text-sticker">against</span>
          <br />
          sanity
        </h1>
        <div className="relative mx-auto w-full max-w-sm pb-10 sm:pb-12" aria-hidden="true">
          <BlackCard
            id="home-prompt"
            text="Tonight's entertainment is brought to you by _______."
            pickCount={1}
            size="md"
          />
          <div className="absolute -bottom-2 right-0 w-[58%] sm:-right-6">
            <WhiteCard id="home-answer-2" text="My group chat's worst ideas." size="sm" />
          </div>
        </div>
      </div>

      <p className="mt-8 max-w-xl text-lg text-mist">
        A free party card game for terrible people. Everyone plays on their own phone or laptop.
      </p>

      {/* ── Ways in ────────────────────────────────────────────────────── */}
      <section className="mt-10 rounded-2xl bg-table-deep p-5 sm:p-7" aria-label="Play">
        <label htmlFor="name" className="mb-2 block font-bold">
          Your name
        </label>
        <input
          id="name"
          className="field max-w-sm"
          value={name}
          maxLength={24}
          autoComplete="nickname"
          placeholder="What should everyone call you?"
          onChange={(e) => setName(e.target.value)}
        />

        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <div>
            <h2 className="text-xl font-black [font-stretch:112%]">Start a room</h2>
            <p className="mt-1 text-mist">You’ll host. Pick decks and invite friends from the lobby.</p>
            <button
              type="button"
              className="btn btn-primary mt-4"
              disabled={!trimmedName || !online || pending}
              onClick={() => {
                setCreating(true);
                createRoom(trimmedName);
              }}
            >
              {pending ? 'Creating room…' : 'Create room'}
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              router.push(`/room/${normalizeCode(code)}`);
            }}
          >
            <h2 className="text-xl font-black [font-stretch:112%]">Join a room</h2>
            <p className="mt-1 text-mist">Got a code from a friend? Enter it here.</p>
            <div className="mt-4 flex gap-3">
              <input
                aria-label="Room code"
                className="field max-w-40 text-center text-xl font-black uppercase tracking-[0.2em]"
                value={code}
                maxLength={4}
                placeholder="CODE"
                autoCapitalize="characters"
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
              <button type="submit" className="btn btn-paper" disabled={code.trim().length !== 4}>
                Join
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* ── Public rooms ───────────────────────────────────────────────── */}
      <section className="mt-10" aria-label="Public rooms">
        <h2 className="text-xl font-black [font-stretch:112%]">Open rooms</h2>
        {rooms === null ? (
          <p className="mt-2 text-mist">Looking for rooms…</p>
        ) : rooms.length === 0 ? (
          <p className="mt-2 text-mist">No open rooms right now. Start one and share the code.</p>
        ) : (
          <ul className="mt-3 divide-y divide-table-ink/60 rounded-2xl bg-table-deep">
            {rooms.map((r) => (
              <li key={r.roomCode} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <span className="text-lg font-black tracking-[0.15em]">{r.roomCode}</span>
                <span className="min-w-0 flex-1 truncate text-mist">
                  Hosted by {r.hostName}
                  {r.activeMods.length > 0 && ', with mods'}
                  {r.hasPassword && ', password needed'}
                </span>
                <span className="tabular-nums font-semibold">
                  {r.playerCount}/{r.maxPlayers}
                </span>
                {r.isJoinable ? (
                  <button
                    type="button"
                    className="btn btn-paper px-4 py-2 text-sm"
                    onClick={() => router.push(`/room/${r.roomCode}`)}
                  >
                    Join
                  </button>
                ) : (
                  <span className="text-sm font-semibold text-mist">Playing</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── Server status & credits ────────────────────────────────────── */}
      <footer className="mt-14 space-y-2 text-sm text-mist">
        <p className="flex items-center gap-2">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              online ? 'bg-sticker' : health.status === 'offline' ? 'bg-paper/40' : 'animate-pulse bg-paper'
            }`}
          />
          {health.status === 'online' && 'Game server is up.'}
          {health.status === 'checking' && 'Connecting to the game server…'}
          {health.status === 'waking' &&
            'Waking up the hamster that powers our server. This takes about a minute on the free tier.'}
          {health.status === 'offline' && 'The game server isn’t responding. Try again in a few minutes.'}
        </p>
        <p>
          Card text from{' '}
          <a className="underline" href="https://www.cardsagainsthumanity.com/">
            Cards Against Humanity
          </a>
          , used under{' '}
          <a className="underline" href="https://creativecommons.org/licenses/by-nc-sa/2.0/">
            CC BY-NC-SA 2.0
          </a>
          . Free, non-commercial, and not affiliated with Cards Against Humanity LLC.
        </p>
      </footer>
    </main>
  );
}
