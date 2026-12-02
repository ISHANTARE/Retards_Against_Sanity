// =============================================================================
// limits.ts — Abuse limits (M9).
//
//   • Per socket: a token bucket. A burst of actions is fine; a flood is
//     dropped, and a socket that keeps flooding is disconnected.
//   • Per IP: how many rooms can be created in a window, and how many
//     connections can be open at once. Households and classrooms share an IP,
//     so these are generous: they stop scripts, not parties.
//
// Behind a proxy the socket address is the proxy's, so the real client IP is
// read from CLIENT_IP_HEADER when it's set (on Render, `true-client-ip`, set
// by Cloudflare). X-Forwarded-For isn't trusted: its first entry is whatever
// the client sent.
// =============================================================================

export interface Limits {
  /** Actions a socket may send at once (bucket size). */
  socketBurst: number;
  /** Actions a socket may send per second, sustained (refill rate). */
  socketPerSecond: number;
  /** Dropped actions within `floodWindowMs` that get a socket disconnected. */
  floodDisconnectAfter: number;
  floodWindowMs: number;
  /** Rooms one IP may create per `roomWindowMs`. */
  roomsPerIp: number;
  roomWindowMs: number;
  /** Open connections from one IP at once. */
  connectionsPerIp: number;
}

const envInt = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

export const DEFAULT_LIMITS: Limits = {
  socketBurst: 30,
  socketPerSecond: 12,
  floodDisconnectAfter: 120,
  floodWindowMs: 60_000,
  roomsPerIp: envInt('ROOMS_PER_IP_PER_10_MIN', 15),
  roomWindowMs: 10 * 60_000,
  connectionsPerIp: envInt('CONNECTIONS_PER_IP', 60),
};

/** Classic token bucket: `capacity` tokens, refilled at `perSecond`. */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly perSecond: number,
    now: number = Date.now(),
  ) {
    this.tokens = capacity;
    this.last = now;
  }

  take(now: number = Date.now()): boolean {
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.last) / 1000) * this.perSecond);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** Counts events per key over a sliding window. */
export class SlidingWindow {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Records a hit if there's room for it. Returns false (and records nothing) when over the limit. */
  hit(key: string, now: number = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  /** Forgets keys with no recent hits (call now and then so the map can't grow forever). */
  sweep(now: number = Date.now()): void {
    for (const [key, times] of this.hits) {
      if (times.every((t) => now - t >= this.windowMs)) this.hits.delete(key);
    }
  }
}

/** The client's IP: from the configured proxy header, else the socket's own address. */
export function clientIp(
  handshake: { address: string; headers: Record<string, string | string[] | undefined> },
  header: string | undefined = process.env.CLIENT_IP_HEADER,
): string {
  if (header) {
    const raw = handshake.headers[header.toLowerCase()];
    const value = (Array.isArray(raw) ? raw[0] : raw)?.split(',')[0]?.trim();
    if (value) return value;
  }
  return handshake.address || 'unknown';
}
