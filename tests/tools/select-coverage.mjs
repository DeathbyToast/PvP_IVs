#!/usr/bin/env node
// Regenerates tests/data/selected-urls.tsv from a GA4 export (never committed)
// + tests/data/selection-config.json (config key `analyticsFile`: a gitignored
// slot under tests/data/analytics/). The TSV carries NO traffic measurements -
// `users` is used internally for selection only. Read-only w.r.t. the CSVs.
//
// Selection rules (owner, 2026-12-13 23:25 message - authoritative):
//   1. Depth floor: include every URL with >= depthFloorUsers annual active
//      users (default 1000; "(other)" excluded - it is not a URL).
//   2. Little League: ALL cp=500 URLs regardless of the floor.
//   3. Master League: top masterTopN by users, plus Master URLs whose Pokemon
//      appear in NO other selected URL (unique-Pokemon coverage), capped at
//      masterUniqueAdditionsCap for CI sanity.
//   4. Page loads: alwaysInclude paths (/, /calculator.html) get
//      initial-state assertions; any other no-query URL that clears the floor
//      (e.g. /indexTest.html) is classified page-load too.
//   5. Classification: mon= URLs whose mon is an EXACT pokeListObj key are
//      table cases (byte-diff golden); anything else is no-match (state-lock).
//      (The 2026 export happens to contain zero case-variant mons; the
//      PidgEot-style quirk stays covered by tests/e2e/no-match.spec.js.)
//   6. URLs already asserted by an existing spec (coveredByExistingSpecs)
//      are marked status=skip-existing and reuse their golden; the traffic
//      specs do not duplicate them.
//   7. IVs consolidation (owner, 2026-12-14): URLs differing only by IVs
//      and/or r are the same test family - keep ONE rep per family (the
//      highest-traffic IVs variant if the family has any, else the no-IVs
//      URL). Family key = path + every param except IVs and r.
//   8. Owner tuning (2026-12-15, config key `tuning`): IVs 48-value coverage
//      + r diversity, applied after rule 7 - named IVs; N blank no-IVs URLs
//      per league; single-IV spread bottom-up (least traffic first) covering
//      all 16 attack / 16 defense / 16 HP values with def+hp priority;
//      r=1..rCoverage assigned bottom-up; r stripped on removeR URLs (the
//      page auto-populates the default). Family keys exclude IVs/r, so these
//      mutations cannot re-introduce families. `npm run select` validates the
//      result (fail-closed) and regenerates provisional golden names.
//
// Golden file names are provisional here; tests/tools/capture-goldens.mjs
// finalizes them (content-hash dedupe of byte-identical renderings).

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(HERE, '..', 'data');
const ROOT = path.resolve(HERE, '..', '..');

const config = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'selection-config.json'), 'utf8'));

// ---- parse the GA4 export ----
const csvPath = path.join(DATA_DIR, config.analyticsFile);
const lines = fs.readFileSync(csvPath, 'utf8').split(/\r?\n/);
const headerIdx = lines.findIndex((l) => l.startsWith('Page path + query string'));
if (headerIdx < 0) throw new Error(`no "Page path + query string" header in ${csvPath}`);
const rows = [];
let otherUsers = 0;
for (const l of lines.slice(headerIdx + 1)) {
  if (!l.trim() || l.startsWith('#')) continue;
  const i = l.lastIndexOf(',');
  const url = l.slice(0, i);
  const users = Number(l.slice(i + 1));
  if (!Number.isFinite(users)) throw new Error(`unparseable users in: ${l}`);
  if (url === '(other)') { otherUsers = users; continue; } // aggregate remainder, not a URL
  rows.push({ url, users });
}
const realSum = rows.reduce((s, r) => s + r.users, 0);

// ---- pokeListObj keys (exact-match contract of main()) ----
const pokeSrc = fs.readFileSync(path.join(ROOT, 'includes', 'pokeListObj.js'), 'utf8');
const vmCtx = vm.createContext({});
vm.runInContext(pokeSrc, vmCtx);
const monKeys = new Set(Object.keys(vmCtx.pokeListObj));

