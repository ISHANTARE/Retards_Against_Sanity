// =============================================================================
// session.ts — Remembers which room you're in, so a refresh or a dropped
// connection can reclaim your seat. The seat is stored per TAB
// (sessionStorage, which survives a refresh), so opening an invite link in a
// second tab joins as a new player instead of stealing the first tab's seat.
// Only your name is remembered across tabs (localStorage).
// Storage can be unavailable (private windows, blocked site data), so every
// access is guarded and the game still works without it.
// =============================================================================

export interface StoredSession {
  roomCode: string;
  sessionToken: string;
  playerId: string;
}

const SESSION_KEY = 'ras.session.v1';
const NAME_KEY = 'ras.name.v1';

export function loadSession(): StoredSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}

export function saveSession(session: StoredSession): void {
  try {
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    /* storage unavailable: reconnects just won't survive a refresh */
  }
}

export function clearSession(): void {
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

export function loadName(): string {
  try {
    return window.localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveName(name: string): void {
  try {
    window.localStorage.setItem(NAME_KEY, name);
  } catch {
    /* ignore */
  }
}
