// Functional coverage for leagueRanks.html - the League Rankings calculator.
// start() walks every pokeListObj key (recursive setTimeout), ranks each mon
// that passes the league's maxCP filter via calculate() from includes/
// calculate.js, and appends one #outTable row per ranked mon; the table only
// enters the DOM when the walk finishes (feedbackBox then reads "Complete!").
// body onload="checkURI()" auto-starts the walk when a valid URL param
// (cp/max/mega/all/buckets/limit/impossible) is present; the Calculate button
// is the manual path into the same start().
//
// Contract notes (read from leagueRanks.html 2026-12-16):
//   - The title is set synchronously inside start() BEFORE the async walk
//     ("PvP IVs - <League> Rankings (Level <maxLvl>)") and pushState writes
//     the search params back out - both are observable immediately.
//   - Master League (cp=false) has the smallest ranked set (maxCP > 2500
//     filter): a full walk completes in ~8s local (probed 2026-12-16, 529
//     rows), so the completion path is tested end to end here.
//   - maxLvl > 41 adds the XL candy column to the header.
//   - collapsible.js loads async/defer: wait for the function before clicking
//     #advButton (the onclick needs it defined).

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

test('leagueRanks.html idle state: no params, no calculation', async ({ page }) => {
  await loadLocal(page, '/leagueRanks.html');

  // checkURI() finds no query string -> "No inputs detected, awaiting user
  // input": title untouched, placeholder in the output box, no table.
  await expect(page).toHaveTitle('PvP IVs - League Rankings');
  await expect(page.locator('#outputBox')).toContainText('Press Calculate Button to Begin...');
  await expect(page.locator('#outTable')).toHaveCount(0);
});

test('leagueRanks.html URL param auto-starts the full Master League walk', async ({ page }) => {
  test.setTimeout(120000); // full 1229-mon walk ~8s local; headroom for CI
  await loadLocal(page, '/leagueRanks.html?cp=false');

  // checkURI() mapped cp=false onto #league and called start(): title +
  // pushState happen synchronously, before the async walk begins.
  await expect(page).toHaveTitle('PvP IVs - Master League Rankings (Level 51)');
  expect(page.url()).toBe('https://pvpivs.com/leagueRanks.html?cp=false');

  // The walk finishes: feedback says Complete, the table lands in the DOM.
  await expect(page.locator('#feedbackBox')).toContainText('Complete!', { timeout: 90000 });
  await expect(page.locator('#outTable')).toHaveCount(1);

  // Master filter (maxCP > 2500) ranks a few hundred mons; header carries the
  // XL column because maxLvl 51 > 41.
  const headers = await page.locator('#outTable th').allTextContents();
  expect(headers).toEqual(['Dex', 'Mon', 'Lvl', 'CP', 'Atk IV', 'Def IV', 'Sta IV', 'Apr', 'Perfect', 'XL', 'PvP Atk', 'PvP Def', 'PvP HP', 'Stat Prod']);
  expect(await page.locator('#outTable tbody tr').count()).toBeGreaterThan(100);

  // First data row shape: dex, mon, level, CP, IVs, appraisal, perfect%, XL,
  // PvP stats, stat product - 14 cells, none empty.
  const firstRow = await page.locator('#outTable tbody tr').first().locator('td').allTextContents();
  expect(firstRow).toHaveLength(14);
  expect(firstRow.every((c) => c.trim() !== '')).toBe(true);
  expect(Number(firstRow[0])).toBeGreaterThan(0); // Dex
});

test('leagueRanks.html Calculate button runs the same start() (Great League default)', async ({ page }) => {
  await loadLocal(page, '/leagueRanks.html');

  // start() sets title + pushState synchronously; Great League is the default
  // #league option (value 1500 -> omitted from the pushed URL) and maxLvl 51
  // is the default -> only the bare "?" rides along.
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(page).toHaveTitle('PvP IVs - Great League Rankings (Level 51)');
  expect(page.url()).toBe('https://pvpivs.com/leagueRanks.html?');

  // Progress bar is live (percent-width text) + the walk is underway
  // (feedback switches to Calculating). The exact percent is racy - the
  // recursive walk updates it within milliseconds of the click.
  await expect(page.locator('#myBar')).toHaveText(/^\d{1,3}%$/);
  await expect(page.locator('#feedbackBox')).toContainText('Calculating');
  // The table is appended only at the end of the walk - not yet present.
  await expect(page.locator('#outTable')).toHaveCount(0);
});

test('leagueRanks.html invalid-only URL param leaves the page idle', async ({ page }) => {
  // t= enables perf-timing console output but is NOT a validParams trigger:
  // checkURI() must not start the walk.
  await loadLocal(page, '/leagueRanks.html?t=1');
  await page.waitForTimeout(500); // settle window: nothing re-renders

  await expect(page).toHaveTitle('PvP IVs - League Rankings');
  await expect(page.locator('#outputBox')).toContainText('Press Calculate Button to Begin...');
  await expect(page.locator('#outTable')).toHaveCount(0);
});

test('leagueRanks.html Advanced collapsible toggles via advButton', async ({ page }) => {
  await loadLocal(page, '/leagueRanks.html');

  // collapsible.js is async/defer - the onclick needs it defined first.
  await page.waitForFunction(() => typeof collapsible === 'function');
  const panel = page.locator('#advCollapsible');
  await expect(panel).toBeHidden();

  // Open: display block + arrow flips to "up".
  await page.click('#advButton');
  await expect(panel).toBeVisible();
  expect(await page.evaluate(() => document.getElementById('advArrow').classList.contains('up'))).toBe(true);

  // Close: display none + arrow back to "down".
  await page.click('#advButton');
  await expect(panel).toBeHidden();
  expect(await page.evaluate(() => document.getElementById('advArrow').classList.contains('down'))).toBe(true);

  // The advanced controls are the documented start() inputs.
  await expect(page.locator('#mega')).toBeAttached();
  await expect(page.locator('#all')).toBeAttached();
  await expect(page.locator('#buckets')).toBeAttached();
  await expect(page.locator('#impossible')).toBeAttached();
  await expect(page.locator('#limit')).toHaveValue('10');
});
