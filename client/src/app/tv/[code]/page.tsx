'use client';

// =============================================================================
// /tv/[code] — the TV / host screen (M8). Put it on a big screen everyone can
// see: it shows the public table (the prompt, the answers as they're revealed,
// the scores, the winner) and never anything secret. Players use their own
// phones for their hands. It isn't a seat: it never plays and isn't counted.
// =============================================================================

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import QRCode from 'qrcode';
import type { TableSnapshot } from '@ras/shared';
import { GAME_DEFAULTS, MOD_REGISTRY, POWERUP_REGISTRY, PlayerStatus } from '@ras/shared';
import { motion } from 'motion/react';
import { BangerStamp, BlackCard, WhiteCard, WinnerStamp, tiltFor } from '@/components/cards';
import { ConnectionNotice, TimerPill } from '@/components/ui';
import { PrefsControl } from '@/components/PrefsControl';
import { useTableEffects } from '@/hooks/useTableEffects';
import { FxLayer, Spotlight } from '@/components/FxLayer';
import { startAudio, useSound } from '@/lib/sound';
import { PLOT_TWISTS } from '@/components/room/ModsInPlay';
import { enterScreen, leaveScreen, normalizeCode, useGame } from '@/lib/game-client';
import { useCountdown } from '@/hooks/useCountdown';

const nameOf = (t: TableSnapshot, id: string | null | undefined) =>
  t.players.find((p) => p.id === id)?.name ?? 'Someone';

export default function TvPage() {
  const params = useParams<{ code: string }>();
  const code = normalizeCode(params.code ?? '');
  const table = useGame((s) => s.table);
  const error = useGame((s) => s.error);
  const exitReason = useGame((s) => s.exitReason);
  const [password, setPassword] = useState('');

  useEffect(() => {
    enterScreen(code);
    return () => leaveScreen();
  }, [code]);

  if (table?.roomCode === code) return <TvTable table={table} />;

  let body: React.ReactNode = (
    <p className="text-2xl font-bold" aria-live="polite">
      Connecting the TV to room {code}…
    </p>
  );
  if (exitReason) {
    body = (
      <Message
        title={
          exitReason === 'server-restarting'
            ? 'The game server is restarting.'
            : 'This room has closed.'
        }
      >
        Start a new room on a phone, then open its TV screen again.
      </Message>
    );
  } else if (error?.code === 'ROOM_NOT_FOUND') {
    body = (
      <Message title={`There’s no room ${code}.`}>Check the code on the host’s phone.</Message>
    );
  } else if (error?.code === 'WRONG_PASSWORD') {
    body = (
      <form
        className="w-full max-w-md panel p-6"
        onSubmit={(e) => {
          e.preventDefault();
          enterScreen(code, password);
        }}
      >
        <h1 className="text-3xl font-black [font-stretch:115%]">
          Room <span className="tracking-[0.12em] text-sticker">{code}</span> has a password
        </h1>
        <label htmlFor="tv-password" className="mb-2 mt-5 block font-bold">
          Room password
        </label>
        <input
          id="tv-password"
          className="field"
          type="password"
          value={password}
          autoFocus
          onChange={(e) => setPassword(e.target.value)}
        />
        <button type="submit" className="btn btn-primary mt-6 w-full text-lg" disabled={!password}>
          Show the table
        </button>
      </form>
    );
  }

  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <ConnectionNotice />
      {body}
    </main>
  );
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="text-center">
      <p className="text-3xl font-black [font-stretch:112%]">{title}</p>
      <p className="mt-2 text-lg text-mist">{children}</p>
      <Link href="/" className="btn btn-paper mt-6">
        Go to the home page
      </Link>
    </div>
  );
}

