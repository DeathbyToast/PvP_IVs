#!/usr/bin/env node
// Captures traffic-coverage goldens from the LOCAL checkout (never public
// prod): renders every selected table-case URL through the same harness the
// specs use (serveCheckout + blockAds), byte-compares nothing, and writes one
// golden file per DISTINCT rendering.
//
// Dedupe rule (owner): URLs whose renderings are byte-identical share one
// golden file; every selected URL still keeps its own test case. The golden
// column of tests/data/selected-urls.tsv is rewritten to point at the final
// (possibly shared) file names.
//
// Provenance headers: each golden starts with a single-line HTML comment the
// siteHarness loadGolden() strips before comparing - same contract as the
// existing provisional goldens.
//
// SAFETY: never overwrites an existing golden file whose content differs
// (owner-verified goldens are sacred); identical content is a no-op, so the
// script is idempotent. Cases that render NO table are reported as findings
// and left for manual classification (expected: none - every exported mon is
// an exact pokeListObj key).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('@playwright/test');
const { serveCheckout, blockAds } = require('../fixtures/siteHarness');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(HERE, '..', 'data');
const GOLDEN_DIR = path.resolve(HERE, '..', 'goldens');
const TSV = path.join(DATA_DIR, 'selected-urls.tsv');
const CONCURRENCY = Number(process.env.CAPTURE_WORKERS || 4);
const CAPTURE_DATE = process.env.CAPTURE_DATE || '2026-12-14';

// ---- load TSV ----
const lines = fs.readFileSync(TSV, 'utf8').split(/\r?\n/);
const header = lines.shift().split('\t');
const cases = lines.filter(Boolean).map((l) => Object.fromEntries(l.split('\t').map((v, i) => [header[i], v])));
const targets = cases.filter((c) => c.kind === 'table' && c.status === 'test');
console.log(`capture targets: ${targets.length} table cases (${cases.length - targets.length} non-table/skipped)`);

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---- render every target from the local checkout ----
async function renderOne(browser, c) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await blockAds(page);
    await serveCheckout(page);
    await page.goto('https://pvpivs.com' + c.url, { waitUntil: 'load' });
    try {
      await page.waitForSelector('#outTable', { timeout: 20000 });
    } catch {
      return { ...c, outcome: 'no-render' };
    }
    const html = (await page.locator('#outTable').evaluate((el) => el.outerHTML)).trim();
    return { ...c, outcome: 'ok', html, sha: sha256(html) };
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch();
const results = [];
{
  const queue = targets.slice();
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) {
      const c = queue.shift();
      try {
        results.push(await renderOne(browser, c));
      } catch (err) {
        results.push({ ...c, outcome: 'error', message: String(err && err.message || err) });
      }
      if (results.length % 50 === 0) console.log(`  rendered ${results.length}/${targets.length}`);
    }
  });
  await Promise.all(workers);
}
await browser.close();

const ok = results.filter((r) => r.outcome === 'ok');
const noRender = results.filter((r) => r.outcome === 'no-render');
const errors = results.filter((r) => r.outcome === 'error');
console.log(`rendered: ${ok.length} ok, ${noRender.length} no-render, ${errors.length} errors`);
for (const r of noRender) console.log(`  NO-RENDER FINDING: ${r.url}`);
for (const r of errors) console.log(`  ERROR: ${r.url}: ${r.message}`);

// ---- group by content; assign final golden file names ----
const groups = new Map(); // sha -> { urls: [], provisional: string }
for (const r of ok) { // TSV order preserved (selection order)
  const g = groups.get(r.sha) || { urls: [], provisional: r.golden };
  g.urls.push(r.url);
  groups.set(r.sha, g);
}
const usedName = new Map(); // fileName -> sha (collision detection)
const filePlan = []; // { file, url (first), html, members }
for (const [sha, g] of groups) {
  let file = g.provisional;
  if (usedName.has(file) && usedName.get(file) !== sha) {
    // same provisional name, different content (pathological): disambiguate
    file = file.replace(/\.html$/, `-u${sha.slice(0, 8)}.html`);
  }
  usedName.set(file, sha);
  filePlan.push({ file, sha, html: ok.find((r) => r.sha === sha).html, members: g.urls });
}

// ---- write golden files (header + trimmed html) ----
let written = 0, skipped = 0, conflicts = 0;
for (const p of filePlan) {
  const full = path.join(GOLDEN_DIR, p.file);
  const body = p.html;
  const headerLine = `<!-- traffic-coverage golden | captured from LOCAL checkout ${CAPTURE_DATE} | render of: ${p.members[0]} -->`;
  const content = `${headerLine}\n${body}\n`;
  if (fs.existsSync(full)) {
    const existing = fs.readFileSync(full, 'utf8');
    const existingBody = existing.replace(/^\s*<!--[\s\S]*?-->\s*/, '').trim();
    if (existingBody === body) { skipped++; continue; } // idempotent re-run
    conflicts++;
    console.log(`  CONFLICT (not overwritten): ${p.file}`);
    continue;
  }
  fs.writeFileSync(full, content);
  written++;
}
console.log(`golden files: ${written} written, ${skipped} already-present-identical, ${conflicts} conflicts`);

// ---- rewrite TSV golden column ----
const finalByName = new Map(); // member url -> file
for (const p of filePlan) for (const u of p.members) finalByName.set(u, p.file);
const out = [header.join('\t'), ...cases.map((c) => {
  const row = header.map((h) => c[h]);
  if (c.kind === 'table' && c.status === 'test') {
    const f = finalByName.get(c.url);
    if (!f) throw new Error(`internal: no golden assigned for ${c.url}`);
    row[header.indexOf('golden')] = f;
  }
  return row.join('\t');
})].join('\n') + '\n';
fs.writeFileSync(TSV, out);
console.log(`rewrote ${path.relative(process.cwd(), TSV)} (golden column finalized)`);
console.log(`distinct renderings: ${filePlan.length} (from ${ok.length} rendered URLs)`);
