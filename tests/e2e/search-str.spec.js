// Functional coverage for searchStr.html - the Search String generator.
// The owner vets public searchStr PRs against these tests, so they lock the
// generation behavior end to end: checkURI() URL parsing -> main() /
// buildSearchString() -> outputStr()/outputCustomIVsStr() -> #output, plus
// the updateURI() pushState round-trip (mon/cp/r/trash/adv/slMin/slMax/m).
//
// Contract notes (probed 2026-12-16 against the local checkout):
//   - body onload runs checkURI(); updateURI() runs LAST in every build path,
//     so the page title ("PvP IVs - <mon> <League> Search String") is the
//     reliable completion signal for expect() polling.
//   - #output always starts with the BASE mon's dex number (evoVals[0][0]
//     with the "b" baby suffix stripped), then &!i* appraisal-bucket groups.
//   - The r= URL param maps slot j (0-based) to evoCB[j+1] - the base mon
//     (evoVals[0]) has no checkbox and is always implicitly included.
//   - A family mon whose base maxCP exceeds the league cutoff gets a DUPLICATE
//     base entry appended (evoVals.push) so the base itself is searchable;
//     that is why Venusaur's r= string has 6 slots, Machop's 5.
//   - Awesomplete loads from cdnjs (allowed through blockAds, as on prod);
//     selection is driven by fill + click on the exact-match suggestion.
//
// Not locked here (documented, deliberately): the empty addIV/excludeIV
// inputs push a junk [0,null,null] entry into the Raid IV list - it lands in
// the falsePositiveRate summary JSON but never in #output (NaN CPs sort into
// the 4* bucket, which is only emitted as ",4*"). Reported to the owner
// separately; locking it would fight a fix.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

const GL_TITLE = 'PvP IVs - Venusaur Great League Search String';

test('searchStr.html URL-driven build: Venusaur Great League (checkURI -> buildSearchString -> outputStr)', async ({ page }) => {
  await loadLocal(page, '/searchStr.html?mon=Venusaur&cp=1500');

  // updateURI() is the last step of the build; the title is the done signal.
  await expect(page).toHaveTitle(GL_TITLE);

  // Base dex first (Bulbasaur "1"), then the 1* appraisal bucket groups and
  // the CP matching string for Venusaur's top-10 Great League IVs.
  await expect(page.locator('#output'))
    .toHaveValue(/^1&!1\*,0-1attack&!1\*,2-4defense&!1\*,2-4hp&!1\*,cp\d/);

  // URL round-trip: 6 r= slots (Ivysaur, Venusaur, Mega_Venusaur, base
  // duplicate, + padding) - only the selected mon's slot carries its limit.
  expect(page.url()).toBe('https://pvpivs.com/searchStr.html?mon=Venusaur&cp=1500&r=f_10_f_f_f_f');

  // Summary locks the rank computation (calculate() top-10 Great) + fpRate.
  const summary = page.locator('#outputSummaryBox');
  await expect(summary)
    .toContainText('String finds Level 1-30 Bulbasaur as Top 10 Venusaur for Great League up to PvP Level 51.');
  await expect(summary).toContainText('match success rate');

  // UI state: help text hidden, family target dropdown populated with the
  // selected mon's base, and only the Venusaur evolution box checked.
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('getStarted')).display)).toBe('none');
  await expect(page.locator('#target')).toHaveValue('Bulbasaur');
  expect(await page.locator('#target option').allTextContents())
    .toEqual(['Venusaur', 'Bulbasaur', 'Ivysaur', 'Mega_Venusaur']);
  expect(await page.evaluate(() => [1, 2, 3, 4].map((i) => document.getElementById('evoCB[' + i + ']').checked)))
    .toEqual([false, true, false, false]);
});

