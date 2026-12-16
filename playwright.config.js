const { defineConfig } = require('@playwright/test');

// Chromium only. No webServer or baseURL: specs navigate to
// https://pvpivs.com/... URLs that tests/fixtures/siteHarness.js serves from
// the local checkout, so every run is hermetic (cdnjs deliberately allowed,
// exactly as on the live site).
//
// Workers: the traffic-coverage suite is ~850 byte-golden cases; 4 parallel
// workers keep the whole GitHub Actions run well inside the owner's
// ~20-30 min guardrail (measured 2026-12-14). Tests are independent
// (fresh context + route interception per test), so parallelism does not
// affect the byte comparisons - retries stay at 0.
module.exports = defineConfig({
  testDir: './tests/e2e',
  timeout: 60000,
  expect: { timeout: 15000 },
  retries: 0,
  workers: 4,
  fullyParallel: true,
  use: {
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
