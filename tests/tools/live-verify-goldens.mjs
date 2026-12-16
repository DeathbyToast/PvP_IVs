#!/usr/bin/env node
// Live-verifies traffic-coverage goldens against https://pvpivs.com (the live
// site). This is a MANUAL one-off tool - it is deliberately NOT part of the
// Playwright suite, so CI stays hermetic (checkout-only) and never hammers
// the live site or pollutes the owner's analytics.
//
// Protocol (owner, 2026-12-13; same as the earlier golden verification run):
//   - fresh browser context per case
//   - intergient / googletagmanager / google-analytics / doubleclick /
//     googleadservices aborted via page.route (no analytics pollution)
//   - GET-only navigation (page.goto); NO interception of pvpivs.com - the
//     real site answers every request
//   - byte-exact compare of #outTable vs the golden, with the golden header
//     comment stripped exactly as tests/fixtures/siteHarness.js loadGolden()
//   - polite pacing: small concurrency + stagger between case starts
//
// Divergence = REPORTED FINDING, never auto-fixed. If the site rate-limits or
// fails en masse (>20% errors over the first 30 cases) the run aborts and
// says so, so a stratified 30-50 sample can be decided explicitly.
//
// After verifying, golden header comments are updated to record the result
// (LIVE-VERIFIED / LIVE-DIVERGENCE). The body bytes are never touched.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('@playwright/test');
const { AD_PATTERNS } = require('../fixtures/siteHarness'); // single source of truth

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(HERE, '..', 'data');
const GOLDEN_DIR = path.resolve(HERE, '..', 'goldens');
const TSV = path.join(DATA_DIR, 'selected-urls.tsv');
const REPORT_MD = path.join(DATA_DIR, 'live-verification-2026-12-14.md');

const LIVE_BASE = 'https://pvpivs.com';
const CONCURRENCY = Number(process.env.LIVE_WORKERS || 3);
const STAGGER_MS = Number(process.env.LIVE_STAGGER_MS || 200);
const VERIFY_DATE = process.env.VERIFY_DATE || '2026-12-14';
const NO_MARK = process.argv.includes('--no-mark');

// ---- load TSV ----
const lines = fs.readFileSync(TSV, 'utf8').split(/\r?\n/);
const header = lines.shift().split('\t');
const cases = lines.filter(Boolean).map((l) => Object.fromEntries(l.split('\t').map((v, i) => [header[i], v])));
const tableCases = cases.filter((c) => c.kind === 'table' && c.status === 'test');
const pageLoadCases = cases.filter((c) => c.kind === 'page-load' && c.status === 'test');
console.log(`live-verify: ${tableCases.length} table URLs + ${pageLoadCases.length} page-load sanity checks`);

// golden loader: strip the provenance header exactly like siteHarness.loadGolden
const goldenCache = new Map();
function loadGolden(name) {
  if (!goldenCache.has(name)) {
    const raw = fs.readFileSync(path.join(GOLDEN_DIR, name), 'utf8');
    goldenCache.set(name, raw.replace(/^\s*<!--[\s\S]*?-->\s*/, '').trim());
  }
  return goldenCache.get(name);
}

function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}
function snippet(s, pos) {
  const start = Math.max(0, pos - 40);
  return s.slice(start, pos + 80).replace(/\s+/g, ' ');
}