test('searchStr.html Awesomplete selection fires main(mon): Machop', async ({ page }) => {
  await loadLocal(page, '/searchStr.html');
  await page.waitForSelector('#pokeList');

  // fill + click on the anchored suggestion fires awesomplete-selectcomplete
  // -> main("Machop") - the only path that passes a mon argument (same
  // pattern as mon-selection.spec.js on index.html).
  await page.fill('#pokeList', 'Machop');
  await page.locator('.awesomplete li').filter({ hasText: /^Machop$/ }).first().click();

  await expect(page).toHaveTitle('PvP IVs - Machop Great League Search String');

  // Machop dex 66; the auto-checked box is the base-duplicate slot (mon is
  // evoVals[0], so buildSearchString checks evoCB at the appended duplicate).
  await expect(page.locator('#output')).toHaveValue(/^66&!3\*,/);
  expect(page.url()).toBe('https://pvpivs.com/searchStr.html?mon=Machop&cp=1500&r=f_f_10_f_f');
  await expect(page.locator('#outputSummaryBox'))
    .toContainText('String finds Level 1-30 Machop as Top 10 Machop for Great League up to PvP Level 51.');
  await expect(page.locator('#target')).toHaveValue('Machop');
});

test('searchStr.html league switch rebuilds the string for Ultra League', async ({ page }) => {
  await loadLocal(page, '/searchStr.html?mon=Venusaur&cp=1500');
  await expect(page).toHaveTitle(GL_TITLE);
  const glOutput = await page.locator('#output').inputValue();

  // The league <select> has oninput="main(Awesomplete.input)"; selectOption
  // fires input natively (same note as calculator.spec.js re: jQuery pages).
  await page.selectOption('#league', '2500');

  await expect(page).toHaveTitle('PvP IVs - Venusaur Ultra League Search String');
  // No base duplicate in Ultra (Bulbasaur maxCP < 2000 cutoff): 5 r= slots.
  expect(page.url()).toBe('https://pvpivs.com/searchStr.html?mon=Venusaur&cp=2500&r=f_10_f_f_f');
  await expect(page.locator('#outputSummaryBox'))
    .toContainText('Top 10 Venusaur for Ultra League up to PvP Level 51.');

  // The string actually changed: more CP values fit under the 2500 cap.
  const ulOutput = await page.locator('#output').inputValue();
  expect(ulOutput).not.toBe(glOutput);
  expect(ulOutput.length).toBeGreaterThan(glOutput.length);
});

test('searchStr.html allZero mode outputs the 0% IV string (findAllZeros)', async ({ page }) => {
  await loadLocal(page, '/searchStr.html?mon=Venusaur&cp=1500');
  await expect(page).toHaveTitle(GL_TITLE);

  // allZero has oninput="main()"; dispatch input directly (the checkbox sits
  // inside the collapsed Advanced section - clicking would need the
  // collapsible opened, and the handler is the contract under test).
  await page.evaluate(() => {
    const cb = document.getElementById('allZero');
    cb.checked = true;
    cb.dispatchEvent(new Event('input'));
  });

  // findAllZeros() bypasses rankings entirely: exact lang-templated string.
  await expect(page.locator('#output')).toHaveValue('0attack&0defense&0hp');
  await expect(page).toHaveTitle('PvP IVs - Zero 0% IV Search String');
  await expect(page.locator('#outputSummaryBox'))
    .toContainText("This string ignores PvP rankings, and only finds 0% IV (0/0/0) mon.");
  // updateURI(false, 0): mon serializes as "false", adv binary flags allZero.
  expect(page.url()).toContain('mon=false&cp=1500');
  expect(page.url()).toContain('adv=0111');
});

test('searchStr.html trash string flips appraisal buckets and appends exclusions', async ({ page }) => {
  await loadLocal(page, '/searchStr.html?mon=Venusaur&cp=1500');
  await expect(page).toHaveTitle(GL_TITLE);

  await page.evaluate(() => {
    const cb = document.getElementById('trash');
    cb.checked = true;
    cb.dispatchEvent(new Event('input'));
  });

  // Trash mode: buckets flipped (0-1attack -> 2-4attack ...), inverted CP/HP
  // ranges, and the default exclusions (15-15-15 via &!4*, 0-0-0 via the
  // &1-4* triple) appended at the very end.
  const out = page.locator('#output');
  await expect(out).toHaveValue(/^1&!1\*,2-4attack,0-1defense,0-1hp,cp\d/);
  await expect.poll(async () => (await out.inputValue()).endsWith('&!4*&1-4attack,1-4defense,1-4hp')).toBe(true);

  // Exclude-from-trash panel revealed; summary speaks trash.
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('trashAdv')).display)).toBe('block');
  await expect(page.locator('#outputSummaryBox'))
    .toContainText('String trashes Level 1-30 Bulbasaur except perfect IV (15/15/15) and zero IV (0/0/0)');

  // Default trash settings encode to "111000000" -> updateURI omits &trash.
  expect(page.url()).not.toContain('&trash=');
});

