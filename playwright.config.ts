import { defineConfig, devices } from '@playwright/test'

/**
 * Runs the site smoke tests against the production build, so asset paths and
 * bundling are exercised the same way GitHub Pages will serve them.
 *
 * The creator test boots Pyodide from jsDelivr; expect the first run to take
 * a minute and to need network access.
 */
export default defineConfig({
  testDir: './site/e2e',
  timeout: 300_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173/',
    trace: 'retain-on-failure',
    // Set CHROMIUM_PATH to reuse a Chromium that is already on the machine
    // (sandboxes and images often ship one) instead of `playwright install`.
    launchOptions: process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {},
    // Set PLAYWRIGHT_PROXY when the browser can only reach the network (and
    // so the Pyodide CDN) through an egress proxy.
    ...(process.env.PLAYWRIGHT_PROXY
      ? {
          proxy: {
            server: process.env.PLAYWRIGHT_PROXY,
            bypass: '127.0.0.1,localhost',
          },
          ignoreHTTPSErrors: true,
        }
      : {}),
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run build:site && npm run preview:site',
    url: 'http://127.0.0.1:4173/index.html',
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    // Without this the build and server say nothing, so a failure here is an
    // unexplained 5-minute timeout rather than the error that caused it.
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
