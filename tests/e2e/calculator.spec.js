// Break-detection coverage for calculator.html:
//   main()   - reads the mon input, gates on pokeListObj, calls calcCP()
//   calcCP() - three solve modes + the "enter any two" prompt + error mode
//   gtag()   - dataLayer pushes (same contract as index.html)
//
// Dead code, documented not tested (no reachable trigger exists):
//   calcInputLevel() - references DOM ids that do not exist on this page
//                      (levelAttackIV/levelDefenseIV/levelStaminaIV/
//                      combatPowerInput) and calls calculateLevel(), which
//                      is defined nowhere in the repo; zero callers.
//   stopTiming()     - perfTiming is hardcoded false on this page (no URL
//                      param handling), every call site is guarded by it,
//                      and there is no #timing_outputs div here.
//
// Notes: jQuery loads from code.jquery.com (network; blockAds allows it).
// fill() does NOT fire jQuery's change handler - text inputs need an
// explicit dispatchEvent('change'); selects fire it natively via
// selectOption().
// Probes: 2026-12-14.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

async function pickPidgeot(page) {
  await loadLocal(page, '/calculator.html');
  await page.waitForSelector('#pokeList');
  // Set the value directly (the path checkURI uses on index.html): main()
  // falls back to .value when there is no Awesomplete label.
  await page.evaluate(() => { document.getElementById('pokeList').value = 'Pidgeot'; });
}

test('calculator.html IVs-only prompts for a second input (calcCP enter-any-two branch)', async ({ page }) => {
  await pickPidgeot(page);
  await page.selectOption('#aIV', '15');
  await page.selectOption('#dIV', '10');
  await page.selectOption('#sIV', '5');

  await expect(page.locator('#outputBox')).toContainText('Please enter any two of IVs, level, and CP to continue');
});

test('calculator.html IVs+level solves CP (calcCP CP-solve mode)', async ({ page }) => {
  await pickPidgeot(page);
  await page.selectOption('#aIV', '15');
  await page.selectOption('#dIV', '10');
  await page.selectOption('#sIV', '5');
  await page.selectOption('#level', '25');

  // Pidgeot 15/10/5 at level 25 -> CP 1462 (engine render, captured
  // 2026-12-14). Exact text pins the arithmetic end to end.
  await expect(page.locator('#outputBox')).toHaveText('Pidgeot CP: 1462');
});

test('calculator.html level+CP lists the possible IV sets (calcCP IV-search mode)', async ({ page }) => {
  await pickPidgeot(page);
  await page.selectOption('#aIV', '15');
  await page.selectOption('#dIV', '10');
  await page.selectOption('#sIV', '5');
  await page.selectOption('#level', '25');
  await expect(page.locator('#outputBox')).toHaveText('Pidgeot CP: 1462');

  // Feed the solved CP back with level kept: the IV-search branch lists
  // every IV set matching that CP. fill() alone does not fire jQuery's
  // change handler, so dispatch it explicitly.
  await page.fill('#cp', '1462');
  await page.locator('#cp').dispatchEvent('change');

  const out = page.locator('#outputBox');
  await expect(out).toContainText('Pidgeot Possible IVs:');
  await expect(out).toContainText('[15,10,5]');
});

test('calculator.html IVs+CP solves level (calcCP level-search mode)', async ({ page }) => {
  await pickPidgeot(page);
  await page.selectOption('#aIV', '15');
  await page.selectOption('#dIV', '10');
  await page.selectOption('#sIV', '5');
  await page.fill('#cp', '1462');
  await page.locator('#cp').dispatchEvent('change');

  await expect(page.locator('#outputBox')).toHaveText('Pidgeot Level: 25');
});

test('calculator.html impossible CP reports the search failure (calcCP error mode)', async ({ page }) => {
  await pickPidgeot(page);
  await page.selectOption('#aIV', '15');
  await page.selectOption('#dIV', '10');
  await page.selectOption('#sIV', '5');
  await page.fill('#cp', '9999999');
  await page.locator('#cp').dispatchEvent('change');

  await expect(page.locator('#outputBox')).toContainText('Unable to find correct level, please check your inputs and try again');
});

test('calculator.html unknown mon logs the waiting message (main fallback branch)', async ({ page }) => {
  const logged = [];
  page.on('console', (msg) => logged.push(msg.text()));

  await loadLocal(page, '/calculator.html');
  await page.waitForSelector('#pokeList');
  await page.evaluate(() => { document.getElementById('pokeList').value = 'NotAMon'; });
  // Firing change on an IV select runs main(), which finds no matching
  // pokeListObj key and logs instead of calling calcCP().
  await page.selectOption('#aIV', '15');

  await expect
    .poll(() => logged.some((t) => t.includes('calcCP: Still waiting for pokemon input, read: NotAMon')))
    .toBe(true);
});

test('calculator.html gtag pushes js + config events to dataLayer (gtag)', async ({ page }) => {
  await loadLocal(page, '/calculator.html');

  // Same contract as index.html: each gtag snippet pushes a "js" and a
  // "config" event. Event names only - timestamps and IDs vary per run.
  const events = await page.evaluate(() =>
    (window.dataLayer || [])
      .filter((e) => e && (e[0] === 'js' || e[0] === 'config'))
      .map((e) => e[0])
  );
  expect(events).toContain('js');
  expect(events).toContain('config');
});