test('searchStr.html custom IV mode outputs outputCustomIVsStr (advanced section)', async ({ page }) => {
  await loadLocal(page, '/searchStr.html?mon=Venusaur&cp=1500');
  await expect(page).toHaveTitle(GL_TITLE);

  await page.evaluate(() => {
    const cb = document.getElementById('customIVs');
    cb.checked = true;
    cb.dispatchEvent(new Event('input'));
  });

  // Custom IV input box revealed; buildSearchString short-circuits to
  // outputCustomIVsStr() with the default IVentry spreads.
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('IVentry')).display)).toBe('inline-block');
  await expect(page.locator('#output'))
    .toHaveValue(/^1&!0\*,1attack&!0\*,1defense&!0\*,1-2hp&!0\*,cp\d/);

  // The >90% false-positive warning + the parsed IV spreads in the summary.
  const summary = page.locator('#outputSummaryBox');
  await expect(summary).toContainText('very high false positive rate');
  await expect(summary).toContainText('This string finds Bulbasaur with IVs: [["11","12","13"],["4","5","6"],["1","2","3"]]');

  // updateURI(mon, 0): adv binary reflects customIVs, IVentry rides along.
  expect(page.url()).toContain('adv=1011');
  expect(page.url()).toContain('IVentry=11/12/13,4-5-6%201+2+3');
});

test('searchStr.html Raid league mode builds the raid IV string', async ({ page }) => {
  await loadLocal(page, '/searchStr.html?mon=Venusaur&cp=1500');
  await expect(page).toHaveTitle(GL_TITLE);

  await page.selectOption('#league', 'Raid');

  // Raid branch: minimum-IV panel + override panel revealed, raidIVs built
  // from ivLim (default 42 = "93%"), output via outputCustomIVsStr.
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('RaidlimitDiv')).display)).toBe('inline-block');
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('RaidOverrideDiv')).display)).toBe('inline-block');
  await expect(page).toHaveTitle('PvP IVs - Venusaur Raid / Hatch Search String');

  // encodeSettings() skips r= for Raid; the raid limits ride as own params.
  expect(page.url()).toBe('https://pvpivs.com/searchStr.html?mon=Venusaur&cp=Raid&r=&ivLim=42');

  // 3* bucket first (IV sums 42-44), empty 0*-2* buckets and the 4* marker
  // (15/15/15 is in the raid set) at the tail.
  const out = page.locator('#output');
  await expect(out).toHaveValue(/^1&!3\*,3-4attack&!3\*,3-4defense&!3\*,3-4hp&!3\*,cp\d/);
  await expect.poll(async () => (await out.inputValue()).endsWith('&!0*&!1*&!2*,4*')).toBe(true);
  await expect(page.locator('#outputSummaryBox')).toContainText('This string finds Bulbasaur with IVs:');
});

test('searchStr.html unchecking every evolution box locks the no-evo error path', async ({ page }) => {
  await loadLocal(page, '/searchStr.html?mon=Venusaur&cp=1500');
  await expect(page).toHaveTitle(GL_TITLE);

  // evoCB checkboxes use onclick="main()"; uncheck() is a real click. With
  // nothing checked and newMon=false, buildSearchString() bails to errorBox
  // and clears #output (the "No Evo(s) selected!" contract).
  await page.locator('#evoCB\\[2\\]').uncheck();

  await expect(page.locator('#errorBox'))
    .toContainText('ERROR: No Evo(s) selected! Please check at least one box above (Venusaur,Bulbasaur,Ivysaur,Mega_Venusaur) and try again.');
  await expect(page.locator('#output')).toHaveValue('');
  await expect(page.locator('#outputSummaryBox')).toHaveText('');
});

