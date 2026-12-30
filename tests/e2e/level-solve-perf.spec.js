// Perf experiment (#92): closed-form vs binary-search level-from-CP lookup.
//
// BYTE-IDENTICAL in both worktrees by design. Each run writes its own
// test-results/level-solve-perf.json (gitignored); compare the two JSONs
// (and the results.md summary built from them) - never edit this file in
// only one worktree.
//
// Method
// ------
// 1. Input set: real rank rows from index.html's own generated tables.
//    For each URL below, sample ranks 1,2,5,10,20,50,100,200 from
//    #outTable (cols 0 #, 1 Lvl, 2 CP, 3 Atk IV, 4 Def, 5 Stam).
//    The row's level is ground truth for calculateLevel().
//    Base stats come from pokeListObj on calculator.html.
// 2. Built-in timing (primary): perfTiming=true (set via page.evaluate;
//    calculator.html has no URL switch for it), inputs set in-page, then
//    calcCP(mon) - the exact function main() calls - is invoked and
//    stopTiming(T0, "calcCP") is parsed from its output. stopTiming()
//    writes to #timing_outputs, which does NOT exist in calculator.html
//    (it would throw after its console.log), so the harness injects that
//    empty div first; the timed region itself is untouched. 20 reps/case,
//    per-case median/min/max/total reported. NOTE: stopTiming rounds to
//    0.1ms, so this channel can only resolve calcCP-level overhead.
// 3. High-resolution direct timing (supplemental, same cases): in-page
//    batches of 20000 calculateLevel() calls, 20 batches/case, per-call ms
//    = batch ms / 20000, median of batches. performance.now() here is
//    quantized to 0.1ms steps (probed: 200-call batches read 0), so the
//    batch must be large enough to span several steps; this resolves the
//    sub-0.1ms algorithm difference the built-in 0.1ms rounding hides.
// 4. 51+ supplementary: rank rows cap at level 51 (index maxLvl), and
//    calcInputLevel() only renders 1-51, so levels 52-55 are generated
//    directly (CP derived with the same formula calcCP uses, as in
//    calculator.spec.js) and timed with the direct method only.
//    Flagged as supplementary, not rank rows.
//
// Bands partition every level: <15, <=20, <=30, <=40, <=51, >51.

const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

const URLS = [
  '/?mon=Venusaur&cp=500&r=200',     // heavy mon, Little League -> ~7
  '/?mon=Snorlax&cp=500&r=200',      // heavy mon, Little League -> ~6
  '/?mon=Azumarill&cp=500&r=200',    // -> ~12.5
  '/?mon=Totodile&cp=500&r=200',     // -> ~17-18
  '/?mon=Mamoswine&cp=1500&r=200',   // -> ~17
  '/?mon=Feraligatr&cp=1500&r=200',  // -> ~20
  '/?mon=Venusaur&cp=1500&r=200',    // Great League -> ~21
  '/?mon=Pidgeot&cp=1500&r=200',     // Great League -> ~27
  '/?mon=Virizion&cp=2500&r=200',    // Ultra League -> ~32-33
  '/?mon=Feraligatr&cp=2500&r=200',  // Ultra League -> ~36
  '/?mon=Venusaur&cp=2500&r=200',    // Ultra League -> ~39-41.5
  '/?mon=Azumarill&cp=1500&r=200',   // light mon, Great League -> ~46-48.5
  '/?mon=Totodile&cp=1500&r=200',    // light mon, capped -> 51
  '/?mon=Pidgeot&cp=2500&r=200',     // capped -> 51
  '/?mon=Bulbasaur&cp=1500&r=200',   // capped -> 51
];
const RANKS = [1, 2, 5, 10, 20, 50, 100, 200];
const BUILTIN_REPS = 50;
const DIRECT_BATCHES = 20;
const DIRECT_BATCH_SIZE = 20000;

function bandOf(lvl) {
  if (lvl < 15) return '4-14';
  if (lvl <= 20) return '15-20';
  if (lvl <= 30) return '21-30';
  if (lvl <= 40) return '30-40';
  if (lvl <= 51) return '40-51';
  return '51+';
}
function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}
function statsOf(xs) {
  return { median: median(xs), min: Math.min(...xs), max: Math.max(...xs), total: xs.reduce((a, b) => a + b, 0) };
}
function bandSummary(cases, get) {
  const out = {};
  for (const c of cases) {
    const b = c.band;
    out[b] = out[b] || { n: 0, correct: 0, medians: [] };
    out[b].n++;
    if (get(c).correct) out[b].correct++;
    out[b].medians.push(get(c).median);
  }
  for (const b of Object.keys(out)) {
    const s = statsOf(out[b].medians);
    out[b] = { n: out[b].n, correct: out[b].correct, medianOfMedians: s.median, sumOfMedians: s.total, minOfMedians: s.min, maxOfMedians: s.max };
  }
  return out;
}

