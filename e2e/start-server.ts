// =============================================================================
// start-server.ts — Boots the game server for end-to-end tests.
//
// Uses its own SQLite database (server/prisma/e2e.db), created and seeded on
// every run, so E2E tests never touch your dev data. Port and client origin
// come from the environment set in playwright.config.ts.
// =============================================================================

import { execSync } from 'node:child_process';
import path from 'node:path';

const serverDir = path.resolve(__dirname, '../server');
const env = { ...process.env, DATABASE_URL: 'file:./e2e.db' };
process.env.DATABASE_URL = env.DATABASE_URL;

execSync('npx prisma db push --skip-generate', { cwd: serverDir, env, stdio: 'inherit' });
execSync('npx tsx prisma/seed.ts', { cwd: serverDir, env, stdio: 'inherit' });

// Start the real server entry point in this process.
require('../server/src/index');
