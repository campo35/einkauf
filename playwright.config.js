// End-to-End-Tests im echten Browser (Chromium) gegen den echten Server mit eigener Datenbank.
// Die Kamera wird durch ein Video mit einem Barcode ersetzt (siehe tests/e2e/global-setup.js).
import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';

const PORT = Number(process.env.E2E_PORT || 4173);
const ASSETS = path.resolve('test-results/e2e-assets');

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.js',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 2,
  reporter: [['list']],
  outputDir: 'test-results/e2e-output',
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...devices['Pixel 7'],
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    permissions: ['camera'],
    launchOptions: {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${ASSETS}/barcode.y4m`],
    },
  },
  webServer: {
    command: 'rm -rf .e2e-data && npx vite build --logLevel warn && node server/index.js',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: String(PORT), DATA_DIR: '.e2e-data', REGISTRATION: 'open', LOGIN_RATE_LIMIT: '10000',
      SCHEDULERS: 'false', ANTHROPIC_API_KEY: '', SECURE_COOKIES: 'false', APP_URL: `http://localhost:${PORT}`,
      PRODUCT_LOOKUP: process.env.E2E_OFFLINE ? 'false' : 'true',
    },
  },
});
