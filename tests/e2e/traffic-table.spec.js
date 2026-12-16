// Traffic-coverage byte goldens - data-driven. Cases are DERIVED at runtime
// from tests/data/selected-urls.tsv (private traffic export -> selection rules
// in tests/data/selection-config.json).
// One test case per selected URL; golden FILES are deduped only when two
// URLs render byte-identically (shared file, separate cases).
//
// Same contract as table-goldens.spec.js: fire the real page URL at the local
// checkout (siteHarness serves every pvpivs.com request from this repo, ads
// and analytics blocked) and byte-diff #outTable against the golden. The
// two pre-existing goldens/specs are untouched; they cover shapes (custom
// stat filters, multi-IV rows) that do not appear in the traffic export, so
// the traffic specs do not re-test them.
//
// Provenance: goldens captured from the LOCAL checkout by
// tests/tools/capture-goldens.mjs, then live-verified against pvpivs.com by
// tests/tools/live-verify-goldens.mjs (see the per-file header comments and
// tests/data/live-verification-2026-12-14.md).

const { test, expect } = require('@playwright/test');
const { loadLocal, loadGolden } = require('../fixtures/siteHarness');
const { loadSelected } = require('../fixtures/selectedCases');

const CASES = loadSelected().filter((c) => c.kind === 'table' && c.status === 'test');

for (const c of CASES) {
  test(`traffic ${c.url}: #outTable byte-matches golden`, async ({ page }) => {
    // loadLocal = blockAds + serveCheckout + goto(domcontentloaded). The
    // pvpivs.com URL is a stand-in: siteHarness serves every request from
    // this checkout, so the page under test is always local-checkout code. Waiting on
    // the table (not on every third-party subresource's 'load') keeps a
    // stalled CDN request from turning into a navigation timeout; the
    // explicit 30s guard is deliberately wider than expect's 15s timeout.
    await loadLocal(page, c.url);
    await page.waitForSelector('#outTable', { timeout: 30000 });

    await expect(page.locator('#outTable')).toHaveCount(1);
    const html = await page.locator('#outTable').evaluate((el) => el.outerHTML);
    expect(html.trim()).toBe(loadGolden(c.golden));
  });
}
