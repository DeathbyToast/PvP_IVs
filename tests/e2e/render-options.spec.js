// Break-detection coverage for the URL/setting-gated output functions on
// index.html. Every output below lands OUTSIDE the #outTable bytes the
// goldens compare (timing div, export textarea, dedicated tables, feedback
// box, console, dataLayer), so no golden can see a break here - each
// function needs its own behavioral test.
// Exception: the bulk/ivBox settings-bit tests below cover outputs INSIDE
// #outTable - no golden URL sets settings bits 6-7 (the goldens use
// set=000000 / set=111110), so those bits need their own coverage (#24).
// Known quirks documented in comments, deliberately NOT locked as behavior:
//   - the checkURI timing line reads "NaNms" (T0 captured before
//     perfTiming is set from the URL)
// Probes: 2026-12-14.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

test('index.html t=1 fills the timing outputs div (stopTiming)', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur&cp=1500&t=1');
  await expect(page.locator('#outTable')).toBeVisible();

  // With perfTiming on, each timed function calls stopTiming(T0, name),
  // appending "<name>: Execution took Xms" lines to #timing_outputs.
  // (Quirk, not locked: the checkURI line reads "NaNms" because checkURI
  // captures T0 before it sets perfTiming from the URL - assert the label
  // only, never the number.)
  const timing = page.locator('#timing_outputs');
  await expect(timing).toContainText('checkURI: Execution took');
  await expect(timing).toContainText('main: Execution took');
  await expect(timing).toContainText('displayPvPokeEvoGroup: Execution took');
});

test('index.html cge setting exports the PvPoke custom-group row (displayPvPokeEvoGroup)', async ({ page }) => {
  await loadLocal(page, '/?mon=Totodile&cp=1500&set=00100000&IVs=15_10_5');
  await expect(page.locator('#outTable')).toBeVisible();

  // set bit 5 reveals #CustomGroupExport; with a user IV row the value is
  // the mon + level + IVs CSV row PvPoke custom groups expect.
  const cge = page.locator('#CustomGroupExport');
  await expect(cge).toBeVisible();
  await expect(cge).toHaveValue('Totodile,,,,51,15,10,5');

  // Failure branch: same URL without IVs -> failure message, no CSV row.
  await loadLocal(page, '/?mon=Totodile&cp=1500&set=00100000');
  await expect(page.locator('#outTable')).toBeVisible();
  await expect(page.locator('#CustomGroupExport')).toHaveValue(
    'No valid IVs input, failed to output PvPoke Custom Group');
});

test('index.html p=1 renders the efficient-IVs variant (checkEfficientIVs)', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur&cp=1500&p=1');
  await expect(page.locator('#outTable')).toBeVisible();

  // p=1 flips on the efficient-IVs render. Rank 1 is the low-attack
  // 0/14/11 set that powers up furthest under the 1500 CP cap, and the
  // table HTML differs from the default no-p render (an always-on
  // checkEfficientIVs break would fail the differs assertion).
  const cells = await page.locator('#outTable tr').nth(1).locator('td').allInnerTexts();
  expect(cells.slice(0, 7)).toEqual(['1', '21', '1498', '0', '14', '11', '100.000%']);

  const withP = await page.locator('#outTable').evaluate((el) => el.outerHTML);
  await loadLocal(page, '/?mon=Venusaur&cp=1500');
  await expect(page.locator('#outTable')).toBeVisible();
  const noP = await page.locator('#outTable').evaluate((el) => el.outerHTML);
  expect(withP).not.toEqual(noP);
});

test('index.html dust setting adds the Stardust column (stardust)', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur&cp=1500&set=00000100');
  await expect(page.locator('#outTable')).toBeVisible();

  // set bit 1 adds a "Dust" column: plain numbers up to 1000, else the
  // one-decimal "K" form (rank-1 row reads "50K", probed 2026-12-14).
  await expect(page.locator('#outTable th', { hasText: 'Dust' })).toHaveCount(1);
  await expect(page.locator('#outTable tr').nth(1).locator('td').nth(7)).toHaveText(/^\d+(\.\d+)?K?$/);
});

test('index.html bulk setting adds a Bulk Product column to ranked rows (settings[6])', async ({ page }) => {
  // settings[6] = the "Show Bulk Product" bit - one of the last two string
  // positions a 7-char settings literal would truncate (#24). No existing
  // test or golden URL ever sets bits 6-7, so they get their own coverage.
  await loadLocal(page, '/?mon=Venusaur&cp=1500&r=10');
  await expect(page.locator('#outTable')).toBeVisible();
  const plainCells = await page.locator('#outTable tr').nth(1).locator('td').count();

  await loadLocal(page, '/?mon=Venusaur&cp=1500&r=10&set=00000010');
  await expect(page.locator('#outTable')).toBeVisible();
  const bulkCells = await page.locator('#outTable tr').nth(1).locator('td').count();

  // bulk adds exactly one cell per ranked row (the Def*HP product; note
  // outputUserRanks adds no column header for it - quirk, not locked here).
  expect(bulkCells).toBe(plainCells + 1);
});

