'use client';

import { useEffect } from 'react';
import { MotionConfig } from 'motion/react';
import { initMotionPrefs } from '@/lib/fx';
import { initSound } from '@/lib/sound';

/**
 * Client-side setup shared by every page. Sound starts listening for the first
 * tap (so "Create room" on the home page is the one that switches audio on),
 * and Motion honours the device's reduce-motion setting.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    initSound();
    initMotionPrefs();
  }, []);
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
