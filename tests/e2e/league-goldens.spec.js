// League byte-goldens - one per league, the replacement for the removed
// per-mon index.html goldens (owner design decision 2026-12-16).
//
// Why four goldens cover the page: leagueRanks.html's start() walks EVERY
// pokeListObj key and ranks each mon that passes the league's maxCP filter
// (LL >410 / GL >1150 / UL >2200 / Master >2500), appending one row per
// ranked mon in key order. The four tables together are the page's
// full-by-design coverage surface - a mon-level golden per mon added ~750
// redundant tests on top.
//
// MEGA CHECKBOX IS ON (owner follow-up 2026-12-16): the league suite must
// UNION-cover pokeListObj.js, and the 93 Mega_ keys are invisible unless mega
// is checked (mega= URL param here). The default-state (mega-off) walk stays
// covered functionally by league-ranks.spec.js (Priority 3). With mega ON the
// union reaches 1225/1229 keys; the only 4 keys in no league table are the
// maxCP <= 410 mons (Magikarp, Feebas, Wishiwashi_Solo, Blipbug), which now
// get simple URL byte-goldens in default-url-goldens.spec.js. Post-#43
// (GM-confirmed stats, merged 2026-12-16) the covered split is 1183
// non-speculative + all 42 remaining _SPECULATIVE keys - the 12 promoted keys
// (e.g. Great_Tusk_SPECULATIVE -> Great_Tusk) stay covered; the rename itself
// is a row change, which is exactly what forced the re-capture.
//
// Red-test semantics: the golden is the byte-exact #outTable render. A mon
// whose stats/data change, or whose key flips _SPECULATIVE -> non-speculative
// (the Mon cell is the pokeListObj key itself), changes a row -> the affected
// league golden goes red. Proven by PR #43: its stat changes + 12 key
// promotions turned all four league goldens red on the rebased branch; the
// goldens were re-captured against the merged data (rows now LL 1126 /
// GL 982 / UL 716 / Master 622 - Calyrex's corrected stats crossed into
// UL+Master; union key set unchanged at 1225, membership diff = the 12
// renames only).
//
// Determinism: rows are appended in pokeListObj key order by a sequential
// setTimeout walk; cell values are pure calculate() math; the table enters
// the DOM only when the walk completes. Fixed controls (maxLvl 51 default,
// mega=true via URL param, buckets/all/impossible off) - no timestamps, no
// randomness, and the captured fragment is viewport-independent. The
// checkURI -> collapsible() path for the mega param is race-free in practice
// (body onload fires after async scripts execute); renders verified
// byte-identical across repeated runs.
//
// Goldens are LIVE-VERIFIED byte-exact vs pvpivs.com 2026-12-16 (owner
// protocol: fresh context, GET-only, ads blocked, no interception; see PR
// #37). These are the post-#43 captures: #43 (GM-confirmed stats) merged
// into not-minified and the public forward-mirror (public PR #162) deployed
// the same stats to pvpivs.com; the live tables were verified byte-identical
// against these goldens the same day. (The four default-URL goldens in
// default-url-goldens.spec.js are likewise LIVE-VERIFIED - unaffected by
// #43.)
//
// Re-cut: npm run capture-league-goldens (idempotent; conflicts are reported,
// never overwritten).

const { test, expect } = require('@playwright/test');
const { loadLocal, loadGolden } = require('../fixtures/siteHarness');

// The four leagues leagueRanks.html supports (#league options). cp= maps onto
// #league and mega= onto the mega checkbox via checkURI(), which then
// auto-starts the walk; 1500 is the page default league but is passed
// explicitly so every case is URL-driven like the other byte-goldens.
const LEAGUES = [
  { slug: 'little', name: 'Little Leagues', url: '/leagueRanks.html?cp=500&mega=true' },
  { slug: 'great', name: 'Great League', url: '/leagueRanks.html?cp=1500&mega=true' },
  { slug: 'ultra', name: 'Ultra League', url: '/leagueRanks.html?cp=2500&mega=true' },
  { slug: 'master', name: 'Master League', url: '/leagueRanks.html?cp=false&mega=true' },
];

for (const lg of LEAGUES) {
  test(`leagueRanks ${lg.name} (mega ON): full-table byte-matches golden`, async ({ page }) => {
    test.setTimeout(180000); // full pokeListObj walk incl. Megas (~10-20s local); headroom for CI
    await loadLocal(page, lg.url);

    // #outTable is appended only when the recursive walk finishes.
    await expect(page.locator('#outTable')).toHaveCount(1, { timeout: 120000 });
    const html = await page.locator('#outTable').evaluate((el) => el.outerHTML);
    expect(html.trim()).toBe(loadGolden(`league-ranks-${lg.slug}.html`));
  });
}
