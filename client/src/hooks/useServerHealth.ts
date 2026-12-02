'use client';

// =============================================================================
// useServerHealth.ts — Health check hook with exponential backoff
//
// Pings the game server's /health endpoint to detect cold starts on free-tier
// hosts (Render/Koyeb). Shows a comedic "hamster waking up" message while
// the server boots, then transitions to "online" once connected.
//
// See: docs/WEBSOCKET_PROTOCOL.md § 1.0
// =============================================================================

import { useState, useEffect, useRef } from 'react';

export interface ServerHealthStatus {
  status: 'checking' | 'waking' | 'online' | 'offline';
  activeRooms?: number;
  version?: string;
  uptime?: number;
}

/**
 * Polls the game server's /health endpoint with exponential backoff.
 *
 * Flow:
 *   1. "checking" → initial ping attempt
 *   2. "waking"   → server didn't respond (cold start likely)
 *   3. "online"   → server responded 200 OK
 *   4. "offline"  → server failed after 20 attempts (about 2.5 minutes)
 */
export function useServerHealth(): ServerHealthStatus {
  const [health, setHealth] = useState<ServerHealthStatus>({ status: 'checking' });
  const attemptsRef = useRef(0);

  useEffect(() => {
    const wsUrl = process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:3001';
    let timeoutId: ReturnType<typeof setTimeout>;
    let cancelled = false;

    async function checkHealth() {
      if (cancelled) return;

      try {
        const controller = new AbortController();
        const abortTimeout = setTimeout(() => controller.abort(), 5000);

        const response = await fetch(`${wsUrl}/health`, {
          signal: controller.signal,
        });
        clearTimeout(abortTimeout);

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const data = await response.json();

        if (!cancelled) {
          setHealth({
            status: 'online',
            activeRooms: data.activeRooms,
            version: data.version,
            uptime: data.uptime,
          });
        }
      } catch {
        if (cancelled) return;

        attemptsRef.current += 1;

        // Render's free tier takes about a minute to wake, so keep trying ~2.5 min.
        if (attemptsRef.current <= 20) {
          // Show "waking" after the first failed attempt
          setHealth({ status: 'waking' });
          // Exponential backoff: 1s, 2s, 4s, ... capped at 8s
          const delay = Math.min(1000 * Math.pow(2, attemptsRef.current - 1), 8000);
          timeoutId = setTimeout(checkHealth, delay);
        } else {
          setHealth({ status: 'offline' });
        }
      }
    }

    checkHealth();

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, []);

  return health;
}
