import { defineConfig, devices } from '@playwright/test'
import { webUrl } from './support/environment'

/**
 * Playwright configuration of the end-to-end suite (roadmap item `P8-04`). The suite runs against a
 * stack that is already up: `npm run e2e:stack` starts the production stack of `deploy/compose.yml`
 * with the changes of `deploy/compose.e2e.yml` (roadmap item `P8-07`).
 *
 * One worker and no retry: the tests share one world and one API clock, which every advance moves
 * for all of them, and a test that only passes on a second try is a failure to fix, not to hide.
 * `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` launches a Chromium of the machine instead of the one
 * `npx playwright install chromium` downloads.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: process.env.CI !== undefined,
  // The golden path plays about two hours of game time through many page loads.
  timeout: 5 * 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI === undefined ? 'list' : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: webUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Wide enough for the sidebar and a canvas that shows the station's neighbourhood.
        viewport: { width: 1280, height: 800 },
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        },
      },
    },
  ],
})