test('searchStr.html case-variant mon logs the waiting message and stays idle', async ({ page }) => {
  // Same case-variant quirk as index.html's PidgEot no-match contract:
  // checkURI() sets the input, hides the help text, then the exact-match
  // gate rejects it - console log, no render, no pushState. Lock the log
  // before navigating (the signal is a console message, not a DOM change).
  const noMonLogged = page.waitForEvent('console', {
    predicate: (msg) => msg.text().includes("checkURI: No Pokémon detected, awaiting user input"),
    timeout: 20000,
  });
  await loadLocal(page, '/searchStr.html?mon=PidgEot&cp=1500');
  await noMonLogged;
  await page.waitForTimeout(500); // settle window: nothing re-renders

  await expect(page.locator('#output')).toHaveValue('');
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('targetDiv')).display)).toBe('none');
  await expect(page).toHaveTitle('PvP IVs - Search Strings'); // updateURI never ran
  expect(page.url()).toBe('https://pvpivs.com/searchStr.html?mon=PidgEot&cp=1500'); // no pushState
});

test('searchStr.html slMin/slMax/m URL params round-trip through the build', async ({ page }) => {
  // m=40 caps the PvP level, slMin/slMax narrow the search-level window;
  // all three must survive checkURI() -> build and come back via updateURI().
  await loadLocal(page, '/searchStr.html?mon=Bulbasaur&cp=1500&slMin=20&slMax=25&m=40');

  await expect(page).toHaveTitle('PvP IVs - Bulbasaur Great League Search String');
  expect(page.url())
    .toBe('https://pvpivs.com/searchStr.html?mon=Bulbasaur&cp=1500&r=f_f_f_10_f_f&m=40&slMin=20&slMax=25');
  await expect(page.locator('#outputSummaryBox'))
    .toContainText('String finds Level 20-25 Bulbasaur as Top 10 Bulbasaur for Great League up to PvP Level 40.');

  // Narrow window + m=40: the string is short; empty 0*-2* buckets and the
  // 4* (hundo) marker close it out.
  const out = page.locator('#output');
  await expect(out).toHaveValue(/^1&!3\*,3-4attack&!3\*,3-4defense&!3\*,3-4hp&!3\*,cp\d/);
  await expect.poll(async () => (await out.inputValue()).endsWith('&!0*&!1*&!2*,4*')).toBe(true);
});

// Inclusive Search Level ranges (issue #128): the CP/HP collection loops now
// include slMax (k<=slMax), so a window's highest level is searched and
// equal min/max ranges (L1-L1) generate real strings instead of a degenerate
// exclusion-only string with an "Infinity%" match rate. Invalid ranges
// (empty select value or min > max) bail with a static error instead.
// Builds on the approach from community PR #152 (its level-range validation;
// the inclusive-max loop change its diff was missing, per the 2026-12-16 vet).

test('searchStr.html equal L1-L1 range generates a real string (#128 golden)', async ({ page }) => {
  // The issue's own URL (?mon=Clodsire&cp=1500&r=1_f_f&slMax=1, i.e. the
  // L1-L1 window): pre-fix the exclusive loops collected nothing and the
  // page rendered the degenerate "194&poison&!0*&!1*&!2*&!3*" with an
  // Infinity% match rate. The fix collects the window's single level, so
  // the string carries real CP/HP tokens (cp10/hp14 = the base mon's CP/HP
  // at the lowest search level) and a finite match rate. Head-locked rather
  // than full-value: the hundo exclusion from the stacked fix appends at the
  // tail once both changes are in not-minified.
  await loadLocal(page, '/searchStr.html?mon=Clodsire&cp=1500&r=1_f_f&slMax=1');
  await expect(page).toHaveTitle('PvP IVs - Clodsire Great League Search String');
  const summary = page.locator('#outputSummaryBox');
  await expect(summary)
    .toContainText('String finds Level 1-1 Wooper_Paldean as Top 1 Clodsire for Great League');
  await expect(summary).not.toContainText('Infinity');
  const out = page.locator('#output');
  await expect(out).toHaveValue(/^194&poison&!1\*,0attack&!1\*,3defense&!1\*,3hp&!1\*,cp10/);
  const value = await out.inputValue();
  expect(value).toContain('hp14');
  expect(value).not.toContain('Infinity');
});

