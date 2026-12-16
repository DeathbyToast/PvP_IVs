// Break-detection coverage for the IV-input box family on index.html:
//   showIVinput() / hideIVinput()  - textbox visibility contract
//   readIVs()                      - pasted IV text -> one input row per line
//   doTheInsert() / doTheRemoval() - row add/remove via the plus/minus buttons
//   shdwUpdater()                  - shadow checkbox -> re-render w/ shadow flag
//
// Their outputs (visibility styles, input rows, URL search state) never land
// in #outTable bytes, so the byte-goldens cannot see them - each needs its
// own behavioral test. A minimal break of any function below must fail here.
// Probes: 2026-12-14.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

test('index.html IV textbox show/hide contract (showIVinput, hideIVinput)', async ({ page }) => {
  await loadLocal(page, '/');

  // Initial state: "Show" link visible, textarea + "Hide" link hidden.
  await expect(page.locator('#IVinputShow')).toBeVisible();
  await expect(page.locator('#ivInput')).toBeHidden();

  // showIVinput(): textarea + hide-link appear, show-link disappears.
  await page.locator('#IVinputShow').click();
  await expect(page.locator('#ivInput')).toBeVisible();
  await expect(page.locator('#IVinputHide')).toBeVisible();
  await expect(page.locator('#IVinputShow')).toBeHidden();

  // hideIVinput(): reverses everything and unchecks the ivBox setting.
  await page.locator('[id="IVinputHide"]').click();
  await expect(page.locator('#ivInput')).toBeHidden();
  await expect(page.locator('#IVinputShow')).toBeVisible();
  await expect(page.locator('#ivBox')).not.toBeChecked();
});

test('index.html paste-IVs textbox builds one row per line (readIVs, doTheInsert)', async ({ page }) => {
  await loadLocal(page, '/');
  await page.locator('#IVinputShow').click();
  await page.locator('#ivInput').fill('15 12 10\n1 1 1');

  // readIVs() clears the default row, then inserts one row per numeric line
  // via doTheInsert(). (main() inside readIVs exits early: no mon yet.)
  await expect(page.locator('select.aIV')).toHaveCount(2);
  await expect(page.locator('[id="aIV[0]"]')).toHaveValue('15');
  await expect(page.locator('[id="dIV[0]"]')).toHaveValue('12');
  await expect(page.locator('[id="sIV[0]"]')).toHaveValue('10');
  await expect(page.locator('[id="aIV[1]"]')).toHaveValue('1');
});

test('index.html minus buttons remove rows; last removal restores default (doTheRemoval)', async ({ page }) => {
  await loadLocal(page, '/');
  await page.locator('#IVinputShow').click();
  await page.locator('#ivInput').fill('15 12 10\n1 1 1');
  await expect(page.locator('select.aIV')).toHaveCount(2);

  // Remove the second row: the first row survives with its IVs intact.
  await page.locator('[id="minus[1]"]').click();
  await expect(page.locator('select.aIV')).toHaveCount(1);
  await expect(page.locator('[id="aIV[0]"]')).toHaveValue('15');

  // Remove the last row: doTheRemoval re-inserts the blank default row.
  await page.locator('[id="minus[0]"]').click();
  await expect(page.locator('select.aIV')).toHaveCount(1);
  await expect(page.locator('[id="aIV[0]"]')).toHaveValue('');
});

test('index.html shadow checkbox re-renders with shadow flag in URL (shdwUpdater)', async ({ page }) => {
  await loadLocal(page, '/?mon=Venusaur&cp=1500&IVs=15_15_15');
  await expect(page.locator('#outTable')).toBeVisible();

  await page.locator('[id="shdw[0]"]').check();

  // shdwUpdater() syncs the shdw[] state and re-runs main(); main() pushes
  // the search URI, which now carries the shadow flag on the IV set.
  await expect(page).toHaveURL(/IVs=15_15_15_true/);
});