test('index.html ivBox setting reveals the IV input textbox (settings[7])', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur&cp=1500&set=00000001');
  await expect(page.locator('#outTable')).toBeVisible();

  // settings[7] = the "Show IV Input Textbox" bit - the 8th and final
  // position of the settings string. main() sees it checked and calls
  // showIVinput(): #ivInput (hidden by default) becomes visible.
  await expect(page.locator('#ivInput')).toBeVisible();
  await expect(page.locator('#ivBox')).toBeChecked();
});

test('index.html trades setting renders the trade-improvement table (tradePcnts)', async ({ page }) => {
  await loadLocal(page, '/?mon=Totodile&cp=1500&set=00001000&IVs=15_10_5');
  await expect(page.locator('#outTable')).toBeVisible();

  // set bit 3 + a user IV row renders #tradeTable (outside #outTable):
  // friendship tiers with their improvement chances.
  const trades = page.locator('#tradeTable');
  await expect(trades).toHaveCount(1);
  await expect(trades).toContainText('Chance to Improve');
  await expect(trades).toContainText('None (IV');
  await expect(trades).toContainText('Lucky (IV');
});

test('index.html Bulk Product column does not corrupt the trade-improvement table (#51)', async ({ page }) => {
  // Issue #51 repro (Virizion UL, cmp+dti+bulk, floor 1, min level 20):
  // outputUserRanks scrapes the user row's LAST cell as the stat product
  // for tradePcnts. With "Show Bulk Product" on, the Bulk cell is appended
  // after Stat Prod, so tradePcnts received the ~28K bulk value instead of
  // the ~4.2M stat product and every friendship tier read 100.000% with
  // Higher Rank == Total (probed 2026-12-17). The fix picks the
  // second-to-last cell when Bulk is checked, so the bulk ON/OFF trade
  // tables must be identical.
  const control = '/?mon=Virizion&cp=2500&f=1&min=20&set=01001000&IVs=10_12_12';
  const repro = '/?mon=Virizion&cp=2500&f=1&min=20&set=01001010&IVs=10_12_12';

  await loadLocal(page, control);
  await expect(page.locator('#outTable')).toBeVisible();
  const controlTrades = await page.locator('#tradeTable').innerText();

  await loadLocal(page, repro);
  await expect(page.locator('#outTable')).toBeVisible();
  const bulkTrades = await page.locator('#tradeTable').innerText();

  expect(bulkTrades).toEqual(controlTrades);

  // Degeneracy guard: the pre-fix failure was every tier at 100.000%
  // (Higher Rank == Total for every friendship row).
  const chances = await page.locator('#tradeTable tr').evaluateAll(
    (rows) => rows.slice(1).map((r) => r.cells[1].innerText));
  expect(chances.length).toBeGreaterThan(0);
  expect(chances.every((c) => c === '100.000%')).toBe(false);
});

test('index.html Tyrogue 15/10/5 family table keeps only the attack evo (validTyroEvo)', async ({ page }) => {
  await loadLocal(page, '/?mon=Tyrogue&cp=1500&set=00010000&IVs=15_10_5');
  await expect(page.locator('#outTable')).toBeVisible();

  // Attack-highest IVs (15/10/5): validTyroEvo excludes the stamina- and
  // defense-shaped evolutions, leaving Hitmonlee alone in #familyTable.
  const family = page.locator('#familyTable');
  await expect(family).toContainText('Hitmonlee');
  await expect(family).not.toContainText('Hitmonchan');
  await expect(family).not.toContainText('Hitmontop');
});

test('index.html updateSitemap builds sitemap XML into the feedback box (updateSitemap)', async ({ page }) => {
  // Reachability (#20): ?test=sitemap is the sitemap trigger - checkURI's
  // "test" case fires updateSitemap and returns before main(), so no ranked
  // table renders and the XML lands in #feedbackBox for manual copy. The old
  // whole-query check made this branch unreachable via URL.
  // Completeness (#23): all three link blocks are written, including the
  // per-mon/league searchStr URLs with their hreflang alternate blocks.
  await loadLocal(page, '/?test=sitemap');

  // The feedback box holds the full sitemap (every mon x league x language):
  // polling toContainText re-scans its entire textContent per poll and
  // timed out on CI once searchStrLinks were appended. Wait once, read once.
  await page.waitForFunction(
    () => document.getElementById('feedbackBox')?.textContent.length > 0);
  const fbText = await page.locator('#feedbackBox').evaluate((el) => el.textContent);
  expect(fbText).toContain('<loc>https://pvpivs.com/?mon=Bulbasaur');
  expect(fbText).toContain('leagueRanks.html');
  expect(fbText).toContain('searchStr.html?mon=Bulbasaur');
  expect(fbText).toContain('hreflang="fr"');

  // The sitemap path returns before main(): no ranked table renders.
  await expect(page.locator('#outTable')).toHaveCount(0);
});

test('index.html gtag pushes js + config events to dataLayer (gtag)', async ({ page }) => {
  await loadLocal(page, '/');

  // Two gtag snippets load on the page; each pushes a "js" and a "config"
  // event. Assert on event names only - timestamps and IDs vary per run.
  const events = await page.evaluate(() =>
    (window.dataLayer || [])
      .filter((e) => e && (e[0] === 'js' || e[0] === 'config'))
      .map((e) => e[0])
  );
  expect(events).toContain('js');
  expect(events).toContain('config');
});