test('searchStr.html invalid Search Level range shows a static error (#128)', async ({ page }) => {
  // slMin=5 > slMax=3: pre-fix the exclusive loops ran zero times and the
  // page rendered a garbage "Level 5-3" string with an Infinity% match rate.
  // The validation bails before generation: static error text (user input is
  // never echoed), empty output and summary. The title never changes on this
  // path (the build bails before updateURI), so errorBox is the done signal.
  await loadLocal(page, '/searchStr.html?mon=Venusaur&cp=1500&slMin=5&slMax=3');
  await expect(page.locator('#errorBox')).toContainText('ERROR: Invalid Search Level range');
  await expect(page.locator('#output')).toHaveValue('');
  await expect(page.locator('#outputSummaryBox')).toHaveText('');
});

test('searchStr.html normal range now includes the highest search level (#128)', async ({ page }) => {
  // Bulbasaur GL, window 20-25: pre-fix the CP group ended at cp761 and the
  // HP group at hp84-93 (levels 20-24 only); with the inclusive loops the
  // level-25 tokens cp793/hp84-95 join the string. These exact tokens are
  // drift-sensitive by design - they come from the CPM/stat tables - so a
  // change here means the generation tables moved and needs review.
  await loadLocal(page, '/searchStr.html?mon=Bulbasaur&cp=1500&slMin=20&slMax=25');
  await expect(page).toHaveTitle('PvP IVs - Bulbasaur Great League Search String');
  await expect(page.locator('#outputSummaryBox'))
    .toContainText('String finds Level 20-25 Bulbasaur as Top 10 Bulbasaur for Great League up to PvP Level 51.');
  const out = page.locator('#output');
  await expect(out).toHaveValue(/^1&!3\*,3-4attack&!3\*,3-4defense&!3\*,3-4hp&!3\*,cp\d/);
  const value = await out.inputValue();
  expect(value).toContain('cp793');
  expect(value).toContain('hp84-95');
});

test('searchStr.html r= param maps slot j to evoCB[j+1] and sums multi-evo ranks', async ({ page }) => {
  // Pidgeot family sorts to [Pidgey, Pidgeotto, Pidgeot, Mega_Pidgeot].
  // r=f_f_10_f checks slot j=2 -> evoCB[3] (Mega_Pidgeot, GL limit 10);
  // the selected mon (Pidgeot, evoCB[2]) is checked by the mon match itself.
  await loadLocal(page, '/searchStr.html?mon=Pidgeot&cp=1500&r=f_f_10_f');

  await expect(page).toHaveTitle('PvP IVs - Pidgeot Great League Search String');
  expect(await page.evaluate(() => [1, 2, 3, 4].map((i) => document.getElementById('evoCB[' + i + ']').checked)))
    .toEqual([false, true, true, false]);

  // Both checked evos contribute ranks: Pidgeot top-10 AND Mega_Pidgeot
  // top-10 (20 target IVs in the fpRate line).
  await expect(page.locator('#outputSummaryBox'))
    .toContainText('String finds Level 1-30 Pidgey as Top 10 Pidgeot for Great, and Top 10 Mega_Pidgeot for Great League up to PvP Level 51.');
  await expect(page.locator('#outputSummaryBox')).toContainText('finding 20 target IVs');

  // Round-trip: both checked slots carry their limits back out.
  expect(page.url()).toBe('https://pvpivs.com/searchStr.html?mon=Pidgeot&cp=1500&r=f_10_10_f_f');
  // Base dex first (Pidgey 16).
  await expect(page.locator('#output')).toHaveValue(/^16&!/);
});

