// Functional coverage for typeLookup.html - the Type Chart generator.
// The page is thin HTML around includes/buildTypeTable.js: collectInputs()
// reads the #type/#type2 selects, outputTable() renders the matchup chart
// into #resultsContainer, and the page title tracks the selection
// ("PvP IVs - <T> Type Chart" / "<T>/<T2> Type Chart" - set in
// collectInputs(), so the title is the completion signal).
//
// Contract notes (read from buildTypeTable.js 2026-12-16):
//   - Single type: 4 columns [weakness, xMult, <type>, xMult, superEffective]
//     where SE = types this mon's DEFENSE is super-effective against... i.e.
//     offensive coverage; top half W/SE, padding row, bottom half R/NVE.
//   - Dual type: mergeTypes() multiplies shared W/R entries (Bug+Flying Rock
//     = 1.6*1.6 = 2.56), deletes SE/NVE, re-sorts W/R alphabetically, and the
//     chart drops the SE column for the type2 cell.
//   - jQuery (ajax.googleapis.com) loads live - same allow-through policy as
//     cdnjs/awesomplete on the other pages; blockAds does not touch it.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

test('typeLookup.html default load renders the Bug chart (outputHTML on ready)', async ({ page }) => {
  await loadLocal(page, '/typeLookup.html');

  // First <option> is Bug; $(document).ready -> outputHTML() -> title set.
  await expect(page).toHaveTitle('PvP IVs - Bug Type Chart');

  // Bug: W = Fire/Flying/Rock x1.6, SE = Dark/Grass/Psychic x1.6,
  // R = Fighting/Ground/Grass x0.625, NVE = 7 types -> topRow 3, bottomRow 7.
  const rows = page.locator('#resultsContainer tr');
  await expect(rows).toHaveCount(11); // 1 head + 2 top + 1 padding + 7 bottom

  // First row: weakness | xMult | <type rowspan> | xMult | super-effective.
  await expect(rows.first().locator('td')).toHaveText(['Fire', 'x1.6', 'Bug', 'x1.6', 'Dark']);

  // Bottom half uses red multipliers (resistances / NVE).
  await expect(rows.nth(4).locator('td').first()).toHaveText('Fighting');
  await expect(rows.nth(4).locator('td').nth(1)).toHaveText('x0.625');
});

test('typeLookup.html dual-type selection merges multipliers (mergeTypes)', async ({ page }) => {
  await loadLocal(page, '/typeLookup.html');
  await expect(page).toHaveTitle('PvP IVs - Bug Type Chart');

  // Bug + Flying: shared weakness Rock multiplies 1.6*1.6 = 2.56; merged W
  // re-sorted alphabetically (Electric first); SE column replaced by type2.
  await page.selectOption('#type2', 'Flying');
  await expect(page).toHaveTitle('PvP IVs - Bug/Flying Type Chart');

  // Merged W = Electric/Fire/Flying/Ice 1.6 + Rock 2.56 (5), merged R =
  // Bug/Ground 0.625 + Fighting/Grass 0.391 (4), SE/NVE empty.
  const rows = page.locator('#resultsContainer tr');
  await expect(rows).toHaveCount(10); // 1 head + 4 top + 1 padding + 4 bottom

  await expect(rows.first().locator('td')).toHaveText(['Electric', 'x1.6', 'Bug', 'Flying', '', '']);
  // The merged double-weakness cell (W sorted: Electric, Fire, Flying, Ice,
  // Rock -> Rock is the 5th weakness = row index 4).
  await expect(rows.nth(4).locator('td')).toContainText(['Rock', 'x2.56']);
  // A merged double-resistance cell (R sorted: Bug, Fighting, Grass, Ground
  // -> Fighting is the 2nd resistance, first bottom row after padding).
  await expect(rows.nth(7).locator('td')).toContainText(['Fighting', 'x0.391']);
});

test('typeLookup.html resetting type2 to None restores the single-type chart', async ({ page }) => {
  await loadLocal(page, '/typeLookup.html');
  await page.selectOption('#type2', 'Flying');
  await expect(page).toHaveTitle('PvP IVs - Bug/Flying Type Chart');

  // collectInputs() maps "None" back to "" -> single-type branch, title and
  // chart revert (5-column head row with the SE pair returns).
  await page.selectOption('#type2', 'None');
  await expect(page).toHaveTitle('PvP IVs - Bug Type Chart');

  const rows = page.locator('#resultsContainer tr');
  await expect(rows).toHaveCount(11);
  await expect(rows.first().locator('td')).toHaveText(['Fire', 'x1.6', 'Bug', 'x1.6', 'Dark']);
});