// ---- URL helpers ----
function parseUrl(u) {
  const [p, q] = [u.split('?')[0], u.includes('?') ? u.slice(u.indexOf('?') + 1) : ''];
  const params = {};
  const order = [];
  for (const kv of q.split('&')) {
    if (!kv) continue;
    const i = kv.indexOf('=');
    const k = i < 0 ? kv : kv.slice(0, i);
    params[k] = i < 0 ? '' : kv.slice(i + 1);
    order.push(k);
  }
  return { path: p, params, order };
}
const LEAGUE_CODES = { '500': 'little', '1500': 'great', '2500': 'ultra', 'ML': 'master' };
// checkURI() defaults an unknown/empty cp to Master League - mirror that.
const leagueOf = (p) => (p.params.cp === undefined ? null : LEAGUE_CODES[p.params.cp] || 'master');
const sha8 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);

function provisionalGolden(url, p) {
  const mon = p.params.mon;
  const lg = leagueOf(p);
  const r = p.params.r ?? String(config.defaultLimitR); // index.html #limit defaults to 10
  const extras = p.order.filter((k) => !['mon', 'r', 'cp'].includes(k));
  let name = `index-${mon.toLowerCase()}-${lg}-r${r}`;
  if (extras.length) name += `-h${sha8(url)}`; // distinct param shapes must not collide
  return `${name}.html`;
}

// ---- selection ----
const byUrl = new Map(); // url -> { url, users, reasons:Set }
const add = (r, reason) => {
  const e = byUrl.get(r.url) || { url: r.url, users: r.users, reasons: new Set() };
  e.reasons.add(reason);
  byUrl.set(r.url, e);
};

const parsed = rows.map((r) => ({ ...r, ...parseUrl(r.url) }));
const league = (p) => leagueOf(p);

// Rule 1: depth floor.
for (const r of parsed) if (r.users >= config.depthFloorUsers) add(r, 'floor');
// Rule 4: always-include page loads (exact query-less URLs, e.g. "/", "/calculator.html").
for (const r of parsed) if (!r.url.includes('?') && config.alwaysInclude.includes(r.url)) add(r, 'page-load');
// Rule 2: all Little League URLs.
if (config.littleLeagueIncludeAll) {
  for (const r of parsed) if (league(r) === 'little') add(r, 'little');
}
// Rule 3: Master top-N + unique-Pokemon additions.
const master = parsed.filter((r) => league(r) === 'master').sort((a, b) => b.users - a.users || (a.url < b.url ? -1 : 1));
for (const r of master.slice(0, config.masterTopN)) add(r, 'master-top');
const selectedMons = new Set(
  [...byUrl.values()].map((e) => parseUrl(e.url).params.mon).filter(Boolean)
);
let uniqueAdded = 0;
const seenAddMon = new Set();
for (const r of master.slice(config.masterTopN)) {
  if (uniqueAdded >= config.masterUniqueAdditionsCap) break;
  const m = r.params.mon;
  if (!m || selectedMons.has(m) || seenAddMon.has(m)) continue; // only unique Pokemon
  seenAddMon.add(m);
  add(r, 'master-unique');
  uniqueAdded++;
}

// ---- classify + status ----
let cases = [...byUrl.values()]
  .map((e) => {
    const p = parseUrl(e.url);
    let kind;
    if (!p.params.mon) kind = 'page-load';
    else if (monKeys.has(p.params.mon)) kind = 'table';
    else kind = 'no-match'; // case-variant / unknown mon: state-lock, never auto-"fixed"
    const existing = config.coveredByExistingSpecs?.[e.url];
    const status = existing ? 'skip-existing' : 'test';
    const golden = existing || (kind === 'table' ? provisionalGolden(e.url, p) : '-');
    return {
      url: e.url,
      users: e.users,
      league: league(p) ?? '(none)',
      mon: p.params.mon ?? '',
      kind,
      status,
      golden,
      reasons: [...e.reasons].sort().join('+'),
    };
  })
  .sort((a, b) => b.users - a.users || (a.url < b.url ? -1 : 1));

// ---- rule 7: IVs consolidation (owner, 2026-12-14) ----
// URLs differing only by IVs and/or r are the same test family: keep ONE rep
// per family - the highest-traffic (first in sorted order) IVs variant if the
// family has any, else the first URL. One byte-golden test per distinct
// rendering shape; families are keyed WITHOUT IVs and r.
function familyKey(c) {
  const p = parseUrl(c.url);
  const others = p.order
    .filter((k) => k !== 'IVs' && k !== 'r')
    .map((k) => `${k}=${p.params[k]}`)
    .sort();
  return `${p.path}|${others.join('&')}`;
}
const famFirst = new Map();
const famFirstIvs = new Map();
for (const c of cases) {
  const k = familyKey(c);
  if (!famFirst.has(k)) famFirst.set(k, c);
  if (c.url.includes('IVs=') && !famFirstIvs.has(k)) famFirstIvs.set(k, c);
}
const repUrls = new Set();
for (const k of famFirst.keys()) repUrls.add((famFirstIvs.get(k) || famFirst.get(k)).url);
const consolidated = cases.length - repUrls.size;
cases = cases.filter((c) => repUrls.has(c.url));

