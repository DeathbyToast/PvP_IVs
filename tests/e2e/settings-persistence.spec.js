// Break-detection coverage for the settings-persistence round trip on
// index.html:
//   saveCurrentSettings() -> setUserPreference()   - write 15 keys to
//       localStorage when the Save checkbox is on
//   checkURI() init block -> checkUserPreference() - restore them on load
// Saved state never lands in #outTable bytes, so the goldens cannot see a
// break here.
// Fixed since the 2026-12-14 probe: "dec" now round-trips as a value (like
// limit/floor/minLvl/maxLvl instead of reading .checked off a number input).
// Known quirk (documented, NOT locked, unchanged by this PR): "save" is not
// one of the 15 persisted keys - the Save checkbox is a button press, not a
// stored setting, so it never survives a reload.
// Probes: 2026-12-14.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

// The exact key list saveCurrentSettings() passes to setUserPreference().
const SAVED_KEYS = [
  'limit', 'league', 'floor', 'minLvl', 'maxLvl', 'cmp', 'cge', 'family',
  'familyEvoLeague', 'dti', 'dust', 'bulk', 'dec', 'mlCP', 'ivBox',
];

test('index.html Save checkbox persists 15 settings into a fresh session (saveCurrentSettings, setUserPreference, checkUserPreference)', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur');
  await expect(page.locator('#outTable')).toBeVisible();

  // The Save checkbox lives in the Advanced section; collapsible.js loads
  // async, so wait for its function before the advButton click.
  await page.waitForFunction(() => typeof collapsible === 'function');
  await page.locator('#advButton').click();
  await expect(page.locator('#advCollapsible')).toBeVisible();

  // Checking Save fires its onchange -> saveCurrentSettings() -> writes
  // all 15 keys (defaults, since nothing was touched yet).
  await page.locator('#save').check();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('limit')))
    .toBe('10');

  const saved = await page.evaluate((keys) => {
    const out = {};
    for (const k of keys) out[k] = localStorage.getItem(k);
    return out;
  }, SAVED_KEYS);
  for (const k of SAVED_KEYS) {
    expect(saved[k]).not.toBeNull();
  }
  // Spot-check the default values (probed 2026-12-14).
  expect(saved.limit).toBe('10');
  expect(saved.league).toBe('Great League');
  expect(saved.familyEvoLeague).toBe('Mirror Selected');
  expect(saved.floor).toBe('0');
  expect(saved.minLvl).toBe('1');
  expect(saved.maxLvl).toBe('51');
  expect(saved.cmp).toBe('false');
  // Fixed: dec saves its .value (a number input has no .checked), so the
  // default "1" round-trips instead of always saving "false".
  expect(saved.dec).toBe('1');

  // Also tick a checkbox setting so the restore path's .checked branch is
  // exercised, not just the .value branch. (Save is already on, so #cmp's
  // oninput -> setUserPreference('cmp') persists it.)
  await page.locator('#cmp').check();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('cmp')))
    .toBe('true');

  // Change a saved setting while Save is still on (#limit's oninput
  // persists it the same way). #dec exercises the new value-based dec
  // branch (setUserPreference/checkUserPreference).
  await page.fill('#limit', '15');
  await page.fill('#dec', '2');

  // Verify restoration in a NEW TAB of the same context: it shares
  // localStorage but starts from a blank form. A plain reload proves
  // nothing here - Chromium restores form control values on reload, so
  // even a fully broken checkUserPreference() passes a reload assertion
  // (probed 2026-12-14: the reload-based check survived a no-op break).
  // ("save" is not among the 15 keys, so the checkbox itself comes back
  // unchecked - quirk, not locked as desired behavior.)
  const page2 = await page.context().newPage();
  await loadLocal(page2, '/?mon=Venusaur');
  await expect(page2.locator('#limit')).toHaveValue('15');
  await expect(page2.locator('#dec')).toHaveValue('2');
  await expect(page2.locator('#cmp')).toBeChecked();
  await expect(page2.locator('#save')).not.toBeChecked();
});