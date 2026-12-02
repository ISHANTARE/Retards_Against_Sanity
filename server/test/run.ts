// =============================================================================
// run.ts — Test entry point
//
// Points every test suite at an isolated SQLite database (prisma/test.db),
// creates/updates its schema, seeds the official decks, then runs each suite
// in its own process. The developer database (prisma/dev.db) is never touched.
//
// Usage:  npm test                 (all suites)
//         npm test -- engine       (only suites whose file name contains "engine")
// =============================================================================

import { execSync, spawnSync } from 'node:child_process';
import path from 'node:path';

const SERVER_DIR = path.resolve(__dirname, '..');
const SUITES = ['edge_cases.test.ts', 'game_engine.test.ts', 'hardening.test.ts', 'house_rules.test.ts', 'protocol_v2.test.ts', 'mods.test.ts', 'limits.test.ts'];

const env = {
  ...process.env,
  // Relative SQLite paths resolve from the prisma/ folder (where schema.prisma lives).
  DATABASE_URL: 'file:./test.db',
  NODE_ENV: 'test',
  // Every suite connects from 127.0.0.1; the abuse-limit tests set their own limits.
  ROOMS_PER_IP_PER_10_MIN: '100000',
  CONNECTIONS_PER_IP: '100000',
};

function sh(cmd: string) {
  execSync(cmd, { cwd: SERVER_DIR, env, stdio: 'inherit' });
}

console.log('🗄️  Preparing isolated test database (prisma/test.db)...');
sh('npx prisma db push --skip-generate');
sh('npx tsx prisma/seed.ts');

const filter = process.argv[2];
const selected = SUITES.filter((s) => !filter || s.includes(filter));

let failed = 0;
for (const suite of selected) {
  const result = spawnSync('npx', ['tsx', path.join('test', suite)], {
    cwd: SERVER_DIR,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) failed++;
}

if (failed > 0) {
  console.error(`\n❌ ${failed} of ${selected.length} test suite(s) failed.`);
  process.exit(1);
}
console.log(`\n✅ All ${selected.length} test suite(s) passed.`);