// ---- rule 8: owner tuning (IVs 48-value coverage + r diversity) ----
// URL param helpers (order-preserving).
function splitQuery(u) {
  const qi = u.indexOf('?');
  return qi < 0 ? [u, ''] : [u.slice(0, qi), u.slice(qi + 1)];
}
function setParam(u, k, v) {
  const [p, q] = splitQuery(u);
  const kvs = q ? q.split('&') : [];
  let seen = false;
  const out = kvs.map((kv) => {
    const i = kv.indexOf('=');
    const key = i < 0 ? kv : kv.slice(0, i);
    if (key === k) { seen = true; return `${k}=${v}`; }
    return kv;
  });
  if (!seen) out.push(`${k}=${v}`);
  return `${p}?${out.join('&')}`;
}
function removeParam(u, k) {
  const [p, q] = splitQuery(u);
  const out = q.split('&').filter((kv) => {
    const i = kv.indexOf('=');
    return (i < 0 ? kv : kv.slice(0, i)) !== k;
  });
  return out.length ? `${p}?${out.join('&')}` : p;
}

const tuning = config.tuning;
const tuningStats = { named: 0, blank: 0, removeR: 0, rAssigned: 0, spread: 0 };
if (tuning) {
  const tableTests = cases.filter((c) => c.kind === 'table' && c.status === 'test');
  // 8a. Named IVs (owner's exact adjustments), keyed `mon|league`.
  const namedUrls = new Set();
  for (const c of tableTests) {
    const v = tuning.namedIvs?.[`${c.mon}|${c.league}`];
    if (v) { c.url = setParam(c.url, 'IVs', v); namedUrls.add(c.url); tuningStats.named++; }
  }
  // 8b. Blank no-IVs URLs: keep the N highest-traffic no-IVs URLs per league.
  const blankKeep = new Set();
  for (const lg of new Set(tableTests.map((c) => c.league))) {
    tableTests
      .filter((c) => c.league === lg && !parseUrl(c.url).params.IVs)
      .sort((a, b) => b.users - a.users || (a.url < b.url ? -1 : 1))
      .slice(0, tuning.blankPerLeague)
      .forEach((c) => { blankKeep.add(c); tuningStats.blank++; });
  }
  // 8c. Strip r on removeR URLs (page auto-populates the default r).
  for (const target of tuning.removeR || []) {
    const c = cases.find((x) => x.url === target);
    if (!c) throw new Error(`tuning.removeR target not selected: ${target}`);
    c.url = removeParam(c.url, 'r');
    tuningStats.removeR++;
  }
  // 8d/8e. Bottom-up (least traffic first) over non-blank table URLs:
  // r=1..rCoverage, then the single-IV spread.
  const bottomUp = tableTests
    .filter((c) => !blankKeep.has(c))
    .sort((a, b) => a.users - b.users || (a.url < b.url ? 1 : -1));
  bottomUp.slice(0, tuning.rCoverage).forEach((c, i) => {
    c.url = setParam(c.url, 'r', String(i + 1));
    tuningStats.rAssigned++;
  });
  // IVs spread: uncovered values first - preferredIvs (values from the
  // Totodile multi-IV string that are otherwise uncovered), then 0..15 -
  // def and hp drawn before atk per owner; once all 48 values are covered,
  // remaining URLs get a deterministic cycle (steps coprime to 16).
  const seed = { atk: new Set(), def: new Set(), hp: new Set() };
  for (const v of Object.values(tuning.namedIvs || {})) {
    const [a, d, h] = v.split('_').map(Number);
    seed.atk.add(a); seed.def.add(d); seed.hp.add(h);
  }
  const pref = {
    atk: (tuning.preferredIvs?.atk || []).map(Number),
    def: (tuning.preferredIvs?.def || []).map(Number),
    hp: (tuning.preferredIvs?.hp || []).map(Number),
  };
  const queue = {};
  for (const dim of ['atk', 'def', 'hp']) {
    queue[dim] = [
      ...pref[dim].filter((v) => !seed[dim].has(v)),
      ...Array.from({ length: 16 }, (_, i) => i)
        .filter((v) => !pref[dim].includes(v) && !seed[dim].has(v)),
    ];
  }
  const steps = { atk: 3, def: 7, hp: 11 };
  const offs = { atk: 0, def: 1, hp: 2 };
  let i = 0;
  for (const c of bottomUp) {
    if (namedUrls.has(c.url)) continue; // named IVs win
    const pick = (dim) => (queue[dim].length ? queue[dim].shift() : (steps[dim] * i + offs[dim]) % 16);
    const a = pick('atk'), d = pick('def'), h = pick('hp');
    c.url = setParam(c.url, 'IVs', `${a}_${d}_${h}`);
    tuningStats.spread++;
    i++;
  }
  // Validate (fail-closed): all 48 values covered; r=1..rCoverage present.
  const covered = { atk: new Set(), def: new Set(), hp: new Set() };
  const rVals = new Set();
  for (const c of tableTests) {
    const p = parseUrl(c.url);
    rVals.add(p.params.r ?? String(config.defaultLimitR));
    const ivs = p.params.IVs;
    if (!ivs) continue;
    const [a, d, h] = ivs.split('_').map(Number);
    covered.atk.add(a); covered.def.add(d); covered.hp.add(h);
  }
  for (const dim of ['atk', 'def', 'hp']) {
    const missing = Array.from({ length: 16 }, (_, v) => v).filter((v) => !covered[dim].has(v));
    if (missing.length) throw new Error(`tuning validation: ${dim} values uncovered: ${missing.join(',')}`);
  }
  for (let v = 1; v <= tuning.rCoverage; v++) {
    if (!rVals.has(String(v))) throw new Error(`tuning validation: r=${v} not assigned`);
  }
  // Golden names are provisional on the FINAL url (IVs/r changed above).
  for (const c of cases) {
    if (c.kind === 'table' && c.status === 'test') c.golden = provisionalGolden(c.url, parseUrl(c.url));
  }
}

