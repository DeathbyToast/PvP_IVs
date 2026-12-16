#!/usr/bin/env node
// Deletes golden files not referenced by the TSV golden column or
// tests/e2e/table-goldens.spec.js - the third step of the re-cut pipeline
// (npm run select -> npm run capture-goldens -> this). Baseline goldens are
// guarded: the script aborts rather than delete either of the two
// owner-verified baselines. Dry run by default; --delete to remove.
const fs = require('fs');
const path = require('path');

const HERE = path.dirname(__filename);
const GOLDEN_DIR = path.resolve(HERE, '..', 'goldens');
const TSV = path.resolve(HERE, '..', 'data', 'selected-urls.tsv');
const SPEC = path.resolve(HERE, '..', 'e2e', 'table-goldens.spec.js');
const BASELINES = [
  'index-pidgeot-ultra-r10-cp2500-customstats.html',
  'index-totodile-great-r20-cp1500-ivrows.html',
];

const lines = fs.readFileSync(TSV, 'utf8').trim().split('\n');
lines.shift();
const referenced = new Set();
for (const l of lines) {
  const golden = l.split('\t')[5];
  if (golden && golden !== '-') referenced.add(golden);
}
const spec = fs.readFileSync(SPEC, 'utf8');
for (const m of spec.matchAll(/golden:\s*'([^']+)'/g)) referenced.add(m[1]);

const files = fs.readdirSync(GOLDEN_DIR).filter((f) => f.endsWith('.html'));
const orphans = files.filter((f) => !referenced.has(f));
console.log(`golden files: ${files.length} | referenced: ${referenced.size} | orphans: ${orphans.length}`);
for (const b of BASELINES) {
  if (orphans.includes(b)) {
    console.error(`ABORT: baseline ${b} would be deleted - fix references first`);
    process.exit(1);
  }
}
if (process.argv.includes('--delete')) {
  for (const f of orphans) fs.unlinkSync(path.join(GOLDEN_DIR, f));
  console.log(`deleted ${orphans.length} orphaned goldens`);
} else {
  console.log('dry run - pass --delete to remove');
}