test('index.html generated trash link carries trash=111000000 and no dead set= param', async ({ page }) => {
  // outputUserRanks() emits one "Generate ... to Trash below Rank <rIV[i]>"
  // link per rIV entry when !filterMod; each must land searchStr.html in
  // trash mode, not NORMAL mode. The old href ended in &set=10100, which
  // searchStr.html has no checkURI case for (set= is index.html's own
  // param), so the link text promised trash but the page loaded normally.
  // IVs are required to reach the links at all: outputUserRanks() only
  // builds searchLink when the last user IV row is complete
  // (aIV/dIV/sIV all truthy, index.html:776), and the default row's
  // attack select is blank - without IVs the render has zero trash links.
  // rIV holds the GLOBAL rank of each user IV row (getMonRank, not
  // 1..limit): 0_14_11 is Venusaur Great rank 1 and 1_10_13 is rank 10
  // (tests/goldens/index-venusaur-great-r10-h6c57fb9a.html), so two
  // user rows produce two trash links.
  await loadLocal(page, '/?mon=Venusaur&cp=1500&r=10&IVs=0_14_11-1_10_13');
  await expect(page.locator('#outTable')).toBeVisible();
  await expect(page).toHaveTitle(/^Venusaur /);

  const trashLinks = page
    .locator('a')
    .filter({ hasText: /^Generate Venusaur Search String to Trash below Rank \d+$/ });
  await expect(trashLinks.first()).toBeVisible();
  await expect(trashLinks).toHaveCount(2); // one per user IV row

  // Every generated trash link is in the fixed form: trash=111000000
  // (the page's manual trash default) and no dead set= param.
  const hrefs = await trashLinks.evaluateAll((els) => els.map((el) => el.getAttribute('href')));
  expect(hrefs.length).toBeGreaterThan(0);
  for (const href of hrefs) {
    expect(href).toMatch(/^https:\/\/pvpivs\.com\/searchStr\.html\?mon=Venusaur&cp=1500&r=\d+&trash=111000000$/);
  }

  const rank10 = page
    .locator('a')
    .filter({ hasText: 'Generate Venusaur Search String to Trash below Rank 10' });
  await expect(rank10).toHaveCount(1);
  await expect(rank10).toHaveAttribute(
    'href',
    'https://pvpivs.com/searchStr.html?mon=Venusaur&cp=1500&r=10&trash=111000000',
  );
});

test('searchStr.html loads the generated trash form in trash mode', async ({ page }) => {
  // The receiving side of the index.html trash link: trash=111000000
  // (trash on, excludeHundo + excludeZero on, the rest off) must build
  // exactly the manual-toggle trash string from the test above.
  await loadLocal(page, '/searchStr.html?mon=Venusaur&cp=1500&r=10&trash=111000000');

  await expect(page).toHaveTitle(GL_TITLE);

  expect(await page.locator('#trash').isChecked()).toBe(true);
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('trashAdv')).display)).toBe('block');

  // Appraisal flipped, hundo + zero exclusions appended (111000000).
  const out = page.locator('#output');
  await expect(out).toHaveValue(/^1&!1\*,2-4attack,0-1defense,0-1hp,cp\d/);
  await expect.poll(async () => (await out.inputValue()).endsWith('&!4*&1-4attack,1-4defense,1-4hp')).toBe(true);

  await expect(page.locator('#outputSummaryBox'))
    .toContainText('String trashes Level 1-30 Bulbasaur except perfect IV (15/15/15) and zero IV (0/0/0)');

  // Round-trip: 111000000 is the canonical default, so updateURI omits
  // &trash; the generated link's r=10 is a single slot, which checkURI
  // maps to evoCB[1] (Ivysaur, GL limit 10) while buildSearchString
  // auto-checks the selected mon's slot evoCB[2] (Venusaur, default GL
  // limit 10) - encodeSettings therefore re-serializes r= as
  // 10_10_f_f_f_f (6 slots, as in the no-r Venusaur build).
  expect(page.url()).not.toContain('&trash=');
  expect(page.url()).not.toContain('set=');
  expect(page.url()).toBe('https://pvpivs.com/searchStr.html?mon=Venusaur&cp=1500&r=10_10_f_f_f_f');
});
