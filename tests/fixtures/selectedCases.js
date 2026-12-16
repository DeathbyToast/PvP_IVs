// Loads tests/data/selected-urls.tsv - the traffic-coverage selection derived
// from a private traffic export by tests/tools/select-coverage.mjs +
// tests/data/selection-config.json.
//
// The traffic specs DERIVE their cases from this file at runtime: one entry
// per selected URL. To re-cut coverage, edit the numbers in
// selection-config.json, then re-run `npm run select` and
// `npm run capture-goldens` - no spec edits needed.

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const GOLDEN_DIR = path.join(__dirname, '..', 'goldens');

function loadSelected() {
  const tsvPath = path.join(DATA_DIR, 'selected-urls.tsv');
  if (!fs.existsSync(tsvPath)) {
    throw new Error('tests/data/selected-urls.tsv is missing - run "npm run select" first');
  }
  const lines = fs.readFileSync(tsvPath, 'utf8').split(/\r?\n/);
  const header = lines.shift().split('\t');
  const rows = lines.filter(Boolean).map((line) => {
    const vals = line.split('\t');
    const row = {};
    header.forEach((h, i) => { row[h] = vals[i]; });
    return row;
  });
  // Fail fast with a clear message instead of a wall of ENOENTs: every table
  // case under test must have its golden file present.
  const missing = rows.filter(
    (r) => r.kind === 'table' && r.status === 'test' && !fs.existsSync(path.join(GOLDEN_DIR, r.golden))
  );
  if (missing.length) {
    throw new Error(
      `${missing.length} golden file(s) missing (first: ${missing[0].golden} for ${missing[0].url})` +
      ' - run "npm run capture-goldens" first'
    );
  }
  return rows;
}

module.exports = { loadSelected };
