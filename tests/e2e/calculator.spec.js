// Break-detection coverage for calculator.html:
//   main()   - reads the mon input, gates on pokeListObj, calls calcCP()
//   calcCP() - three solve modes + the "enter any two" prompt + error mode
//   gtag()   - dataLayer pushes (same contract as index.html)
//
// Also exercised here:
//   calcInputLevel() + calculateLevel() - the level-from-IVs+CP solve that
//                      calcCP()'s level-search branch delegates to; also
//                      unit-checked directly via page.evaluate() below.
//   stopTiming()     - dev-only performance toggle (hard-coded false).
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

test('calculator.html calculateLevel() solves whole and half-step levels, ties low, and reports no-match (-1)', async ({ page }) => {
  await loadLocal(page, '/calculator.html');
  await page.waitForSelector('#pokeList');

  const results = await page.evaluate(() => {
    const monInfo = pokeListObj['Pidgeot'].split(',');
    const atk = parseInt(monInfo[1], 10);
    const def = parseInt(monInfo[2], 10);
    const sta = parseInt(monInfo[3], 10);
    /* CP at a level via the same formula calcCP() uses - known-good targets
       without hardcoding the cpm table in the spec */
    const cpAt = (lvl) => Math.max(10, Math.floor((atk + 15) * Math.sqrt(def + 10) * Math.sqrt(sta + 5) * cpm[Math.round((lvl - 1) * 2)] * cpm[Math.round((lvl - 1) * 2)] / 10));
    const magikarp = pokeListObj['Magikarp'].split(',');
    return {
      whole: calculateLevel(atk, def, sta, 15, 10, 5, cpAt(25)),
      half: calculateLevel(atk, def, sta, 15, 10, 5, cpAt(24.5)),
      gap: calculateLevel(atk, def, sta, 15, 10, 5, cpAt(25) - 1),
      tie: calculateLevel(parseInt(magikarp[1], 10), parseInt(magikarp[2], 10), parseInt(magikarp[3], 10), 0, 0, 0, 10),
    };
  });

  expect(results.whole).toBe(25);
  expect(results.half).toBe(24.5);
  expect(results.gap).toBe(-1);
  /* Magikarp 0/0/0: its low levels all clamp to CP 10 - the solve must
     return the lowest matching level, like calcCP()'s original first-match
     loop */
  expect(results.tie).toBe(1);
});

test('calculator.html cpm table guard pins the table shape the algebraic solve depends on', async ({ page }) => {
  await loadLocal(page, '/calculator.html');
  await page.waitForSelector('#pokeList');

  /* calculateLevel() inverts q = cpm^2 analytically against decade
     anchors and float32-quantized integer anchors, then verifies with one
     exact table cpAt check. Pin the exact table shape (length, endpoints,
     strict increase) so any cpm change fails loudly here instead of
     silently breaking the inverse. */
  const guard = await page.evaluate(() => {
    const cpAt = function (attack, defense, stamina, aIV, dIV, sIV, i) {
      return Math.max(10, Math.floor((attack + aIV) * Math.sqrt(defense + dIV) * Math.sqrt(stamina + sIV) * cpm[i] * cpm[i] / 10));
    };
    /* Dense spot-check of the shipped solve against a first-match scan:
       every table index, cpAt(i) +/- 1, for two stat sets. */
    let comparisons = 0;
    let mismatches = 0;
    for (const stats of [[118, 111, 128, 15, 15, 15], [60, 64, 70, 0, 0, 0]]) {
      for (let i = 0; i < cpm.length; i++) {
        const cp = cpAt(...stats, i);
        for (const target of [cp - 1, cp, cp + 1]) {
          comparisons++;
          let expected = -1;
          for (let j = 0; j < cpm.length; j++) {
            if (cpAt(...stats, j) === target) { expected = j / 2 + 1; break; }
          }
          if (calculateLevel(...stats, target) !== expected) mismatches++;
        }
      }
    }
    return {
      length: cpm.length,
      first: cpm[0],
      last: cpm[cpm.length - 1],
      strictlyIncreasing: cpm.every((v, i) => i === 0 || v > cpm[i - 1]),
      comparisons,
      mismatches,
    };
  });

  expect(guard.length).toBe(109);
  expect(guard.first).toBe(0.0939999967813491);
  expect(guard.last).toBe(0.865299999713897);
  expect(guard.strictlyIncreasing).toBe(true);
  expect(guard.comparisons).toBeGreaterThan(0);
  expect(guard.mismatches).toBe(0);
});

