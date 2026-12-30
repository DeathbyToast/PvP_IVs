// Overflow split opt-in coverage for searchStr.html: when #output exceeds
// 2000 characters, the <2000-char copy boxes in #overflowArea are only
// generated when the splitOverflow checkbox is checked (default off).

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

const GL_TITLE = 'PvP IVs - Venusaur Great League Search String';

// Venusaur Great League, all evolutions at Top 100 (r=100 for every slot),
// default full level range (1-30): probed 3733 chars, splitting into
// [1995, 1738] under the existing split logic. A single-evo default Venusaur
// GL search is only 572 chars, and all-evo Top 10 (2278 chars) splits to a
// 2001-char first box (the split cuts at the last comma within 2001 chars),
// so Top 100 is what gives a >2000-char string whose boxes are all <2000.
// The length guard in each test fails loudly if that stops being true,
// rather than passing vacuously on a short output.
async function loadLongOutput(page) {
  await loadLocal(page, '/searchStr.html?mon=Venusaur&cp=1500&r=100_100_100_100_100_100');
  await expect(page).toHaveTitle(GL_TITLE);
  const length = (await page.locator('#output').inputValue()).length;
  expect(length).toBeGreaterThan(2000);
  return length;
}

test('searchStr.html >2000-char output does not split by default', async ({ page }) => {
  await loadLongOutput(page);

  // Default off: no overflow copy boxes are generated.
  await expect(page.locator('#overflowArea > *')).toHaveCount(0);
  expect(await page.evaluate(() => document.getElementById('splitOverflow').checked)).toBe(false);
});

test('searchStr.html splitOverflow opt-in generates <2000-char boxes', async ({ page }) => {
  await loadLongOutput(page);

  // splitOverflow has oninput="main()"; dispatch input directly and
  // exercise the handler contract - same pattern as allZero/customIVs.
  await page.evaluate(() => {
    const cb = document.getElementById('splitOverflow');
    cb.checked = true;
    cb.dispatchEvent(new Event('input'));
  });

  await expect.poll(async () =>
    page.locator('#overflowArea textarea').count()).toBeGreaterThanOrEqual(2);

  const boxLengths = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#overflowArea textarea')).map((el) => el.value.length));
  expect(boxLengths.length).toBeGreaterThanOrEqual(2);
  for (const length of boxLengths) {
    expect(length).toBeLessThan(2000);
    expect(length).toBeGreaterThan(0);
  }
  // Regeneration left the full string intact in #output.
  expect((await page.locator('#output').inputValue()).length).toBeGreaterThan(2000);
});