function TvTable({ table }: { table: TableSnapshot }) {
  useTableEffects(table);
  const unlocked = useSound((s) => s.unlocked);
  const inRound = table.phase !== 'LOBBY' && table.phase !== 'GAME_OVER';
  return (
    <FxLayer>
      <div className="flex min-h-dvh flex-col">
        <ConnectionNotice />
        <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b-2 border-table-ink bg-table-deep px-6 py-4 sm:px-10">
          <span className="misprint text-xl font-black uppercase [font-stretch:125%] sm:text-2xl">
            Retards Against Sanity
          </span>
          <span className="text-xl font-bold tracking-[0.15em] text-mist">{table.roomCode}</span>
          {inRound && (
            <span className="text-xl font-semibold">
              Round {table.round} of {table.totalRounds}
              {(table.settings.pointsToWin ?? 0) > 0 && (
                <span className="font-normal text-mist">
                  , first to {table.settings.pointsToWin}
                </span>
              )}
            </span>
          )}
          <span className="flex-1" />
          <TimerPill endsAt={table.phaseEndsAt} />
          {unlocked ? (
            <PrefsControl big />
          ) : (
            // Browsers keep a page silent until someone taps it once.
            <button type="button" className="btn btn-primary" onClick={() => startAudio()}>
              🔊 Turn on sound
            </button>
          )}
        </header>

        <main className="flex-1 px-6 py-8 sm:px-10">
          {table.phase === 'LOBBY' && <TvLobby table={table} />}
          {inRound && <TvRound table={table} />}
          {table.phase === 'GAME_OVER' && <TvGameOver table={table} />}
        </main>

        <TvReaction table={table} />
      </div>
    </FxLayer>
  );
}

// ─── Lobby ───────────────────────────────────────────────────────────────────

