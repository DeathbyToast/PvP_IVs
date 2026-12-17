// Residual-gap default-URL byte-goldens - one per bare /?mon=<Key> URL
// (owner follow-up 2026-12-16: simple URL tests so EVERY mon has at least
// one byte-golden somewhere - "even poor little Magikarp").
//
// Why these four: the league goldens (league-goldens.spec.js) union-cover
// 1225/1229 pokeListObj keys, but 4 non-speculative keys with maxCP <= 410
// fall below every league filter (LL >410 / GL >1150 / UL >2200 / Master
// >2500) and appear in NO league table even with the mega checkbox on:
// Magikarp (314), Feebas (314), Wishiwashi_Solo (396), Blipbug (410).
// These tests give each of them a byte-golden on the simple bare URL.
//
// Default-URL behavior (verified empirically 2026-12-16, 3 consecutive
// byte-identical loads per mon): with no cp= param the page keeps its
// #league select default - GREAT LEAGUE (the `selected` option), NOT Master
// as sometimes assumed; the page's own updateURI() pushState writes back
// ?mon=<Key>&r=10&cp=1500 (limit default 10). For these four mons the
// top-10 table is league-independent anyway (maxCP <= 410 < 1500): the
// bare-URL render is byte-identical to the cp=1500 and cp=ML renders.
//
// Determinism: fresh context per test (empty localStorage -> no saved
// preferences); the URL carries no volatile params; the golden is the
// #outTable fragment only - viewport-independent. Note: Magikarp and Feebas
// share identical base stats and the index table has no mon-name column, so
// their top-10 renders are byte-identical (kept as separate golden files -
// one per URL - for test clarity).
//
// Goldens are LIVE-VERIFIED byte-exact vs pvpivs.com 2026-12-16 (owner
// protocol: fresh context, GET-only, ads blocked, no interception - see
// PR #37). Re-cut: npm run capture-default-goldens (idempotent; conflicts
// are reported, never overwritten).

const { test, expect } = require('@playwright/test');
const { loadLocal, loadGolden } = require('../fixtures/siteHarness');

const MONS = [
  { mon: 'Magikarp', slug: 'magikarp' },
  { mon: 'Feebas', slug: 'feebas' },
  { mon: 'Wishiwashi_Solo', slug: 'wishiwashi_solo' },
  { mon: 'Blipbug', slug: 'blipbug' },
];

for (const m of MONS) {
  test(`default-url /?mon=${m.mon}: #outTable byte-matches golden`, async ({ page }) => {
    // Bare URL - no cp=/r=/other params (the point of these cases). Same
    // render-wait contract as traffic-table.spec.js (30s, wider than
    // expect's 15s default so a stalled CDN request can't masquerade as a
    // render failure).
    await loadLocal(page, `/?mon=${m.mon}`);
    await page.waitForSelector('#outTable', { timeout: 30000 });

    await expect(page.locator('#outTable')).toHaveCount(1);
    const html = await page.locator('#outTable').evaluate((el) => el.outerHTML);
    expect(html.trim()).toBe(loadGolden(`index-${m.slug}-default.html`));
  });
}
