// Break-detection coverage for the Awesomplete mon-selection path on
// index.html: selectcomplete calls main(evt.text.label) (line ~277), the
// ONLY path that passes a mon argument to main():
//   resetMonState() - clears IV rows + filters, restores the default row
//   adjustFloors()  - raises IV floor / min level for restricted mons
//
// The URL-driven goldens all call main() with NO argument, so neither of
// these functions can fail there - this file supplies the interaction
// coverage. Each case picks a mon triggering a different adjustFloors
// branch, starting from a page already rendered for another mon WITH one
// user IV row (so resetMonState has something to clear).
// Probes: 2026-12-14 (Dialga: minLvl 20 / floor 1 via the raidOnly list).

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

const CASES = [
  { target: 'Dialga', minLvl: '20', floor: '1', branch: 'raid-only legendary (raidOnly)' },
  { target: 'Mew', minLvl: '15', floor: '10', branch: 'mythical (boxMyth)' },
];

for (const c of CASES) {
  test(`index.html selecting ${c.target} resets mon state + adjusts floors (${c.branch})`, async ({ page }) => {
    await loadLocal(page, '/?mon=Pidgeot&cp=2500&IVs=15_10_5');
    await expect(page.locator('#outTable')).toBeVisible();
    // Sanity: the user IV row exists before the selection.
    await expect(page.locator('[id="aIV[0]"]')).toHaveValue('15');

    // Type into the Awesomplete box and pick the exact-match suggestion -
    // this fires awesomplete-selectcomplete -> main(target). (The regex
    // anchors so "Mew" cannot accidentally pick "Mewtwo".)
    await page.fill('#pokeList', c.target);
    await page
      .locator('.awesomplete li')
      .filter({ hasText: new RegExp('^' + c.target + '$') })
      .first()
      .click();

    // main() finished when the SEO title updates (near the end of main()).
    await expect(page).toHaveTitle(new RegExp('^' + c.target + ' '));
    // adjustFloors(): min level + IV floor raised for this mon class.
    await expect(page.locator('#minLvl')).toHaveValue(c.minLvl);
    await expect(page.locator('#floor')).toHaveValue(c.floor);
    // resetMonState(): the 15/10/5 user row is gone; the blank default row
    // (-/15/15) was re-inserted by doTheInsert().
    await expect(page.locator('select.aIV')).toHaveCount(1);
    await expect(page.locator('[id="aIV[0]"]')).toHaveValue('');
    await expect(page.locator('#outTable')).toBeVisible();
  });
}
