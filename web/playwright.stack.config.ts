import { defineConfig, devices } from '@playwright/test';

/**
 * Stack acceptance run against a deployed instance (no local webServer).
 * Required env: STACK_URL, STACK_STATE_FILE, STACK_ADMIN_USER, STACK_ADMIN_PASSWORD,
 * STACK_BASIC_USER, STACK_BASIC_PASSWORD. Example:
 *
 *   STACK_URL=https://mindmap.adena.dev STACK_STATE_FILE=/tmp/stack-state.json \
 *   STACK_ADMIN_USER=e2e STACK_ADMIN_PASSWORD=... STACK_BASIC_USER=e2e-basic STACK_BASIC_PASSWORD=... \
 *   npx playwright test -c playwright.stack.config.ts
 *
 * Credentials are provisioned on the host (see openspec change v1-2-ux-hardening, task 7):
 * an admin account via the `bootstrap-admin` compose service, a basic account via SQL.
 * Never commit passwords; keep them in env or a local secret file.
 */
export default defineConfig({
  testDir: './stack-e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: 'list',
  timeout: 300_000,
  use: {
    baseURL: process.env['STACK_URL'] ?? 'https://mindmap.adena.dev',
    trace: 'on-first-retry',
    contextOptions: { reducedMotion: 'reduce' },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