// ---- verify one URL against live ----
async function verifyOne(browser, c) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    for (const pat of AD_PATTERNS) await page.route(pat, (route) => route.abort());
    // NOTE: no route for pvpivs.com - the live site answers, GET-only.
    const resp = await page.goto(LIVE_BASE + c.url, { waitUntil: 'load', timeout: 45000 });
    if (!resp || !resp.ok()) return { ...c, outcome: 'error', message: `HTTP ${resp ? resp.status() : 'no response'}` };
    await page.waitForSelector('#outTable', { timeout: 30000 });
    const live = (await page.locator('#outTable').evaluate((el) => el.outerHTML)).trim();
    const golden = loadGolden(c.golden);
    if (live === golden) return { ...c, outcome: 'verified' };
    const pos = firstDiff(live, golden);
    return {
      ...c,
      outcome: 'diverge',
      message: `first diff at byte ${pos} (live ${live.length}B vs golden ${golden.length}B)`,
      liveSnippet: snippet(live, Math.max(0, pos)),
      goldenSnippet: snippet(golden, Math.max(0, pos)),
    };
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch();
const results = [];
{
  const queue = tableCases.slice();
  let aborted = false;
  const worker = async () => {
    while (queue.length && !aborted) {
      const c = queue.shift();
      if (STAGGER_MS) await new Promise((r) => setTimeout(r, STAGGER_MS));
      try {
        const r = await verifyOne(browser, c);
        results.push(r);
      } catch (err) {
        results.push({ ...c, outcome: 'error', message: String((err && err.message) || err) });
      }
      if (results.length % 25 === 0) {
        const errs = results.filter((r) => r.outcome === 'error').length;
        console.log(`  ${results.length}/${tableCases.length} done (${errs} errors, ${results.filter((r) => r.outcome === 'diverge').length} divergences)`);
        if (results.length >= 30 && errs / results.length > 0.2) {
          aborted = true;
          console.log('ABORT: >20% error rate over first 30 cases - likely rate-limited or failing en masse.');
          break;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (aborted) {
    await browser.close();
    console.log('Run aborted before completion. Decide on a stratified 30-50 sample explicitly; nothing was auto-changed.');
    process.exit(2);
  }
}

// ---- page-load live sanity (initial state, findings only) ----
const pageResults = [];
for (const c of pageLoadCases) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    for (const pat of AD_PATTERNS) await page.route(pat, (route) => route.abort());
    await page.goto(LIVE_BASE + c.url, { waitUntil: 'load', timeout: 45000 });
    const title = await page.title();
    const outTableCount = await page.locator('#outTable').count();
    pageResults.push({ url: c.url, title, outTableCount });
  } catch (err) {
    pageResults.push({ url: c.url, error: String((err && err.message) || err) });
  } finally {
    await context.close();
  }
}
await browser.close();

// ---- summarize ----
const verified = results.filter((r) => r.outcome === 'verified');
const diverged = results.filter((r) => r.outcome === 'diverge');
const errored = results.filter((r) => r.outcome === 'error');

// golden header marking (body bytes untouched)
const fileOutcome = new Map(); // golden -> 'verified' | 'diverge' | 'partial'
for (const r of results) {
  const prev = fileOutcome.get(r.golden);
  const cur = r.outcome === 'verified' ? 'v' : 'd';
  fileOutcome.set(r.golden, prev ? (prev === cur ? prev : 'partial') : cur);
}
if (!NO_MARK) {
  for (const [golden, outcome] of fileOutcome) {
    const full = path.join(GOLDEN_DIR, golden);
    const raw = fs.readFileSync(full, 'utf8');
    const m = raw.match(/^\s*<!--([\s\S]*?)-->/);
    if (!m) { console.log(`  (no header to mark: ${golden})`); continue; }
    let head = m[1].trim();
    head = head.replace(/\s*\|\s*(LIVE-VERIFIED|LIVE-DIVERGENCE)[^|]*$/, ''); // idempotent re-runs
    const tag = outcome === 'v'
      ? `LIVE-VERIFIED byte-exact vs pvpivs.com ${VERIFY_DATE}`
      : `LIVE-DIVERGENCE vs pvpivs.com ${VERIFY_DATE} (see tests/data/live-verification-2026-12-14.md)`;
    fs.writeFileSync(full, raw.replace(m[0], `<!-- ${head} | ${tag} -->`));
  }
  console.log(`marked ${fileOutcome.size} golden headers`);
}

// ---- report ----
const md = [];
md.push(`# Live verification of traffic-coverage goldens - ${VERIFY_DATE}`);
md.push('');
md.push(`Tool: \`tests/tools/live-verify-goldens.mjs\` (manual, never runs in CI). Protocol: fresh context per case; intergient/googletagmanager/google-analytics/doubleclick/googleadservices blocked; GET-only; pvpivs.com NOT intercepted; byte-exact compare with golden header stripped (same contract as siteHarness.loadGolden). Concurrency ${CONCURRENCY}, stagger ${STAGGER_MS}ms.`);
md.push('');
md.push(`## Table goldens (${tableCases.length} URLs)`);
md.push('');
md.push(`- verified byte-exact: **${verified.length}**`);
md.push(`- divergences: **${diverged.length}**`);
md.push(`- errors: **${errored.length}**`);
md.push(`- distinct golden files: ${fileOutcome.size} (verified ${[...fileOutcome.values()].filter((v) => v === 'v').length}, divergent ${[...fileOutcome.values()].filter((v) => v !== 'v').length})`);
md.push('');
if (diverged.length) {
  md.push('### Divergences (reported findings - NOT auto-fixed)');
  md.push('');
  for (const r of diverged) {
    md.push(`- \`${r.url}\` vs \`${r.golden}\`: ${r.message}`);
    md.push(`  - live:   \`${r.liveSnippet}\``);
    md.push(`  - golden: \`${r.goldenSnippet}\``);
  }
  md.push('');
}
if (errored.length) {
  md.push('### Errors');
  md.push('');
  for (const r of errored) md.push(`- \`${r.url}\`: ${r.message}`);
  md.push('');
}
md.push(`## Page-load live sanity (${pageLoadCases.length} URLs)`);
md.push('');
for (const p of pageResults) {
  md.push(p.error ? `- \`${p.url}\`: ERROR ${p.error}` : `- \`${p.url}\`: title="${p.title}", #outTable count=${p.outTableCount}`);
}
md.push('');
fs.writeFileSync(REPORT_MD, md.join('\n'));
console.log(`wrote ${path.relative(process.cwd(), REPORT_MD)}`);
console.log(`SUMMARY: verified=${verified.length} diverged=${diverged.length} errors=${errored.length} of ${tableCases.length}`);
if (diverged.length) {
  console.log('Divergences:');
  for (const r of diverged) console.log(`  ${r.url} vs ${r.golden}: ${r.message}`);
}
