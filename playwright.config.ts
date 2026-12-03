import { defineConfig } from '@playwright/test';

/**
 * Two browser projects:
 *  - "chrome": the installed Google Chrome (proprietary codecs: H.264 MP4/MOV via WebCodecs)
 *  - "chromium": Playwright's open-source Chromium (VP9 path, and the codec-compatibility check)
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:5173', acceptDownloads: true, viewport: { width: 1500, height: 900 }, trace: 'retain-on-failure' },
  webServer: { command: 'npx vite --port 5173 --strictPort --host 127.0.0.1', url: 'http://127.0.0.1:5173', reuseExistingServer: true, timeout: 60_000 },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    { name: 'chromium', use: { browserName: 'chromium' }, grep: /@chromium/ },
  ],
});
