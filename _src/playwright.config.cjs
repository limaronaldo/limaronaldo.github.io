'use strict';

// Real-browser navigation suite for the static PT/EN portfolio.
//
// Required environment (set by the integrator, nothing is started here):
//   BASE_URL   http://127.0.0.1:<port>/ serving the staged site over HTTP
//   REPORT_DIR absolute path, outside the published tree, for reports and traces
//
// Run from _src:  npm run test:e2e --prefix _src [-- --project=<name or glob>]
// Browsers used: Playwright's default bundled Chromium, Firefox and WebKit.

const path = require('node:path');
const { defineConfig, devices } = require('@playwright/test');

const rawBaseUrl = process.env.BASE_URL;
if (!rawBaseUrl) {
  throw new Error('BASE_URL is required (staged site served at http://127.0.0.1:<port>/).');
}
const parsedBase = new URL(rawBaseUrl);
if (parsedBase.protocol !== 'http:' || parsedBase.hostname !== '127.0.0.1') {
  throw new Error(`BASE_URL must be an http://127.0.0.1 URL, got: ${rawBaseUrl}`);
}
// A trailing slash lets the specs use plain relative URLs such as "pt/projects/".
parsedBase.pathname = parsedBase.pathname.replace(/\/*$/, '/');
parsedBase.search = '';
parsedBase.hash = '';
const baseURL = parsedBase.toString();

const reportDir = process.env.REPORT_DIR;
if (!reportDir || !path.isAbsolute(reportDir)) {
  throw new Error('REPORT_DIR is required and must be an absolute path.');
}
const e2eReportDir = path.join(reportDir, 'e2e');

const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const NARROW_WIDTHS = [320, 375, 760]; // custom menu layout (max-width: 760px)
const WIDE_WIDTHS = [761]; // first inline-navigation width

// Test tags used by the spec to select tests by layout, so that no test is
// skipped at runtime:
//   @narrow  needs the collapsed layout (viewport <= 760px)
//   @wide    needs the inline layout (viewport >= 761px)
//   @resize  resizes the viewport itself, so it only runs in the desktop browsers
const widthProject = (width) => ({
  name: `chromium-${width}`,
  metadata: { browser: 'chromium', width },
  use: { ...devices['Desktop Chrome'], viewport: { width, height: DESKTOP_VIEWPORT.height } },
  grepInvert: width <= 760 ? /@wide|@resize/ : /@narrow|@resize/,
});

module.exports = defineConfig({
  testDir: path.join(__dirname, 'e2e'),
  testMatch: 'portfolio.spec.cjs',
  outputDir: path.join(e2eReportDir, 'test-results'), // traces and screenshots of failures
  fullyParallel: true,
  forbidOnly: true,
  retries: 0, // flaky tests must fail, never be hidden by retries
  workers: 2,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: [
    ['list'],
    ['json', { outputFile: path.join(e2eReportDir, 'results.json') }],
    ['html', { outputFolder: path.join(e2eReportDir, 'html'), open: 'never' }],
  ],
  use: {
    baseURL,
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    locale: 'en-US',
    timezoneId: 'UTC',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium-desktop',
      metadata: { browser: 'chromium', width: DESKTOP_VIEWPORT.width },
      use: { ...devices['Desktop Chrome'], viewport: DESKTOP_VIEWPORT },
      grepInvert: /@narrow/,
    },
    {
      name: 'firefox-desktop',
      metadata: { browser: 'firefox', width: DESKTOP_VIEWPORT.width },
      use: { ...devices['Desktop Firefox'], viewport: DESKTOP_VIEWPORT },
      grepInvert: /@narrow/,
    },
    {
      name: 'webkit-desktop',
      metadata: { browser: 'webkit', width: DESKTOP_VIEWPORT.width },
      use: { ...devices['Desktop Safari'], viewport: DESKTOP_VIEWPORT },
      grepInvert: /@narrow/,
    },
    ...NARROW_WIDTHS.map(widthProject),
    ...WIDE_WIDTHS.map(widthProject),
  ],
});
