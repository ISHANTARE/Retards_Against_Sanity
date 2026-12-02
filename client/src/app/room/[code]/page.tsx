'use client';

// =============================================================================
// /room/[code] — the whole game happens here. Rendering is driven entirely by
// the latest STATE_SYNC snapshot; this page only decides whether we're seated,
// reclaiming a seat after a refresh, or still need a name to join.
// =============================================================================

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import type { GameStateSnapshot } from '@ras/shared';
import { ConnectionNotice, ErrorBanner, TimerPill } from '@/components/ui';
import { PrefsControl } from '@/components/PrefsControl';
import { useTableEffects } from '@/hooks/useTableEffects';
import { FxLayer } from '@/components/FxLayer';
import { LobbyView } from '@/components/room/LobbyView';
import { RoundView } from '@/components/room/RoundView';
import { GameOverView } from '@/components/room/GameOverView';
import { enterRoom, joinRoom, leaveRoom, normalizeCode, useGame } from '@/lib/game-client';
import { clearSession, loadName } from '@/lib/session';

type Mode = 'loading' | 'reclaiming' | 'needs-join' | 'in-room';

/** Errors that mean a saved seat can't be reclaimed, so we ask for a name instead. */
const RECLAIM_FAILED = new Set(['INVALID_NAME', 'ROOM_NOT_FOUND', 'GAME_IN_PROGRESS']);

export default function RoomPage() {
  const params = useParams<{ code: string }>();
  const code = normalizeCode(params.code ?? '');
  const router = useRouter();
  const snapshot = useGame((s) => s.snapshot);
  const error = useGame((s) => s.error);
  const exitReason = useGame((s) => s.exitReason);
  const [mode, setMode] = useState<Mode>('loading');
  const seated = snapshot?.roomCode === code;

  // Whenever we're not seated (first visit, refresh, lost state), work out
  // whether to reclaim a saved seat or ask for a name.
  useEffect(() => {
    if (!seated) setMode(enterRoom(code));
  }, [code, seated]);

  useEffect(() => {
    if (mode === 'reclaiming' && error && RECLAIM_FAILED.has(error.code)) {
      clearSession();
      setMode('needs-join');
    }
  }, [mode, error]);

  useEffect(() => {
    if (exitReason) router.replace('/');
  }, [exitReason, router]);

  const leave = () => {
    leaveRoom();
    router.push('/');
  };

  if (snapshot?.roomCode === code) {
    return <RoomScreen snap={snapshot} onLeave={leave} />;
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-md place-items-center px-5">
      <ErrorBanner />
      <ConnectionNotice />
      {mode === 'needs-join' ? (
        <JoinForm code={code} />
      ) : (
        <p className="text-xl font-bold" aria-live="polite">
          Finding your seat in room {code}…
        </p>
      )}
    </main>
  );
}

function RoomScreen({ snap, onLeave }: { snap: GameStateSnapshot; onLeave: () => void }) {
  useTableEffects(snap);
  const inRound = snap.phase !== 'LOBBY' && snap.phase !== 'GAME_OVER';
  return (
    <FxLayer>
      <div className="min-h-dvh">
        <ErrorBanner />
        <ConnectionNotice />
        <header className="sticky top-0 z-30 border-b-2 border-table-ink bg-table/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-3 sm:gap-3 sm:px-8">
            <Link
              href="/"
              className="text-lg font-black uppercase [font-stretch:125%]"
              aria-label="Home"
            >
              RAS
            </Link>
            <span
              className={`font-bold tracking-[0.15em] text-mist ${inRound ? 'hidden sm:inline' : ''}`}
            >
              {snap.roomCode}
            </span>
            {inRound && (
              <span className="whitespace-nowrap font-semibold">
                Round {snap.round} of {snap.totalRounds}
                {(snap.settings.pointsToWin ?? 0) > 0 && (
                  <span className="hidden font-normal text-mist sm:inline">
                    , first to {snap.settings.pointsToWin}
                  </span>
                )}
              </span>
            )}
            <span className="flex-1" />
            <TimerPill endsAt={snap.phaseEndsAt} />
            <PrefsControl />
            <button
              type="button"
              className="font-bold text-mist underline-offset-4 hover:text-paper hover:underline"
              onClick={onLeave}
            >
              Leave
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-6xl px-5 py-6 sm:px-8 sm:py-8">
          {snap.phase === 'LOBBY' && <LobbyView snap={snap} />}
          {inRound && <RoundView snap={snap} />}
          {snap.phase === 'GAME_OVER' && <GameOverView snap={snap} onLeave={onLeave} />}
        </main>
      </div>
    </FxLayer>
  );
}

function JoinForm({ code }: { code: string }) {
  const pending = useGame((s) => s.pending);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const error = useGame((s) => s.error);
  useEffect(() => setName(loadName()), []);

  // Once the server says a password is needed, keep the field on screen.
  const [needsPassword, setNeedsPassword] = useState(false);
  useEffect(() => {
    if (error?.code === 'WRONG_PASSWORD') setNeedsPassword(true);
  }, [error]);
  const missing = error?.code === 'ROOM_NOT_FOUND';

  if (missing) {
    return (
      <div className="text-center">
        <p className="text-2xl font-black [font-stretch:112%]">There’s no room {code}.</p>
        <p className="mt-2 text-mist">
          Check the code with whoever invited you. Rooms close once everyone leaves.
        </p>
        <Link href="/" className="btn btn-paper mt-6">
          Go to the home page
        </Link>
      </div>
    );
  }

  return (
    <form
      className="w-full rounded-2xl bg-table-deep p-6"
      onSubmit={(e) => {
        e.preventDefault();
        joinRoom(code, name.trim(), password);
      }}
    >
      <h1 className="text-3xl font-black [font-stretch:115%]">
        Join room <span className="tracking-[0.12em] text-sticker">{code}</span>
      </h1>
      <label htmlFor="join-name" className="mb-2 mt-5 block font-bold">
        Your name
      </label>
      <input
        id="join-name"
        className="field"
        value={name}
        maxLength={24}
        autoComplete="nickname"
        autoFocus
        onChange={(e) => setName(e.target.value)}
      />
      {needsPassword && (
        <>
          <label htmlFor="join-password" className="mb-2 mt-4 block font-bold">
            Room password
          </label>
          <input
            id="join-password"
            className="field"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </>
      )}
      <button
        type="submit"
        className="btn btn-primary mt-6 w-full text-lg"
        disabled={!name.trim() || pending}
      >
        {pending ? 'Joining…' : 'Join game'}
      </button>
    </form>
  );
}
