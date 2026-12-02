import { defineConfig, devices } from '@playwright/test';

// End-to-end tests: real browsers against a real game server and a production
// build of the client, on their own ports and database.
//
// Locally this drives the Microsoft Edge that ships with Windows (no browser
// download). CI installs Playwright's Chromium instead.

const SERVER_PORT = 3101;
const CLIENT_PORT = 3100;

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${CLIENT_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: process.env.CI ? 'chromium' : 'edge',
      use: process.env.CI ? { ...devices['Desktop Chrome'] } : { ...devices['Desktop Edge'], channel: 'msedge' },
    },
  ],
  webServer: [
    {
      command: 'npx tsx e2e/start-server.ts',
      url: `http://localhost:${SERVER_PORT}/health`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        PORT: String(SERVER_PORT),
        CLIENT_URL: `http://localhost:${CLIENT_PORT}`,
        NODE_ENV: 'test',
      },
    },
    {
      // A production build, so the test runs what players will get.
      command: `npm -w shared run build && npm -w client run build && npm -w client run start -- -p ${CLIENT_PORT}`,
      url: `http://localhost:${CLIENT_PORT}`,
      timeout: 240_000,
      reuseExistingServer: false,
      env: {
        NEXT_PUBLIC_WS_URL: `http://localhost:${SERVER_PORT}`,
      },
    },
  ],
});
