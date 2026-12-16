// Traffic-coverage STATE-LOCK cases - data-driven. Derived at runtime from
// tests/data/selected-urls.tsv (see traffic-table.spec.js for the pipeline).
//
// Two kinds, both locking the ABSENCE or INITIAL content of a render:
//
//   no-match  - a selected URL whose mon= value is NOT an exact pokeListObj
//     key (case-variant quirk like the built-in PidgEot case, or a mon the
//     data no longer knows). main() logs "No Pokémon received by main()" and
//     returns BEFORE writing any output. The locked contract is the absence
//     of a render: this is current behavior, never "fix" it. (The 2026
//     traffic export happens to contain zero such URLs - all 605 mons are
//     exact keys - but a re-cut floor must never silently drop them.)
//
//   page-load - query-less URLs (/ /calculator.html /indexTest.html): the
//     initial-state assertions the owner asked for. These are page semantics,
//     so the expectations live here in the spec, not in the TSV.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');
const { loadSelected } = require('../fixtures/selectedCases');

const CASES = loadSelected().filter((c) => c.kind !== 'table' && c.status === 'test');

// Initial state per query-less page (assertions only - nothing renders).
const INITIAL_STATE = {
  '/': async (page) => {
    await expect(page).toHaveTitle('PvP IVs - Rankings');
    expect(await page.evaluate(() => document.getElementById('instructionsBox').textContent))
      .toContain('Please enter a valid Pokémon to continue');
    await expect(page.locator('#outTable')).toHaveCount(0);
    expect(await page.evaluate(() => document.getElementById('outputBox').innerHTML)).toBe('');
    expect(await page.evaluate(() => document.getElementById('feedbackBox').innerHTML)).toBe('<br>');
  },
  '/calculator.html': async (page) => {
    await expect(page).toHaveTitle('PvP IVs - Calculator');
    expect(await page.evaluate(() => document.getElementById('outputBox').textContent))
      .toContain('Please enter a valid Pokémon above to');
  },
  '/indexTest.html': async (page) => {
    await expect(page).toHaveTitle('PvP IVs - Rankings (Beta)');
    expect(await page.evaluate(() => document.getElementById('instructionsBox').textContent))
      .toContain('Please enter a valid Pokémon to continue');
    await expect(page.locator('#outTable')).toHaveCount(0);
    // NOTE: no feedbackBox assertion here - this page's ready() clears it
    // (observed '' vs index.html's stable '<br>'), and ready() timing races
    // the assertion. Title + instructions + no-table is the state lock.
  },
};

for (const c of CASES) {
  if (c.kind === 'page-load') {
    test(`traffic page-load ${c.url}: initial state locked`, async ({ page }) => {
      const assertInitial = INITIAL_STATE[c.url];
      if (!assertInitial) throw new Error(`no initial-state expectations defined for ${c.url}`);
      // loadLocal = blockAds + serveCheckout + goto(domcontentloaded). Every
      // assertion below is static initial-state content (set at parse time),
      // so no post-load settle is needed.
      await loadLocal(page, c.url);
      await assertInitial(page);
    });
  } else if (c.kind === 'no-match') {
    test(`traffic no-match ${c.url}: locks the no-render state`, async ({ page }) => {
      // The no-match signal is the console log, not a DOM change, so the
      // listener must be attached before navigating (same as no-match.spec.js).
      const noMonLogged = page.waitForEvent('console', {
        predicate: (msg) => msg.text().includes('No Pokémon received by main()'),
        timeout: 20000,
      });
      await loadLocal(page, c.url);
      await noMonLogged;

      // Settle window: main() returned synchronously; nothing re-renders.
      await page.waitForTimeout(500);

      await expect(page.locator('#outTable')).toHaveCount(0);
      expect(await page.evaluate(() => document.getElementById('outputBox').innerHTML)).toBe('');
      expect(await page.evaluate(() => document.getElementById('instructionsBox').innerHTML))
        .toContain('Please enter a valid Pokémon');
    });
  }
}
