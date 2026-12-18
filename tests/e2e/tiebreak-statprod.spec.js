// Locking test for the ranking tie-break (issue #48): at equal stat product,
// a HIGHER attack stat must rank ABOVE a lower one.
//
// The bug: calculate() builds its sort key as
//   statProd + "." + Math.round(100000 * aSt)
// and sorts numerically. The unpadded Attack decimal compares wrong whenever
// the two values have different digit lengths - round(100000*aSt) is 7 digits
// below Attack 100 and 8 digits at/above it, so ".99..." sorted above
// ".10...". Reporter case: Galarian Stunfisk GL L50 0/14/15 (Atk 99.0)
// ranked #118 above 4/9/15 (Atk 101.7) at identical stat product 2,204,709.
//
// The fix zero-pads the Attack portion to 8 digits, so the decimal compares
// numerically. This spec locks BOTH layers:
//   1. the reporter's exact tied-product pair (4/9/15 must outrank 0/14/15),
//   2. the general invariant over the whole rendered table: within any run of
//      equal-Stat-Prod rows, the displayed PvP Atk is non-increasing (rows
//      sharing a stat product are contiguous in the sorted key order, and the
//      displayed attack can only differ - never increase - down the list).
// Test 2 fails on the pre-fix code (99.0 then 101.7 = an increase), so the
// spec is red without the fix and green with it.
//
// r=300 keeps the reporter's ~#118 pair inside the rendered top-N with head-
// room; the mon is small enough that calculate() stays at its 4096-combo cap.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

const URL = '/?mon=Stunfisk_Galarian&cp=1500&r=300&f=0&min=1&max=51&set=000000&fel=1500';

test('index.html GL Stunfisk_Galarian: equal stat product ranks higher Attack first', async ({ page }) => {
  await loadLocal(page, URL);
  await expect(page.locator('#outTable tr')).toHaveCount(301); // header + 300 ranked rows

  const { header, rows } = await page.locator('#outTable').evaluate((tbl) => {
    const cells = (tr) => Array.from(tr.querySelectorAll('th, td')).map((c) => c.textContent.trim());
    const trs = Array.from(tbl.querySelectorAll('tr'));
    return { header: cells(trs[0]), rows: trs.slice(1).map(cells) };
  });

  // Resolve columns by header text (optional columns - XL, Dust, CMP, Bulk -
  // shift positions; the anchors below are unique in every render shape).
  const iAtkIV = header.indexOf('Atk IV');
  const iStatProd = header.indexOf('Stat Prod');
  const iPvPAtk = header.indexOf('PvP Atk');
  expect(iAtkIV).toBeGreaterThan(-1);
  expect(iStatProd).toBeGreaterThan(-1);
  expect(iPvPAtk).toBeGreaterThan(-1);

  const ivs = (r) => r.slice(iAtkIV, iAtkIV + 3).join('/'); // Atk IV / Def / Stam
  const byIvs = (want) => rows.filter((r) => ivs(r) === want);

  // 1) The reporter's tied-product pair: 4/9/15 (Atk 101.7) must rank above
  //    0/14/15 (Atk 99.0) - and the two must share one Stat Prod value.
  const lowAtk = byIvs('0/14/15');
  const highAtk = byIvs('4/9/15');
  expect(lowAtk, 'row 0/14/15 present in top 300').toHaveLength(1);
  expect(highAtk, 'row 4/9/15 present in top 300').toHaveLength(1);
  expect(lowAtk[0][iStatProd]).toBe(highAtk[0][iStatProd]); // tied stat product
  expect(rows.indexOf(highAtk[0])).toBeLessThan(rows.indexOf(lowAtk[0])); // higher Attack first

  // 2) General invariant: every maximal run of equal-Stat-Prod rows has
  //    non-increasing displayed PvP Atk (numeric).
  let prevProd = null;
  let prevAtk = null;
  for (const r of rows) {
    const prod = r[iStatProd];
    const atk = parseFloat(r[iPvPAtk].replace(/,/g, ''));
    expect(Number.isFinite(atk), `PvP Atk parses: ${r[iPvPAtk]}`).toBe(true);
    if (prod === prevProd) {
      expect(atk <= prevAtk,
        `tied stat product ${prod}: Atk ${prevAtk} must not be outranked by ${atk} (rank row: ${ivs(r)})`).toBe(true);
    }
    prevProd = prod;
    prevAtk = atk;
  }
});

// Owner-supplied repro URL (the reporter's exact pair as user IVs). User IV rows
// render APPENDED in input order, not sorted, so this test compares the RANK
// cells, not row positions: post-fix 4/9/15 (Atk 101.7) must hold the lower
// rank number (#118) than 0/14/15 (Atk 99.0, #119) at the tied stat product.
test('owner repro URL: Stunfisk tied pair - higher Attack takes the lower rank number', async ({ page }) => {
  await loadLocal(page, '/?mon=Stunfisk&r=10&cp=1500&max=50&IVs=0_14_15-4_9_15');
  await page.waitForSelector('#outTable', { timeout: 30000 });

  const { header, rows } = await page.locator('#outTable').evaluate((tbl) => {
    const cells = (tr) => Array.from(tr.querySelectorAll('th, td')).map((c) => c.textContent.trim());
    const trs = Array.from(tbl.querySelectorAll('tr'));
    return { header: cells(trs[0]), rows: trs.slice(1).map(cells) };
  });

  const iRank = header.indexOf('#') > -1 ? header.indexOf('#') : 0;
  const iAtkIV = header.indexOf('Atk IV');
  const iStatProd = header.indexOf('Stat Prod');
  expect(iAtkIV).toBeGreaterThan(-1);
  expect(iStatProd).toBeGreaterThan(-1);

  const byIvs = (want) => rows.filter((r) => r.slice(iAtkIV, iAtkIV + 3).join('/') === want);
  const lowAtk = byIvs('0/14/15');
  const highAtk = byIvs('4/9/15');
  expect(lowAtk, 'row 0/14/15 rendered from IVs= param').toHaveLength(1);
  expect(highAtk, 'row 4/9/15 rendered from IVs= param').toHaveLength(1);
  expect(lowAtk[0][iStatProd]).toBe(highAtk[0][iStatProd]); // tied stat product

  const rank = (r) => parseInt(r[iRank].replace(/,/g, ''), 10);
  expect(rank(highAtk[0]), '4/9/15 (Atk 101.7) must hold the lower rank number than 0/14/15 (Atk 99.0)')
    .toBeLessThan(rank(lowAtk[0]));
});
