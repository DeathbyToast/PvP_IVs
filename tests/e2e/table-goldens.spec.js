// Byte-golden regression for the two ranked-table shapes index.html can
// render that the traffic-coverage suite does not cover: custom stat filters
// (Pidgeot) and multi-IV input rows (Totodile). Each case fires a real page
// URL through the normal checkURI() -> main() path, then compares #outTable
// byte-for-byte against a golden captured from a verified render. The
// comparison locks engine, data, and page wiring at once: drift in any layer
// changes the bytes.
//
// Provenance (all captured 2026-12-13, URLs verbatim from the page's own
// built-in unitTests): PROVISIONAL (local renders, pending owner validation).
// Do not regenerate goldens without owner sign-off.
//
// UPDATE 2026-12-17: Totodile golden re-cut WITH owner sign-off for the
// tie-break fix (#48) - tied-stat-product row reordering only; the three
// drifted traffic goldens were re-cut the same way. Pidgeot golden unchanged
// (byte-identical post-fix). Sign-off + drift analysis: tiebreak-48-report.md.

const { test, expect } = require('@playwright/test');
const { loadLocal, loadGolden } = require('../fixtures/siteHarness');

const CASES = [
  {
    name: 'Pidgeot custom stat filters (built-in case a, Ultra League)',
    url: '/?mon=Pidgeot&r=10&cp=2500&f=0&min=1&max=51&set=000000&fel=1500&mA=140.3&mD=130.1&mHP=164',
    rows: 11, // header + 10 ranked rows (r=10)
    golden: 'index-pidgeot-ultra-r10-cp2500-customstats.html',
  },
  {
    name: 'Totodile IV rows + stat filters (built-in case c, Great League)',
    url: '/?mon=Totodile&r=20&cp=1500&f=0&min=1&max=50&set=111110&fel=1500&mA=98.3&mD=85.916664261&mHP=115&IVs=2_13_6-7_10_2-6_6_8',
    rows: 24, // header + 3 user-IV rows + 20 ranked rows (r=20)
    golden: 'index-totodile-great-r20-cp1500-ivrows.html',
  },
];

for (const c of CASES) {
  test(`index.html ${c.name}: #outTable byte-matches golden`, async ({ page }) => {
    // loadLocal = blockAds + serveCheckout + goto(domcontentloaded). The
    // pvpivs.com URL is a stand-in: siteHarness serves every request from
    // this checkout, so the page under test is always local-checkout code. The render
    // (body onload -> checkURI -> main) lands after domcontentloaded; the
    // row-count expect polls for it.
    await loadLocal(page, c.url);

    await expect(page.locator('#outTable tr')).toHaveCount(c.rows);
    const html = await page.locator('#outTable').evaluate((el) => el.outerHTML);
    expect(html.trim()).toBe(loadGolden(c.golden));
  });
}