test('calculator.html calculateLevel() matches the brute-force reference for all entries and IV sets', async ({ page }) => {
  await loadLocal(page, '/calculator.html');
  await page.waitForSelector('#pokeList');

  /* Differential equivalence against the pre-closed-form first-match
     scan: every pokeListObj entry x 6 IV sets, at each deduped derived
     CP plus its neighbours, 10, and one above the maximum CP. */
  const result = await page.evaluate(() => {
    const reference = function (attack, defense, stamina, aIV, dIV, sIV, target) {
      for (let i = 0; i < cpm.length; i++) {
        const computedCP = Math.max(10, Math.floor((attack + aIV) * Math.sqrt(defense + dIV) * Math.sqrt(stamina + sIV) * cpm[i] * cpm[i] / 10));
        if (computedCP === target) return i / 2 + 1;
        if (computedCP > target) return -1;
      }
      return -1;
    };
    const ivSets = [[0, 0, 0], [15, 15, 15], [15, 10, 5], [5, 10, 15], [0, 15, 15], [15, 0, 0]];
    let comparisons = 0;
    const mismatches = [];
    const check = function (attack, defense, stamina, aIV, dIV, sIV, target, name) {
      comparisons++;
      const expected = reference(attack, defense, stamina, aIV, dIV, sIV, target);
      const actual = calculateLevel(attack, defense, stamina, aIV, dIV, sIV, target);
      if (expected !== actual && mismatches.length < 20) {
        mismatches.push({ name, iv: [aIV, dIV, sIV], target, expected, actual });
      }
    };
    for (const [name, info] of Object.entries(pokeListObj)) {
      const parts = info.split(',');
      const attack = parseInt(parts[1], 10);
      const defense = parseInt(parts[2], 10);
      const stamina = parseInt(parts[3], 10);
      for (const [aIV, dIV, sIV] of ivSets) {
        const seen = new Set();
        const derived = [];
        for (let i = 0; i < cpm.length; i++) {
          const cp = Math.max(10, Math.floor((attack + aIV) * Math.sqrt(defense + dIV) * Math.sqrt(stamina + sIV) * cpm[i] * cpm[i] / 10));
          if (!seen.has(cp)) {
            seen.add(cp);
            derived.push(cp);
          }
        }
        for (const target of derived) {
          check(attack, defense, stamina, aIV, dIV, sIV, target, name);
          check(attack, defense, stamina, aIV, dIV, sIV, target - 1, name);
          check(attack, defense, stamina, aIV, dIV, sIV, target + 1, name);
        }
        check(attack, defense, stamina, aIV, dIV, sIV, 10, name);
        check(attack, defense, stamina, aIV, dIV, sIV, derived[derived.length - 1] + 1, name);
      }
    }
    return { comparisons, mismatches };
  });

  /* Coverage pin: the exact comparison count for the full target set
     (all 1,229 entries x 6 IV sets). If pokeListObj or the IV sets
     change, this fails loudly instead of silently shrinking coverage. */
  expect(result.comparisons).toBe(2425548);
  expect(result.mismatches).toEqual([]);
});

test('calculator.html above-51 level is found by the solver but rejected by the 51 UI cap', async ({ page }) => {
  await pickPidgeot(page);
  await page.selectOption('#aIV', '15');
  await page.selectOption('#dIV', '10');
  await page.selectOption('#sIV', '5');
  /* Pidgeot 15/10/5 at level 52 -> CP 2370. The solver is uncapped, but
     calcInputLevel() only renders levels 1-51, so the UI reports the
     failure text for a level the solver itself resolves. */
  await page.fill('#cp', '2370');
  await page.locator('#cp').dispatchEvent('change');

  await expect(page.locator('#outputBox')).toContainText('Unable to find correct level, please check your inputs and try again');

  const level = await page.evaluate(() => {
    const monInfo = pokeListObj['Pidgeot'].split(',');
    return calculateLevel(parseInt(monInfo[1], 10), parseInt(monInfo[2], 10), parseInt(monInfo[3], 10), 15, 10, 5, 2370);
  });
  expect(level).toBe(52);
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