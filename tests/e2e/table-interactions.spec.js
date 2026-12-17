// Break-detection coverage for post-render table interactions on index.html:
//   addToCompare()    - clicking a ranked row copies its IVs into input rows
//   th sort listener  - anonymous arrow listener installed by main() (line ~967)
//   filterAdjusted()  - stat-filter inputs re-render with filter feedback
//   toggleFamilyEvos()- family checkbox shows/hides the evo-league picker
//   collapsible()     - Advanced section open/close (button + URL auto-open)
//
// None of these outputs land in #outTable bytes at render time, so the
// goldens cannot see them. addToCompare's "already exists" branch was dead
// until fix/e2e-issue-fixes (duplicate check compared a number against
// strings with ===); the double-click test below now locks the feedback
// message as desired behavior.
// Probes: 2026-12-14.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

test('index.html clicking a ranked row adds its IVs as a user row (addToCompare)', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur&cp=1500&r=10');
  await expect(page.locator('#outTable')).toBeVisible();

  // Read the first ranked row's Atk/Def/Stam IV cells, then click the row.
  // (Column layout for this URL: 0 #, 1 Lvl, 2 CP, 3 Atk IV, 4 Def, 5 Stam.)
  const firstRow = page.locator('#outTable tr').nth(1);
  const atk = await firstRow.locator('td').nth(3).innerText();
  const def = await firstRow.locator('td').nth(4).innerText();
  const sta = await firstRow.locator('td').nth(5).innerText();
  await firstRow.locator('td').nth(3).click();

  // addToCompare -> doTheInsert -> main(): the blank default row is replaced
  // by the clicked IVs (doTheInsert's length-2 cleanup removes the default,
  // so exactly one input row remains).
  await expect(page.locator('select.aIV')).toHaveCount(1);
  await expect(page.locator('[id="aIV[0]"]')).toHaveValue(atk);
  await expect(page.locator('[id="dIV[0]"]')).toHaveValue(def);
  await expect(page.locator('[id="sIV[0]"]')).toHaveValue(sta);
});

test('index.html re-clicking a ranked row shows the already-exists feedback instead of duplicating (addToCompare dedupe)', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur&cp=1500&r=10');
  await expect(page.locator('#outTable')).toBeVisible();

  const firstRow = page.locator('#outTable tr').nth(1);
  const atk = await firstRow.locator('td').nth(3).innerText();
  const def = await firstRow.locator('td').nth(4).innerText();
  const sta = await firstRow.locator('td').nth(5).innerText();
  await firstRow.locator('td').nth(3).click();

  // First click inserts the IVs (replacing the blank default row).
  await expect(page.locator('select.aIV')).toHaveCount(1);

  // The insert does not change the ranked spreads, so the first data row
  // still carries the same IVs - click it a second time.
  const again = page.locator('#outTable tr').nth(1);
  await expect(again.locator('td').nth(3)).toHaveText(atk);
  await expect(again.locator('td').nth(4)).toHaveText(def);
  await expect(again.locator('td').nth(5)).toHaveText(sta);
  await again.locator('td').nth(3).click();

  // addToCompare's duplicate check now matches (all three compared as
  // numbers): no second input row, and the feedback reports the duplicate.
  await expect(page.locator('select.aIV')).toHaveCount(1);
  await expect(page.locator('#feedbackBox')).toContainText(atk+"/"+def+"/"+sta+" already exists in comparison IVs");
});

test('index.html clicking the CP header sorts rows by CP (sort listener in main)', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur&cp=1500&r=10');
  await expect(page.locator('#outTable')).toBeVisible();

  await page.locator('#outTable th', { hasText: 'CP' }).first().click();

  // First click sorts ascending (comparer default): every CP >= the previous.
  const cps = [];
  for (let i = 1; i <= 10; i++) {
    cps.push(Number(await page.locator('#outTable tr').nth(i).locator('td').nth(2).innerText()));
  }
  for (let i = 1; i < cps.length; i++) {
    expect(cps[i]).toBeGreaterThanOrEqual(cps[i - 1]);
  }
});

test('index.html raising the attack filter re-renders with filter feedback (filterAdjusted)', async ({ page }) => {
  await loadLocal(page, '/?mon=Totodile&cp=1500&IVs=15_10_5');
  await expect(page.locator('#outTable')).toBeVisible();

  // The stat-filter inputs are rendered by outputUserRanks(); their inline
  // onchange sets mA/mD/mHP, then calls filterAdjusted().
  await page.locator('#atkVal').fill('999');
  await page.press('#atkVal', 'Enter');

  // filterAdjusted() sets filterMod and re-runs main(); with a user IV row
  // present, the feedback box reports the filter outcome. (Exact wording
  // varies with the filter; "stat filter" appears in every variant.)
  await expect(page.locator('#feedbackBox')).toContainText('stat filter');
  await expect(page.locator('#outTable')).toBeVisible();
});

test('index.html family checkbox toggles the evo-league picker (toggleFamilyEvos)', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur');
  await expect(page.locator('#outTable')).toBeVisible();
  // collapsible.js loads async: wait until its function exists before the
  // advButton click (an inline onclick would otherwise throw).
  await page.waitForFunction(() => typeof collapsible === 'function');

  // The family checkbox lives in the Advanced section; open it first.
  await page.locator('#advButton').click();
  await expect(page.locator('#advCollapsible')).toBeVisible();

  const lbl = page.locator('#familyEvoLeagueLbl');
  await expect(lbl).toBeHidden();

  await page.locator('#family').check();
  await expect(lbl).toBeVisible(); // toggleFamilyEvos unhides it

  await page.locator('#family').uncheck();
  await expect(lbl).toBeHidden(); // ...and re-hides it
});

test('index.html Advanced auto-opens for non-default settings + button toggles (collapsible)', async ({ page }) => {
  await loadLocal(page, '/?mon=Totodile&set=111110');
  await expect(page.locator('#outTable')).toBeVisible();

  // checkURI() auto-opens Advanced when the URL carries non-default settings
  // (set=111110 here): display block + arrow flipped to "up". (Runs on body
  // onload, after domcontentloaded - hence the polling expect.)
  await expect
    .poll(() => page.evaluate(() => document.getElementById('advCollapsible').style.display))
    .toBe('block');
  await expect(page.locator('#advArrow')).toHaveClass('arrow up');

  // The button toggles it closed again.
  await page.locator('#advButton').click();
  await expect
    .poll(() => page.evaluate(() => document.getElementById('advCollapsible').style.display))
    .toBe('none');
  await expect(page.locator('#advArrow')).toHaveClass('arrow down');
});

test('index.html Advanced stays closed for a default-settings URL (8-char settings literal)', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur&cp=1500&r=10');
  await expect(page.locator('#outTable')).toBeVisible();

  // No set param -> checkURI's default settings literal ("00000000", 8
  // chars: one per settings[0..7] bit) matches the auto-open check's
  // literal, so Advanced must NOT auto-open. A half-fix that changes one
  // literal without the other (7 vs 8 chars) flips this to open.
  // (#outTable visibility means checkURI + main() already ran.)
  // This test locks the default/negative direction on purpose; the
  // bits-set -> auto-opens direction is the test above (set=111110), and
  // the per-bit render effects (including settings[6] bulk / settings[7]
  // ivBox, which no other test sets) live in render-options.spec.js.
  await expect(page.locator('#advCollapsible')).toBeHidden();
});
