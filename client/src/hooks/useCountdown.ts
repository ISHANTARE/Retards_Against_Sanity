'use client';

import { useEffect, useState } from 'react';
import { useGame } from '@/lib/game-client';

/**
 * Seconds left until `endsAt` (server clock, ms), corrected for the
 * difference between this device's clock and the server's. Null if untimed.
 */
export function useCountdown(endsAt: number | null): number | null {
  const clockOffset = useGame((s) => s.clockOffset);
  const compute = () =>
    endsAt === null ? null : Math.max(0, Math.ceil((endsAt - (Date.now() + clockOffset)) / 1000));
  const [remaining, setRemaining] = useState(compute);

  useEffect(() => {
    setRemaining(compute());
    if (endsAt === null) return;
    const id = window.setInterval(() => setRemaining(compute()), 250);
    return () => window.clearInterval(id);
    // compute closes over endsAt and clockOffset only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endsAt, clockOffset]);

  return remaining;
}
