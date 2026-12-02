'use client';

// =============================================================================
// Home: a party flyer. The misprinted wordmark and a hand already dealt, then
// your name tag, then the two ways in, as cards on the table: start a room
// (black) or join one by code (white). Public rooms are listed below.
// =============================================================================

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PublicRoomSummary } from '@ras/shared';
import { useServerHealth } from '@/hooks/useServerHealth';
import { BlackCard, WhiteCard } from '@/components/cards';
import { ErrorBanner, NameTag } from '@/components/ui';
import { SERVER_URL, createRoom, normalizeCode, useGame } from '@/lib/game-client';
import { loadName } from '@/lib/session';

const EXIT_MESSAGES = {
  kicked: 'The host removed you from that room.',
  replaced: 'You opened this game somewhere else, so this tab left the room.',
  'room-closed': 'That room has closed. The server may have restarted, or everyone left. Start a new room to keep playing.',
  'server-restarting': 'The game server restarted, so your game ended. Give it a minute, then start a new room.',
} as const;

/** The hand fanned out on the home page. */
const FAN = [
  { id: 'fan-1', text: 'My group chat’s worst ideas.' },
  { id: 'fan-2', text: 'Aggressively mid vibes.' },
  { id: 'fan-3', text: 'A disappointing birthday party.' },
];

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
    <main className="mx-auto max-w-6xl overflow-x-clip px-5 pb-16 pt-8 sm:px-8 sm:pt-12">
      <ErrorBanner />

      {snapshot && !creating && (
        <p className="panel mb-6 flex flex-wrap items-center gap-3 p-4 font-semibold">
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
        <p className="panel mb-6 p-4 font-semibold" role="status">
          {EXIT_MESSAGES[exitReason]}
        </p>
      )}

      {/* ── The flyer: wordmark and a hand already dealt ───────────────── */}
      <div className="grid items-center gap-x-10 gap-y-8 sm:gap-y-12 lg:grid-cols-[minmax(0,1.3fr)_minmax(21rem,1fr)]">
        <div>
          <h1 className="misprint select-none text-[clamp(3.1rem,12vw,7rem)] lg:text-[clamp(4rem,8.2vw,6.6rem)] font-black uppercase leading-[0.84] tracking-[-0.01em] [font-stretch:125%]">
            Retards
            <br />
            against
            <br />
            sanity
          </h1>
          <p className="mt-7 max-w-md text-lg leading-relaxed text-mist">
            A free party card game for terrible people. Everyone plays on their own phone; one person judges
            each round.
          </p>
        </div>

        <div className="group relative mx-auto h-[15.5rem] w-full max-w-[18rem] sm:h-[21rem] sm:max-w-[24rem]" aria-hidden="true">
          {/* A hand held from below: the cards pivot around a point under the table edge. */}
          {FAN.map((c, i) => (
            <div
              key={c.id}
              className="absolute bottom-2 left-[40%] w-[46%] origin-[50%_230%] transition-transform duration-300 ease-out motion-reduce:transition-none"
              style={{ transform: `rotate(${(i - 1) * 16}deg)` }}
            >
              <div className="transition-transform duration-300 ease-out group-hover:-translate-y-4 motion-reduce:transition-none">
                <WhiteCard id={c.id} text={c.text} size="sm" />
              </div>
            </div>
          ))}
          <div className="absolute left-0 top-0 w-[66%] -rotate-6">
            <BlackCard
              id="home-prompt"
              text="Tonight’s entertainment is brought to you by _______."
              pickCount={1}
              size="md"
            />
          </div>
        </div>
      </div>

      {/* ── Your name tag ──────────────────────────────────────────────── */}
      <section className="mt-14 sm:mt-16" aria-label="Play">
        <NameTag id="name" value={name} onChange={setName} className="mx-auto max-w-sm -rotate-1 sm:mx-0" />
        {!trimmedName && (
          <p className="mt-3 text-center text-mist sm:text-left">Write your name, then pick a way in.</p>
        )}

        {/* ── The two ways in, as cards on the table ─────────────────── */}
        <div className="mt-10 grid gap-8 md:grid-cols-2 md:gap-10">
          <div className="card-shadow ink-grain flex min-h-60 flex-col justify-between rounded-2xl bg-ink p-6 text-paper sm:-rotate-1 sm:p-7">
            <div>
              <h2 className="text-[1.7rem] font-black leading-tight [font-stretch:112%]">Start a room</h2>
              <p className="mt-2 max-w-xs text-paper/70">
                You’ll host: pick the decks and mods, then send friends the code.
              </p>
            </div>
            <div className="mt-6 flex items-end justify-between gap-4">
              <button
                type="button"
                className="btn btn-primary text-lg"
                disabled={!trimmedName || !online || pending}
                onClick={() => {
                  setCreating(true);
                  createRoom(trimmedName);
                }}
              >
                {pending ? 'Creating room…' : 'Create room'}
              </button>
              <span className="text-sm font-black [font-stretch:125%]">RAS</span>
            </div>
          </div>

          <form
            className="card-shadow paper-grain flex min-h-60 flex-col justify-between rounded-2xl bg-paper p-6 text-ink sm:rotate-1 sm:p-7"
            onSubmit={(e) => {
              e.preventDefault();
              router.push(`/room/${normalizeCode(code)}`);
            }}
          >
            <div>
              <h2 className="text-[1.7rem] font-black leading-tight [font-stretch:112%]">Join a room</h2>
              <p className="mt-2 max-w-xs text-ink/65">Got a code from a friend? It’s four letters.</p>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <input
                aria-label="Room code"
                className="w-40 rounded-xl border-[3px] border-ink bg-paper px-3 py-2.5 text-center text-2xl font-black uppercase tracking-[0.25em] text-ink placeholder:text-ink/25"
                value={code}
                maxLength={4}
                placeholder="CODE"
                autoCapitalize="characters"
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
              <button
                type="submit"
                className="btn bg-ink text-paper shadow-[0_4px_0_var(--color-table-ink)]"
                disabled={code.trim().length !== 4}
              >
                Join
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* ── Public rooms ───────────────────────────────────────────────── */}
      <section className="mt-16" aria-label="Public rooms">
        <h2 className="text-2xl font-black [font-stretch:112%]">Open rooms</h2>
        {rooms === null ? (
          <p className="mt-2 text-mist">Looking for rooms…</p>
        ) : rooms.length === 0 ? (
          <p className="mt-2 text-mist">No open rooms right now. Start one and share the code.</p>
        ) : (
          <ul className="panel mt-4 divide-y divide-table-ink/60">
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
      <footer className="mt-16 space-y-2 text-sm text-mist">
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