test('level-solve-perf: built-in + direct timing of calculateLevel across level bands', async ({ page }) => {
  test.setTimeout(900000);

  // ---- 1. Collect rank-row inputs from index.html -------------------------
  const cases = [];
  for (const url of URLS) {
    await loadLocal(page, url);
    await expect(page.locator('#outTable tr')).toHaveCount(201, { timeout: 20000 });
    const rows = await page.evaluate(() => {
      const trs = [...document.querySelectorAll('#outTable tr')];
      const header = [...trs[0].cells].map((c) => c.innerText.trim());
      return {
        header,
        rows: trs.slice(1).map((r) => [...r.cells].slice(0, 6).map((c) => c.innerText.trim())),
      };
    });
    expect(rows.header.slice(0, 6)).toEqual(['#', 'Lvl', 'CP', 'Atk IV', 'Def', 'Stam']);
    const mon = new URLSearchParams(url.split('?')[1]).get('mon');
    for (const rank of RANKS) {
      const row = rows.rows[rank - 1];
      expect(row, `${url} rank ${rank}`).toBeTruthy();
      expect(Number(row[0])).toBe(rank);
      cases.push({
        mon, sourceUrl: url, rank,
        expectedLevel: Number(row[1]),
        cp: Number(row[2]),
        aIV: Number(row[3]), dIV: Number(row[4]), sIV: Number(row[5]),
      });
    }
  }
  for (const c of cases) c.band = bandOf(c.expectedLevel);

  // ---- Calculator page: base stats + build detection ----------------------
  await loadLocal(page, '/calculator.html');
  await page.waitForSelector('#pokeList');
  await page.waitForFunction(
    () => typeof calculateLevel === 'function' && typeof calcCP === 'function' &&
      typeof pokeListObj !== 'undefined' && Object.keys(pokeListObj).length > 1000 && typeof window.$ === 'function',
    null, { timeout: 20000 });
  const buildDetected = await page.evaluate(() =>
    typeof cpmIndexEstimate === 'function' ? 'closed-form' : 'binary-search');
  const statsByMon = await page.evaluate((mons) => {
    const out = {};
    for (const m of mons) {
      const p = pokeListObj[m].split(',');
      out[m] = { atk: parseInt(p[1], 10), def: parseInt(p[2], 10), sta: parseInt(p[3], 10) };
    }
    return out;
  }, [...new Set(cases.map((c) => c.mon))]);
  for (const c of cases) Object.assign(c, statsByMon[c.mon]);

  // ---- 2. Built-in perfTiming via calcCP / stopTiming ---------------------
  const builtin = await page.evaluate(({ cases, reps }) => {
    perfTiming = true;
    if (!document.getElementById('timing_outputs')) {
      const d = document.createElement('div');
      d.id = 'timing_outputs';
      document.body.appendChild(d);
    }
    const set = (id, v) => { document.getElementById(id).value = String(v); };
    return cases.map((c) => {
      const times = [];
      const returned = [];
      // One discarded warmup solve (JIT / first-call effects, not recorded).
      set('pokeList', c.mon); set('aIV', c.aIV); set('dIV', c.dIV); set('sIV', c.sIV);
      set('level', ''); set('cp', c.cp); set('hp', '');
      calcCP(c.mon);
      for (let i = 0; i < reps; i++) {
        set('pokeList', c.mon); set('aIV', c.aIV); set('dIV', c.dIV); set('sIV', c.sIV);
        set('level', ''); set('cp', c.cp); set('hp', '');
        document.getElementById('timing_outputs').innerHTML = '';
        calcCP(c.mon);
        const m = document.getElementById('timing_outputs').innerText.match(/calcCP: Execution took ([\d.]+)ms/);
        times.push(m ? Number(m[1]) : NaN);
        const out = document.getElementById('outputBox').innerText;
        const lm = out.match(/Level: ([\d.]+)/);
        returned.push(lm ? Number(lm[1]) : NaN);
      }
      return { times, returned };
    });
  }, { cases, reps: BUILTIN_REPS });

  // ---- 3. High-resolution direct calculateLevel() timing ------------------
  const direct = await page.evaluate(({ cases, batches, batchSize }) => {
    return cases.map((c) => {
      const perCall = [];
      let returned = NaN;
      // One discarded warmup batch (JIT, not recorded).
      for (let i = 0; i < batchSize; i++) returned = calculateLevel(c.atk, c.def, c.sta, c.aIV, c.dIV, c.sIV, c.cp);
      for (let b = 0; b < batches; b++) {
        const t0 = performance.now();
        for (let i = 0; i < batchSize; i++) {
          returned = calculateLevel(c.atk, c.def, c.sta, c.aIV, c.dIV, c.sIV, c.cp);
        }
        perCall.push((performance.now() - t0) / batchSize);
      }
      return { perCall, returned };
    });
  }, { cases, batches: DIRECT_BATCHES, batchSize: DIRECT_BATCH_SIZE });

  cases.forEach((c, i) => {
    c.builtin = { ...statsOf(builtin[i].times), times: builtin[i].times, returned: builtin[i].returned,
      correctCount: builtin[i].returned.filter((v) => v === c.expectedLevel).length,
      correct: builtin[i].returned.every((v) => v === c.expectedLevel) };
    c.direct = { ...statsOf(direct[i].perCall), perCall: direct[i].perCall, returned: direct[i].returned,
      correct: direct[i].returned === c.expectedLevel };
  });

  // ---- 4. Supplementary 51+ (direct only, CP derived in-page) -------------
  const supplementary = await page.evaluate(({ batches, batchSize }) => {
    const cpAt = (atk, def, sta, a, d, s, lvl) =>
      Math.max(10, Math.floor((atk + a) * Math.sqrt(def + d) * Math.sqrt(sta + s) *
        cpm[Math.round((lvl - 1) * 2)] * cpm[Math.round((lvl - 1) * 2)] / 10));
    const out = [];
    for (const mon of ['Venusaur', 'Pidgeot']) {
      const p = pokeListObj[mon].split(',');
      const atk = parseInt(p[1], 10), def = parseInt(p[2], 10), sta = parseInt(p[3], 10);
      for (const [aIV, dIV, sIV] of [[15, 10, 5], [0, 14, 11]]) {
        for (const lvl of [52, 53, 54, 55]) {
          const cp = cpAt(atk, def, sta, aIV, dIV, sIV, lvl);
          const perCall = [];
          let returned = NaN;
          // One discarded warmup batch (JIT, not recorded).
          for (let i = 0; i < batchSize; i++) returned = calculateLevel(atk, def, sta, aIV, dIV, sIV, cp);
          for (let b = 0; b < batches; b++) {
            const t0 = performance.now();
            for (let i = 0; i < batchSize; i++) returned = calculateLevel(atk, def, sta, aIV, dIV, sIV, cp);
            perCall.push((performance.now() - t0) / batchSize);
          }
          out.push({ mon, aIV, dIV, sIV, cp, expectedLevel: lvl, band: '51+', atk, def, sta, perCall, returned });
        }
      }
    }
    return out;
  }, { batches: DIRECT_BATCHES, batchSize: DIRECT_BATCH_SIZE });
  for (const c of supplementary) {
    c.direct = { ...statsOf(c.perCall), perCall: c.perCall, returned: c.returned, correct: c.returned === c.expectedLevel };
    delete c.perCall;
  }

  // ---- Write JSON (before assertions, so a failure still leaves evidence) --
  const report = {
    buildDetected,
    method: {
      builtin: `perfTiming=true via page.evaluate; #timing_outputs injected (absent in calculator.html); calcCP(mon) called in-page after setting inputs; stopTiming parsed from DOM; ${BUILTIN_REPS} reps/case, per-case median/min/max/total`,
      direct: `page.evaluate batches of ${DIRECT_BATCH_SIZE} calculateLevel() calls x ${DIRECT_BATCHES} batches/case; per-call ms = batch ms / ${DIRECT_BATCH_SIZE}; per-case median of batch per-call values`,
      supplementary51Plus: 'CP derived in-page with the calcCP CP formula at levels 52-55 for Venusaur/Pidgeot x IV sets 15/10/5 and 0/14/11; direct timing only (calcInputLevel renders only 1-51)',
      bands: 'partition: <15, <=20, <=30, <=40, <=51, >51',
    },
    urls: URLS, ranksSampled: RANKS,
    cases,
    supplementary51Plus: supplementary,
    bandSummaryBuiltin: bandSummary(cases, (c) => c.builtin),
    bandSummaryDirect: bandSummary(cases, (c) => c.direct),
    bandSummaryDirect51Plus: bandSummary(supplementary, (c) => c.direct),
  };
  const outPath = path.join(process.cwd(), 'test-results', 'level-solve-perf.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`level-solve-perf (${buildDetected}): ${cases.length} rank cases + ${supplementary.length} supplementary -> ${outPath}`);

  // ---- Assertions ----------------------------------------------------------
  expect(cases.length).toBe(URLS.length * RANKS.length);
  for (const b of ['4-14', '15-20', '21-30', '30-40', '40-51']) {
    expect(cases.filter((c) => c.band === b).length, `band ${b} coverage`).toBeGreaterThanOrEqual(5);
  }
  expect(cases.every((c) => c.builtin.correct), 'all built-in solves correct').toBe(true);
  expect(cases.every((c) => c.direct.correct), 'all direct solves correct').toBe(true);
  expect(supplementary.every((c) => c.direct.correct), 'all 51+ supplementary solves correct').toBe(true);
});
