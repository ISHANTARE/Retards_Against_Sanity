// =============================================================================
// limits.test.ts — Abuse limits (M9): the token bucket, the sliding window,
// reading the client IP behind a proxy, and the limits enforced on real
// sockets (floods dropped then cut off, rooms per IP, connections per IP).
// =============================================================================

import assert from 'node:assert';
import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { io as ClientSocket, type Socket as ClientSock } from 'socket.io-client';
import { SlidingWindow, TokenBucket, clientIp } from '../src/limits';
import { registerSocketHandlers, __setLimitsForTests } from '../src/socketHandler';

const results: boolean[] = [];
async function test(category: string, name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push(true);
    console.log(`  ✓ [${category}] ${name}`);
  } catch (err: any) {
    results.push(false);
    console.error(`  ✗ [${category}] ${name}`);
    console.error(`    -> ${err?.stack ?? err}`);
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run() {
  console.log('\n============================================================');
  console.log('🚦 RUNNING LIMITS SUITE (M9)');
  console.log('============================================================\n');

  console.log('🪣 Category 1: Building blocks');

  await test('Bucket', 'allows a burst, then refills at the set rate', () => {
    const b = new TokenBucket(3, 2, 0);
    assert.ok(b.take(0) && b.take(0) && b.take(0), 'the burst was refused');
    assert.strictEqual(b.take(0), false, 'a 4th action got through');
    assert.strictEqual(b.take(400), false, '0.8 tokens is not a whole action');
    assert.strictEqual(b.take(600), true, 'refilled after 0.5 s at 2/s');
    assert.ok(b.take(10_000) && b.take(10_000) && b.take(10_000) && !b.take(10_000), 'refill must cap at the burst size');
  });

  await test('Window', 'counts per key over a sliding window', () => {
    const w = new SlidingWindow(2, 1000);
    assert.ok(w.hit('a', 0) && w.hit('a', 100));
    assert.strictEqual(w.hit('a', 200), false);
    assert.strictEqual(w.hit('b', 200), true, 'keys are independent');
    assert.strictEqual(w.hit('a', 1050), true, 'the first hit slid out of the window');
    w.sweep(5000);
    assert.strictEqual(w.hit('a', 5000), true);
  });

  await test('IP', 'reads the configured proxy header, never a spoofable X-Forwarded-For', () => {
    const hs = {
      address: '10.0.0.7',
      headers: { 'true-client-ip': '81.97.145.24', 'x-forwarded-for': '6.6.6.6, 172.71.195.123' },
    };
    assert.strictEqual(clientIp(hs, 'True-Client-IP'), '81.97.145.24');
    assert.strictEqual(clientIp(hs, undefined), '10.0.0.7', 'without a configured header, use the socket address');
    assert.strictEqual(clientIp({ address: '10.0.0.7', headers: {} }, 'true-client-ip'), '10.0.0.7');
  });

  console.log('\n🌐 Category 2: On real sockets');

  const PORT = 3096;
  const httpServer = http.createServer();
  const io = new SocketIOServer(httpServer);
  registerSocketHandlers(io as any);
  await new Promise<void>((r) => httpServer.listen(PORT, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${PORT}`;
  const connect = () =>
    new Promise<ClientSock>((resolve) => {
      const c = ClientSocket(url, { reconnection: false, transports: ['websocket'], forceNew: true });
      c.on('connect', () => resolve(c));
    });

  await test('Flood', 'a flood is dropped with a notice; a burst within the limit is fine', async () => {
    __setLimitsForTests({ socketBurst: 5, socketPerSecond: 1, floodDisconnectAfter: 1000 });
    const s = await connect();
    const errors: string[] = [];
    s.on('ERROR', (e: any) => errors.push(e.code));
    // REQUEST_SYNC outside a room is a harmless no-op, so only the limiter answers.
    for (let i = 0; i < 5; i++) s.emit('REQUEST_SYNC');
    await wait(100);
    assert.deepStrictEqual(errors, [], 'a burst of 5 was limited');
    for (let i = 0; i < 20; i++) s.emit('REQUEST_SYNC');
    await wait(100);
    assert.deepStrictEqual(errors, ['RATE_LIMITED'], `expected one notice, got ${errors.join(',')}`);
    s.disconnect();
  });

  await test('Flood', 'a socket that keeps flooding is disconnected', async () => {
    __setLimitsForTests({ socketBurst: 2, socketPerSecond: 1, floodDisconnectAfter: 10 });
    const s = await connect();
    const gone = new Promise<string>((r) => s.on('disconnect', (reason) => r(reason)));
    for (let i = 0; i < 30; i++) s.emit('REQUEST_SYNC');
    const reason = await Promise.race([gone, wait(1000).then(() => 'still connected')]);
    assert.strictEqual(reason, 'io server disconnect');
  });

  await test('Rooms', 'one IP can only create so many rooms in the window', async () => {
    __setLimitsForTests({ roomsPerIp: 2 });
    const create = async () => {
      const s = await connect();
      const reply: any = await new Promise((r) => {
        s.once('ROOM_CREATED', () => r({ ok: true }));
        s.once('ERROR', (e: any) => r(e));
        s.emit('CREATE_ROOM', { hostPlayerName: 'Host', avatarId: 'a', settings: { selectedDeckIds: ['deck_us'] } });
      });
      s.disconnect();
      return reply;
    };
    assert.ok((await create()).ok);
    assert.ok((await create()).ok);
    const third = await create();
    assert.strictEqual(third.code, 'RATE_LIMITED');
  });

  await test('Connections', 'one IP can only hold so many connections at once', async () => {
    __setLimitsForTests({ connectionsPerIp: 3 });
    await wait(100); // let earlier sockets finish disconnecting
    const held = await Promise.all([connect(), connect(), connect()]);
    const extra = ClientSocket(url, { reconnection: false, transports: ['websocket'], forceNew: true });
    const err: any = await new Promise((r) => extra.once('ERROR', r));
    assert.strictEqual(err.code, 'TOO_MANY_CONNECTIONS');
    // Closing one frees a slot.
    held[0].disconnect();
    await wait(100);
    const again = await connect();
    let refused = false;
    again.once('ERROR', (e: any) => (refused = e.code === 'TOO_MANY_CONNECTIONS'));
    await wait(100);
    assert.strictEqual(refused, false, 'a freed slot was not reused');
    [...held, again, extra].forEach((s) => s.disconnect());
  });

  __setLimitsForTests();
  await new Promise<void>((r) => {
    io.close();
    httpServer.close(() => r());
  });

  const failed = results.filter((r) => !r).length;
  console.log('\n============================================================');
  console.log(`📊 LIMITS SUMMARY: ${results.length - failed} PASSED, ${failed} FAILED (TOTAL: ${results.length})`);
  console.log('============================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