// ---- write TSV ----
const header = 'url\tleague\tmon\tkind\tstatus\tgolden\treasons';
const tsv = [header, ...cases.map((c) => [c.url, c.league, c.mon, c.kind, c.status, c.golden, c.reasons].join('\t'))].join('\n') + '\n';
const outPath = path.join(DATA_DIR, 'selected-urls.tsv');
fs.writeFileSync(outPath, tsv);

// ---- summary ----
const by = (fn) => cases.reduce((m, c) => { const k = fn(c); m[k] = (m[k] || 0) + 1; return m; }, {});
const sumUsers = (fn) => cases.filter(fn).reduce((s, c) => s + c.users, 0);
const tested = cases.filter((c) => c.status === 'test');
const testedUsers = tested.reduce((s, c) => s + c.users, 0);
console.log(`wrote ${path.relative(ROOT, outPath)}`);
console.log(`total selected URLs: ${cases.length} (after IVs consolidation: dropped ${consolidated})`);
console.log(`  by kind:    ${JSON.stringify(by((c) => c.kind))}`);
console.log(`  by status:  ${JSON.stringify(by((c) => c.status))}`);
console.log(`  by reasons: ${JSON.stringify(by((c) => c.reasons))}`);
console.log(`  by league:  ${JSON.stringify(by((c) => c.league))}`);
console.log(`selected users: ${testedUsers.toLocaleString()} (test cases only)`);
console.log(`  vs real sum (${realSum.toLocaleString()}): ${(testedUsers / realSum * 100).toFixed(2)}%`);
const grand = realSum + otherUsers;
console.log(`  vs grand total (${grand.toLocaleString()} incl (other)): ${(testedUsers / grand * 100).toFixed(2)}%`);
console.log(`distinct provisional golden names: ${new Set(cases.filter((c) => c.kind === 'table').map((c) => c.golden)).size}`);
if (tuning) {
  console.log(`tuning: named IVs ${tuningStats.named} | blank no-IVs kept ${tuningStats.blank} | r stripped ${tuningStats.removeR} | r=1..${tuning.rCoverage} assigned ${tuningStats.rAssigned} | IVs spread ${tuningStats.spread}`);
}
