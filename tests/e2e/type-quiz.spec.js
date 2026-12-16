// Functional coverage for typeQuiz.html - the Type Quiz.
// Same buildTypeTable.js data + collectInputs() as typeLookup.html, but
// buildTableFrame() renders each matchup slot as a <select> (typeBox: 19
// type options; multBox: 3-4 multiplier options) instead of fixed text.
// checkAnswers() (button1) collects the selects via getAnswers() - which
// pairs type/mult selects per category in DOM order and skips "None" - and
// compares against types[t1] (single) or mergeTypes(t1, t2) (dual),
// reporting through alert(). Playwright surfaces those as dialog events.
//
// Contract notes (read from typeQuiz.html 2026-12-16):
//   - The title is set in buildTableFrame(): "PvP IVs - Type Quiz - <T>" or
//     "<T>/<T2>" - the completion signal for awaitInputs().
//   - Dual mode has NO SE/NVE answer slots in the head row (type1/type2
//     cells take their place) and the merged answerKey empties SE/NVE, so
//     select.SE count is 0 for dual quizzes.
//   - The bottom half emits an NVE typeBox+multBox pair even when the R side
//     is empty (Resist-undefined branch), so every answer entry has a slot.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

// Bug's full matchup card from includes/buildTypeTable.js (independent of the
// page's own data structures - the quiz is checked against these literals).
const BUG_ANSWERS = {
  W: { Fire: '1.6', Flying: '1.6', Rock: '1.6' },
  SE: { Dark: '1.6', Grass: '1.6', Psychic: '1.6' },
  R: { Fighting: '0.625', Ground: '0.625', Grass: '0.625' },
  NVE: { Steel: '0.625', Poison: '0.625', Ghost: '0.625', Flying: '0.625', Fighting: '0.625', Fire: '0.625', Fairy: '0.625' },
};

// Fill every answer slot for a single-type quiz from a literal answer card:
// per category, typeBox selects (19 options) and multBox selects (<=5) appear
// in matching DOM order, so index-aligned assignment reproduces the row
// layout regardless of which side (type-first or mult-first) the row uses.
async function fillAnswers(page, answers) {
  await page.evaluate((card) => {
    for (const [cat, entries] of Object.entries(card)) {
      const sels = Array.from(document.querySelectorAll('#resultsContainer select.' + cat));
      const typeSels = sels.filter((s) => s.options.length > 5);
      const multSels = sels.filter((s) => s.options.length <= 5);
      Object.keys(entries).forEach((type, i) => {
        typeSels[i].value = type;
        multSels[i].value = entries[type];
      });
    }
  }, answers);
}

// Click Check Answers and capture the alert(). The page's alert() is
// synchronous inside the click handler, so it must be accepted AS IT FIRES
// (page.on listener) - awaiting the click before handling the dialog
// deadlocks: the renderer is blocked in alert() and the click ack never
// returns.
async function clickCheckAndReadAlert(page) {
  let message = null;
  const handler = (d) => { message = d.message(); d.accept().catch(() => {}); };
  page.on('dialog', handler);
  await page.click('#button1');
  page.off('dialog', handler);
  return message;
}

test('typeQuiz.html default load builds the Bug answer frame (awaitInputs on ready)', async ({ page }) => {
  await loadLocal(page, '/typeQuiz.html');

  // First <option> is Bug; $(document).ready -> awaitInputs() -> title set.
  await expect(page).toHaveTitle('PvP IVs - Type Quiz - Bug');

  // Bug: topRow = max(W 3, SE 3) = 3, bottomRow = max(R 3, NVE 7) = 7.
  await expect(page.locator('#resultsContainer tr')).toHaveCount(11);

  // One typeBox+multBox pair per answer entry, per category - including the
  // 4 NVE-only bottom rows (NVE pairs outnumber R pairs 7 vs 3).
  await expect(page.locator('#resultsContainer select.W')).toHaveCount(6);
  await expect(page.locator('#resultsContainer select.SE')).toHaveCount(6);
  await expect(page.locator('#resultsContainer select.R')).toHaveCount(6);
  await expect(page.locator('#resultsContainer select.NVE')).toHaveCount(14);

  // Multiplier options are category-appropriate: green-side x1.6/x2.56,
  // red-side x0.625/x0.391/x0.244. Each class holds typeBox+multBox pairs in
  // DOM order (type first), so nth(1) is the first multBox.
  await expect(page.locator('#resultsContainer select.W').nth(1).locator('option').first()).toHaveText('x1.6');
  await expect(page.locator('#resultsContainer select.R').nth(1).locator('option').first()).toHaveText('x0.625');
});

