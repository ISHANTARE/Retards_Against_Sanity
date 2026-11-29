'use client';

import { useServerHealth } from '@/hooks/useServerHealth';

export default function HomePage() {
  const health = useServerHealth();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 py-12">
      {/* ── Title ────────────────────────────────────────────────────────── */}
      <h1 className="text-5xl sm:text-7xl font-black tracking-tighter text-center leading-none select-none">
        RETARDS
        <br />
        <span className="text-zinc-500">AGAINST</span>
        <br />
        SANITY
      </h1>

      <p className="mt-4 text-lg text-zinc-500 text-center max-w-md">
        A chaotic, animation-rich multiplayer party card game.
      </p>

      {/* ── Action Buttons (placeholders — wired in Phase 5+) ────────── */}
      <div className="mt-12 flex flex-col sm:flex-row gap-4">
        <button
          disabled
          className="px-8 py-3 bg-white text-zinc-950 font-bold rounded-lg
                     hover:bg-zinc-200 transition-colors
                     disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Create Room
        </button>
        <button
          disabled
          className="px-8 py-3 border border-zinc-700 text-zinc-300 font-bold
                     rounded-lg hover:border-zinc-500 transition-colors
                     disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Join Room
        </button>
      </div>

      {/* ── Server Health Indicator ──────────────────────────────────── */}
      <div className="mt-16 flex items-center gap-2.5 text-sm">
        <div
          className={`h-2 w-2 rounded-full ${
            health.status === 'online'
              ? 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.6)]'
              : health.status === 'waking'
                ? 'bg-amber-500 animate-pulse'
                : health.status === 'checking'
                  ? 'bg-zinc-600 animate-pulse'
                  : 'bg-red-500'
          }`}
        />
        <span className="text-zinc-500">
          {health.status === 'online' &&
            `Server online · ${health.activeRooms ?? 0} active room${(health.activeRooms ?? 0) === 1 ? '' : 's'} · v${health.version}`}
          {health.status === 'waking' &&
            'Waking up the hamster powering our server...'}
          {health.status === 'checking' && 'Connecting to game server...'}
          {health.status === 'offline' && 'Server offline — try again later'}
        </span>
      </div>
    </main>
  );
}