function TvLobby({ table }: { table: TableSnapshot }) {
  const [qr, setQr] = useState<string | null>(null);
  const [joinUrl, setJoinUrl] = useState('');
  useEffect(() => {
    const url = `${window.location.origin}/room/${table.roomCode}`;
    setJoinUrl(url.replace(/^https?:\/\//, ''));
    QRCode.toDataURL(url, { margin: 1, width: 320 })
      .then(setQr)
      .catch(() => setQr(null));
  }, [table.roomCode]);

  const connected = table.players.filter((p) => p.status === PlayerStatus.CONNECTED).length;
  const missing = Math.max(0, GAME_DEFAULTS.MIN_PLAYERS - connected);
  const host = nameOf(table, table.hostPlayerId);
  const mods = table.settings.activeMods.map((m) => MOD_REGISTRY[m]).filter(Boolean);

  return (
    <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[1.1fr_1fr]">
      <section aria-label="How to join" className="rounded-3xl bg-table-deep p-8">
        <p className="text-2xl font-bold text-mist">Join on your phone</p>
        <p className="mt-2 text-[clamp(4rem,12vw,9rem)] font-black leading-none tracking-[0.12em] text-sticker [font-stretch:125%]">
          {table.roomCode}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-8">
          {qr && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qr}
              alt={`QR code that opens room ${table.roomCode}`}
              width={220}
              height={220}
              className="rounded-xl bg-paper p-2"
            />
          )}
          <p className="text-xl">
            Scan the code, or go to
            <br />
            <span className="font-black">{joinUrl}</span>
          </p>
        </div>
      </section>

      <section aria-label="Players" className="flex flex-col">
        <h2 className="text-3xl font-black [font-stretch:112%]">
          Players <span className="text-mist">{table.players.length}</span>
        </h2>
        <ul className="mt-5 flex flex-wrap gap-3">
          {table.players.map((p) => (
            <li
              key={p.id}
              className={`nametag min-w-44 ${p.status === PlayerStatus.DISCONNECTED ? 'opacity-50' : ''}`}
              style={{ transform: `rotate(${tiltFor(p.id, 2.5)}deg)` }}
            >
              <span className="nametag-band px-4 py-1 text-sm">Hello, my name is</span>
              <span className="marker block px-5 pb-3 pt-2 text-3xl">
                {p.name}
                {p.isHost && <span className="ml-2 font-sans text-base font-bold text-pop">host</span>}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-8 text-2xl font-bold">
          {missing > 0
            ? `Waiting for ${missing} more player${missing === 1 ? '' : 's'} (${GAME_DEFAULTS.MIN_PLAYERS} needed).`
            : `Waiting for ${host} to start the game.`}
        </p>
        {mods.length > 0 && (
          <div className="mt-8">
            <p className="text-lg font-bold text-mist">Mods in play</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {mods.map((m) => (
                <li
                  key={m.mod}
                  className="rounded-full bg-table-deep px-4 py-1.5 text-lg font-semibold"
                >
                  {m.emoji} {m.name}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}

// ─── A round ─────────────────────────────────────────────────────────────────

function TvRound({ table }: { table: TableSnapshot }) {
  const result = table.lastRoundResult;
  const focus = table.debate?.submissionId ?? null;
  const answers = result
    ? result.winningSubmission.whiteCards.map((c) => c.text)
    : focus
      ? table.revealedSubmissions
          ?.find((s) => s.submissionId === focus)
          ?.whiteCards.map((c) => c.text)
      : undefined;
  const black = table.blackCard;
  const streak = result
    ? (table.players.find((p) => p.id === result.winnerPlayerId)?.winStreak ?? 0)
    : 0;

  return (
    <div className="mx-auto grid max-w-[110rem] gap-10 xl:grid-cols-[1fr_24rem]">
      <Spotlight on={table.phase === 'DELIBERATION' || table.phase === 'DEBATE'} />
      <div className="min-w-0">
        <TvBanners table={table} />
        {table.phase === 'PROMPT_CHOICE' && table.promptChoice ? (
          <TvPromptChoice table={table} />
        ) : (
          black && (
            <>
              <div className="flex justify-center pb-6 pt-2">
                <BlackCard
                  key={`black-${table.round}`}
                  id={black.id}
                  text={black.text}
                  pickCount={black.pickCount}
                  answers={answers}
                  size="xl"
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
              <TvPhase table={table} />
            </>
          )
        )}
      </div>
      <TvScoreboard table={table} />
    </div>
  );
}

function TvPhase({ table }: { table: TableSnapshot }) {
  const judge = nameOf(table, table.judgePlayerId);
  const answering = table.players.filter(
    (p) => p.id !== table.judgePlayerId && p.status === PlayerStatus.CONNECTED && !p.isEliminated,
  );
  const submitted = new Set(table.submittedPlayerIds);

  switch (table.phase) {
    case 'SUBMISSION':
      return (
        <>
          <Headline title={`${judge} is the judge.`}>
            {submitted.size} of {answering.length} answers in.
          </Headline>
          <ul className="mt-6 flex flex-wrap justify-center gap-3" aria-label="Who has answered">
            {answering.map((p) => (
              <li
                key={p.id}
                className={`rounded-xl px-5 py-2.5 text-xl font-black ${
                  submitted.has(p.id) ? 'bg-paper text-ink' : 'bg-table-deep text-mist'
                }`}
              >
                {submitted.has(p.id) ? '✓ ' : ''}
                <span className="marker">{p.name}</span>
              </li>
            ))}
          </ul>
        </>
      );
    case 'INTERCEPTION':
      return <Headline title="All answers are in.">Shuffling them for {judge}…</Headline>;
    case 'DELIBERATION':
      return (
        <>
          <Headline title={`${judge} is reading the answers.`}>
            {table.defenseFinalistIds
              ? 'Two finalists: their authors make their case.'
              : 'Who wrote what? Nobody knows.'}
          </Headline>
          <Answers table={table} highlight={table.defenseFinalistIds ?? []} />
        </>
      );
    case 'DEBATE':
      return (
        <>
          <Headline title="Unhinged Debate!">
            {judge} picked the answer up top. Argue against it, then {judge} keeps it or switches.
          </Headline>
          <Answers table={table} highlight={table.debate ? [table.debate.submissionId] : []} />
        </>
      );
    case 'VERDICT_AND_VETO':
      return table.vetoWindow ? (
        <Headline title="The People’s Court is in session.">
          {table.vetoWindow.votesCast} of {table.vetoWindow.requiredVotes} votes needed to overrule{' '}
          {judge}.
        </Headline>
      ) : (
        <Headline title={`${judge} has picked.`}>Any objections?</Headline>
      );
    case 'SCORE_AND_DECAY':
      return <Headline title={`${judge} has picked.`}>Counting the points…</Headline>;
    case 'ROUND_RESULTS': {
      const r = table.lastRoundResult;
      const streak = r ? (table.players.find((p) => p.id === r.winnerPlayerId)?.winStreak ?? 0) : 0;
      return (
        <>
          <Headline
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
            {table.round >= table.totalRounds ? 'That was the last round.' : 'Next round starting…'}
          </Headline>
          {r && streak >= 2 && (
            <p className="mt-3 text-center text-2xl font-black text-sticker">
              🔥 {r.winnerName} has won {streak} in a row.
            </p>
          )}
          {r?.traitor && (
            <p className="mx-auto mt-4 max-w-2xl panel px-6 py-3 text-center text-2xl font-semibold">
              🕵️ The Traitor was {r.traitor.playerName}.{' '}
              {r.traitor.caught ? 'Caught! −1 point.' : 'They got away with it: +1 point.'}
            </p>
          )}
          {r?.strike && (
            <p className="mx-auto mt-4 max-w-2xl rounded-2xl bg-paper px-6 py-3 text-center text-2xl font-black text-ink">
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

function Headline({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="text-center" aria-live="polite">
      <p className="text-4xl font-black [font-stretch:112%]">{title}</p>
      <p className="mt-2 text-2xl text-mist">{children}</p>
    </div>
  );
}

/** The revealed answers, anonymous, in reveal order. */
function Answers({ table, highlight }: { table: TableSnapshot; highlight: string[] }) {
  const subs = table.revealedSubmissions ?? [];
  if (subs.length === 0) return null;
  return (
    <ul className="mt-8 grid gap-6 sm:grid-cols-2 2xl:grid-cols-3" aria-label="Answers">
      {subs.map((s, i) => (
        <motion.li
          key={s.submissionId}
          initial={{ opacity: 0, rotateY: -90 }}
          animate={{
            opacity: highlight.length > 0 && !highlight.includes(s.submissionId) ? 0.4 : 1,
            rotateY: 0,
          }}
          transition={{ delay: Math.min(i, 8) * 0.12, duration: 0.35, ease: 'easeOut' }}
          style={{ transformPerspective: 900 }}
          className="space-y-2"
        >
          {s.whiteCards.map((c) => (
            <WhiteCard
              key={c.id}
              id={c.id}
              text={c.text}
              winner={highlight.includes(s.submissionId)}
            />
          ))}
        </motion.li>
      ))}
    </ul>
  );
}

function TvPromptChoice({ table }: { table: TableSnapshot }) {
  const pc = table.promptChoice!;
  return (
    <>
      <Headline title={`${nameOf(table, pc.chooserId)} is picking the next prompt.`}>
        The Final Boss: one round to take down {nameOf(table, table.finalBoss?.bossId)}.
      </Headline>
      <ul className="mt-8 grid gap-6 lg:grid-cols-3">
        {pc.options.map((b) => (
          <li key={b.id} className="flex justify-center">
            <BlackCard id={b.id} text={b.text} pickCount={b.pickCount} size="md" />
          </li>
        ))}
      </ul>
    </>
  );
}

function TvBanners({ table }: { table: TableSnapshot }) {
  const items: string[] = [];
  if (table.activeEventCard) {
    const e = table.activeEventCard;
    items.push(`${e.emoji} ${e.name}: ${e.description}`);
  }
  if (table.rhymeTimeActive) items.push('🎤 Rhyme Time: answers must rhyme this round.');
  if (table.activePlotTwist) items.push(PLOT_TWISTS[table.activePlotTwist] ?? 'Plot twist!');
  if (table.judgeCharacterCard) {
    const c = table.judgeCharacterCard;
    items.push(`${c.emoji} The judge is ${c.name}: ${c.description}`);
  }
  if (items.length === 0) return null;
  return (
    <ul className="mx-auto mb-6 max-w-3xl space-y-2">
      {items.map((t) => (
        <li
          key={t}
          className="rounded-2xl bg-sticker px-6 py-3 text-center text-xl font-bold text-ink"
        >
          {t}
        </li>
      ))}
    </ul>
  );
}

function TvScoreboard({ table }: { table: TableSnapshot }) {
  const players = [...table.players].sort((a, b) => b.score - a.score);
  return (
    <section aria-label="Scores" className="self-start rounded-3xl bg-table-deep p-6">
      <h2 className="mb-4 text-2xl font-black [font-stretch:112%]">Scores</h2>
      <ul className="space-y-2">
        {players.map((p) => (
          <li
            key={p.id}
            className={`flex items-center gap-3 text-xl ${p.status === PlayerStatus.DISCONNECTED ? 'opacity-50' : ''}`}
          >
            <span className="marker min-w-0 flex-1 truncate text-2xl">
              {p.name}
              {p.hasCone && <span title="Wearing the Cone of Shame"> 📣</span>}
            </span>
            {p.id === table.judgePlayerId && (
              <span className="rounded-full bg-sticker px-2.5 py-0.5 text-sm font-black text-ink">
                Judge
              </span>
            )}
            {p.id === table.finalBoss?.bossId && (
              <span className="rounded-full bg-paper px-2.5 py-0.5 text-sm font-black text-ink">
                👑 Boss
              </span>
            )}
            {p.winStreak >= 2 && (
              <span className="font-black text-sticker" title={`${p.winStreak} wins in a row`}>
                🔥{p.winStreak}
              </span>
            )}
            {p.strikes > 0 && (
              <span className="font-black text-sticker">{'✕'.repeat(p.strikes)}</span>
            )}
            {p.isEliminated && <span className="text-sm font-bold text-mist">Out</span>}
            <span className="w-10 text-right text-3xl font-black tabular-nums">{p.score}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ─── Game over ───────────────────────────────────────────────────────────────

function TvGameOver({ table }: { table: TableSnapshot }) {
  const scores = table.finalScores?.finalScores ?? [];
  const top = scores[0]?.score ?? 0;
  const winners = scores.filter((s) => s.score === top);
  return (
    <div className="mx-auto max-w-4xl text-center">
      <p className="text-3xl font-semibold text-mist">Game over</p>
      <h1 className="misprint mt-3 text-[clamp(3.5rem,10vw,8rem)] font-black leading-[0.95] [font-stretch:125%]">
        {winners.length > 1 ? 'It’s a tie' : `${winners[0]?.playerName ?? 'Nobody'} wins`}
      </h1>
      {winners.length > 1 && (
        <p className="mt-3 text-3xl font-bold">{winners.map((w) => w.playerName).join(' and ')}</p>
      )}
      <ol className="mx-auto mt-10 max-w-2xl space-y-3 text-left">
        {scores.map((s, i) => (
          <li
            key={s.playerId}
            className={`flex items-center gap-5 rounded-2xl px-6 py-4 text-2xl ${
              s.score === top ? 'bg-paper text-ink' : 'bg-table-deep'
            }`}
          >
            <span className="w-8 font-black tabular-nums">{i + 1}</span>
            <span className="flex-1 truncate font-bold">{s.playerName}</span>
            <span className="text-4xl font-black tabular-nums">{s.score}</span>
          </li>
        ))}
      </ol>
      <p className="mt-8 text-xl text-mist">The host can start another game from their phone.</p>
    </div>
  );
}

// ─── Public NOPE! windows ────────────────────────────────────────────────────

function TvReaction({ table }: { table: TableSnapshot }) {
  const r = table.reaction;
  const remaining = useCountdown(r?.endsAt ?? null);
  if (!r) return null;
  const name = POWERUP_REGISTRY[r.powerUpType].name;
  return (
    <div
      role="status"
      aria-live="assertive"
      className="fixed inset-x-6 bottom-8 z-50 mx-auto flex max-w-3xl items-center gap-6 rounded-3xl bg-ink p-6 text-paper shadow-[6px_7px_0_var(--color-table-ink)]"
    >
      <div className="flex-1">
        <p className="text-3xl font-black [font-stretch:112%]">
          {r.cancelled ? `${name} was NOPE’d.` : `Someone played ${name}!`}
        </p>
        <p className="mt-1 text-xl text-mist">
          {r.cancelled ? 'Unless that gets NOPE’d too…' : 'Got a NOPE!? Play it on your phone.'}
        </p>
      </div>
      <span className="rounded-full bg-sticker px-4 py-2 text-3xl font-black tabular-nums text-ink">
        {remaining ?? 0}s
      </span>
    </div>
  );
}