test('typeQuiz.html type switch rebuilds the frame and tracks the title', async ({ page }) => {
  await loadLocal(page, '/typeQuiz.html');
  await expect(page).toHaveTitle('PvP IVs - Type Quiz - Bug');

  // #type change -> awaitInputs() -> collectInputs() -> buildTableFrame().
  await page.selectOption('#type', 'Steel');
  await expect(page).toHaveTitle('PvP IVs - Type Quiz - Steel');

  // Steel: W = Fighting/Fire/Ground (3), SE = Fairy/Ice/Rock (3) -> topRow 3;
  // R = 11 entries vs NVE = 4 -> bottomRow 11, so 1 + 2 + 1 + 11 rows.
  await expect(page.locator('#resultsContainer select.W')).toHaveCount(6);
  await expect(page.locator('#resultsContainer tr')).toHaveCount(15);
});

test('typeQuiz.html dual-type quiz drops the SE column and merges the key', async ({ page }) => {
  await loadLocal(page, '/typeQuiz.html');

  await page.selectOption('#type2', 'Dragon');
  await expect(page).toHaveTitle('PvP IVs - Type Quiz - Bug/Dragon');

  // Dual head row carries the type1/type2 cells instead of SE slots, and the
  // merged answerKey empties SE -> no SE selects anywhere in the frame.
  await expect(page.locator('#resultsContainer select.SE')).toHaveCount(0);

  // Merged W: Bug{Fire,Flying,Rock} + Dragon{Dragon,Fairy,Ice}, MINUS the
  // Fire cancellation - Bug is weak to Fire but Dragon resists it
  // (1.6 * 0.625 = 1.0 -> mergeTypes deletes it from both sides). Result:
  // 5 weakness slot pairs (the quiz never reveals the answers - the slots
  // themselves are the assertion; the merged values are locked in
  // type-lookup.spec.js's dual chart).
  await expect(page.locator('#resultsContainer select.W')).toHaveCount(10);

  // First row: weakness pair, then the two type cells (rowspan), no SE pair.
  const headCells = await page.locator('#resultsContainer tr').first().locator('td').allTextContents();
  expect(headCells).toHaveLength(6); // W-type, W-mult, type1, type2, blank, blank
  expect(headCells[2]).toBe('Bug');
  expect(headCells[3]).toBe('Dragon');
});

test('typeQuiz.html Check Answers with empty selects fails on weakness count', async ({ page }) => {
  await loadLocal(page, '/typeQuiz.html');
  await expect(page).toHaveTitle('PvP IVs - Type Quiz - Bug');

  // Every slot is "None" -> getAnswers() collects 0 weaknesses vs Bug's 3:
  // the count check fires first, before any type/multiplier comparison.
  expect(await clickCheckAndReadAlert(page)).toBe("Looks like Weaknesses aren't all correct, try again!");
});

test('typeQuiz.html Check Answers with the correct Bug card congratulates', async ({ page }) => {
  await loadLocal(page, '/typeQuiz.html');
  await expect(page).toHaveTitle('PvP IVs - Type Quiz - Bug');

  await fillAnswers(page, BUG_ANSWERS);
  expect(await clickCheckAndReadAlert(page)).toBe("Congratulations, that's correct!");
});

test('typeQuiz.html a wrong multiplier is caught after the count checks pass', async ({ page }) => {
  await loadLocal(page, '/typeQuiz.html');
  await expect(page).toHaveTitle('PvP IVs - Type Quiz - Bug');

  // Right types, right counts - but Fire's weakness multiplier off by one
  // step (x2.56 instead of x1.6): the per-entry multiplier loop must catch
  // it with the multiplier-specific message.
  await fillAnswers(page, BUG_ANSWERS);
  await page.evaluate(() => {
    const sels = Array.from(document.querySelectorAll('#resultsContainer select.W'));
    const typeSels = sels.filter((s) => s.options.length > 5);
    const fireIdx = typeSels.findIndex((s) => s.value === 'Fire');
    sels[fireIdx * 2 + 1].value = '2.56'; // the multBox paired with Fire's row
  });
  expect(await clickCheckAndReadAlert(page)).toBe("Looks like Weakness Multipliers aren't all correct, try again!");
});
