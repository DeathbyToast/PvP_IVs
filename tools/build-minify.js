#!/usr/bin/env node
'use strict';

/**
 * build-minify.js — reproduce the deployed gh-pages build from not-minified source.
 *
 * The owner's goal: minify(source) == gh-pages, byte for byte. The recipes are
 * forensically derived (2026-12-13/14 investigation) and pinned in
 * tools/minify.config.json — that file is the source of truth for which file
 * gets which treatment and which files are excluded. Read it first.
 *
 * Usage (Node >= 18; run from anywhere — paths resolve against this repo):
 *
 *   node tools/build-minify.js build --out <dir>
 *       Reads the tracked source tree, applies each file's treatment, and
 *       writes the minified tree to <dir>. The 13 HTML pages and style.css
 *       call the public Toptal minifier APIs (HTML + CSS endpoints): network
 *       required, <=30 req/min (HTML requests are spaced ~2.5s apart; CSS adds
 *       exactly 1 request), 5MB input cap (largest page ~176KB).
 *
 *   node tools/build-minify.js verify --built <dir> --mirror <dir> [--report <file>]
 *       Byte-compares every built file against a gh-pages mirror checkout.
 *       Files listed in config knownDrift only WARN; everything else must match
 *       byte-for-byte. Exits 1 on any FAIL. Writes the per-file report to
 *       <file> when given (always printed to stdout).
 *
 * Line endings: canonical source is LF (the git index). On Windows checkouts
 * with core.autocrlf=true the working tree is CRLF-converted; this script
 * REFUSES to process such text files (loud failure, no silent normalization).
 * Fix: git config core.autocrlf false, then re-checkout the tree.
 *
 * Source enumeration uses `git ls-files` (the tracked tree), so node_modules
 * and other untracked junk are never candidates. Build output is NOT committed;
 * the gate runs it in CI and compares the result against the mirror checkout.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// Engines. Pins live in package.json and are exact:
//   terser      -> npm terser@5.31.2  (inline-JS recipe; GTM snippet pins this era)
//   terser5514  -> npm:terser@5.51.4  (default-compress family; 5.31.2 default does NOT match)
const terser = require('terser');
const terser5514 = require('terser5514');

const ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(__dirname, 'minify.config.json');

// Extensions copied as opaque bytes for pass-through (never read/rewritten as text).
const BINARY_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.mp4', '.ico', '.webp']);

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message) {
  throw new Error(message);
}

function loadConfig() {
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (err) {
    fail(`cannot read/parse ${CONFIG_PATH}: ${err.message}`);
  }
  for (const key of ['recipes', 'files', 'knownDrift', 'excluded']) {
    if (!cfg[key]) fail(`config is missing the "${key}" section`);
  }
  return cfg;
}

// The tracked source tree, per the git index (see header note on why not a dir walk).
function listTrackedFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split('\0').filter(Boolean).sort();
}

/**
 * Assign every tracked file to exactly one bucket. Fails loudly on:
 *  - a file in two buckets (config bug),
 *  - a tracked file in NO bucket (new file added without updating the config),
 *  - a config-listed file that does not exist on disk (config rot).
 * Returns Map<relativePath, { treatment, recipeKey }>.
 */
function classifyFiles(cfg, tracked) {
  const { files, knownDrift, excluded } = cfg;
  const treatmentLists = [
    ['htmlPage', files.htmlPage, 'htmlPage'],
    ['r4Whitespace', files.r4Whitespace, 'r4Whitespace'],
    ['defaultCompress', files.defaultCompress, 'defaultCompress'],
    ['defaultCompressTrailingNewline', files.defaultCompressTrailingNewline, 'defaultCompressTrailingNewline'],
    ['toptalCss', files.toptalCss, 'toptalCss'],
    ['passthrough', files.passthrough, 'passthrough'],
  ];

  const assigned = new Map(); // path -> { treatment, recipeKey }
  const assign = (p, treatment, recipeKey) => {
    if (assigned.has(p)) fail(`config bug: "${p}" is listed in both "${assigned.get(p).treatment}" and "${treatment}"`);
    assigned.set(p, { treatment, recipeKey });
  };

  // 1. treatments
  for (const [, list, treatment] of treatmentLists) {
    for (const p of list) {
      if (!fs.existsSync(path.join(ROOT, p))) fail(`config bug: "${p}" is listed under ${treatment} but does not exist in the source tree`);
      assign(p, treatment, treatment);
    }
  }

  // 2. exclusions (never built; must not collide with treatments)
  const deployOnly = new Set(excluded.deployOnly.files);
  const srcOnlyFiles = new Set(excluded.srcOnly.files);
  const srcOnlyPrefixes = excluded.srcOnly.directoryPrefixes || [];
  const isSrcOnlyExcluded = (p) => srcOnlyFiles.has(p) || srcOnlyPrefixes.some((prefix) => p.startsWith(prefix));
  for (const p of [...deployOnly, ...srcOnlyFiles]) {
    if (assigned.has(p)) fail(`config bug: "${p}" is both a treated file and an excluded file`);
  }

  // 3. completeness: every tracked file must be classified
  const trackedSet = new Set(tracked);
  for (const p of assigned.keys()) {
    if (!trackedSet.has(p)) fail(`config bug: "${p}" is classified but is not tracked in the source tree`);
  }
  const unclassified = tracked.filter((p) => !assigned.has(p) && !deployOnly.has(p) && !isSrcOnlyExcluded(p));
  if (unclassified.length > 0) {
    fail(`unclassified source file(s): ${unclassified.join(', ')} — add them to tools/minify.config.json (files.* or excluded.*)`);
  }

  // 4. knownDrift entries must name a treated file (they are built+compared, warn-only)
  for (const p of Object.keys(knownDrift)) {
    if (p === '$comment') continue;
    if (!assigned.has(p)) fail(`config bug: knownDrift lists "${p}" but it has no treatment in files.*`);
  }

  return assigned;
}

// ---------------------------------------------------------------------------
// transformations (one function per recipe; options come from the config)
// ---------------------------------------------------------------------------

/**
 * Inline JS: terser 5.31.2 passes:4, then strip ONE trailing ';'.
 * Returns null when the engine cannot parse/transform the body — the caller
 * leaves such bodies untouched (see preminifyInlineScripts). terser surfaces
 * parse failures either as a rejected promise or as { error }, so both are
 * caught here.
 */
async function tryMinifyInlineJs(code, recipe) {
  let result;
  try {
    result = await terser.minify(code, recipe.options);
  } catch {
    return null; // engine threw (e.g. acorn parse error on invalid-grammar input)
  }
  if (result.error) return null;
  const minified = result.code;
  // The deployed pages carry exactly one fewer trailing ';' than terser emits;
  // stripping one is part of the proven byte-exact recipe.
  return recipe.stripOneTrailingSemicolon ? minified.replace(/;$/, '') : minified;
}

/**
 * Replace every inline <script> body (bare tag, no src= attribute, non-empty)
 * with its terser-5.31.2 output. Four kinds of tag are left untouched:
 *  - external scripts (src= attribute),
 *  - typed scripts (type= attribute, e.g. about.html's application/ld+json —
 *    JSON-LD is data, not JavaScript; the deployed build keeps it verbatim,
 *    Toptal included),
 *  - empty bodies,
 *  - scripts the pinned engine cannot parse (see tryMinifyInlineJs below).
 * All real inline JS on this site lives in bare <script> tags (forensics-
 * validated inventory across all 13 pages). Port of the proven premake step
 * (idempotency.js / premin3.js) plus two skips the probes missed: type= (found
 * building about.html) and unparseable bodies (found building indexTest.html).
 */
async function preminifyInlineScripts(html, recipe) {
  // A <script ...>...</script> pair. The opening tag ends at its first '>':
  // attribute values in these pages never contain '>' (forensics-validated
  // across all 13 pages' inline-script inventory).
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  const edits = [];
  const skippedSizes = []; // sizes of bodies left raw (unparseable by the engine)
  for (const m of html.matchAll(scriptRe)) {
    const attrs = m[1];
    const body = m[2];
    if (/\bsrc\s*=/i.test(attrs)) continue; // external script — leave alone
    if (/\btype\s*=/i.test(attrs)) continue; // typed script (JSON-LD etc.) — data, leave alone
    if (!body.trim()) continue; // empty body — leave alone
    const minified = await tryMinifyInlineJs(body, recipe);
    if (minified === null) {
      // The pinned engine cannot parse this body. The deployed build keeps
      // such scripts raw (indexTest.html's 148KB app script: line 727 assigns
      // to a call result — spec grammar allows it, acorn/terser reject it at
      // parse time, V8 browsers run it). Leaving it untouched reproduces dep;
      // the byte-compare gate proves it. Logged loudly, never silent.
      skippedSizes.push(body.length);
      continue;
    }
    edits.push({
      start: m.index + m[0].indexOf('>') + 1, // just past the opening tag
      end: m.index + m[0].length - '</script>'.length,
      minified,
    });
  }
  // Apply last-to-first so earlier offsets stay valid.
  let out = html;
  for (const e of edits.reverse()) out = out.slice(0, e.start) + e.minified + out.slice(e.end);
  return { result: out, count: edits.length, skippedSizes };
}

/**
 * POST text to a Toptal *-minifier API endpoint (form field from config).
 * Shared by the HTML-page and style.css recipes: same endpoint shape, same
 * published limits (<=30 req/min, 5MB input cap), same retry policy. The
 * server-side engines are undisclosed and can drift — the byte-compare gate
 * is the early warning.
 */
async function toptalMinifyRequest(text, recipe) {
  const { endpoint, formField, maxAttempts, retryDelayMs } = recipe;
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `${formField}=${encodeURIComponent(text)}`,
      });
      const body = await res.text();
      if (res.status === 200) return body;
      lastError = new Error(`HTTP ${res.status}: ${body.slice(0, 120)}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < maxAttempts) await sleep(retryDelayMs);
  }
  fail(`Toptal minifier failed after ${maxAttempts} attempts (${endpoint}): ${lastError.message}`);
}

/** Full HTML-page recipe: premake inline scripts -> Toptal HTML API -> strip ONE trailing '\n'. */
async function buildHtmlPage(srcText, cfg) {
  const { inlineJs, htmlMinifier } = cfg.recipes.htmlPage;
  const { result: premade, count, skippedSizes } = await preminifyInlineScripts(srcText, inlineJs);
  const raw = await toptalMinifyRequest(premade, htmlMinifier);
  // Toptal may append a trailing newline; the deployed pages never end with one.
  const out = htmlMinifier.stripOneTrailingNewline ? raw.replace(/\n$/, '') : raw;
  return { out, inlineScriptCount: count, skippedSizes };
}

/** style.css recipe: raw CSS -> Toptal CSS API -> strip ONE trailing '\n' (no premake step). */
async function buildCssFile(srcText, cfg) {
  const recipe = cfg.recipes.toptalCss;
  const raw = await toptalMinifyRequest(srcText, recipe);
  // Same trailing-newline guard as the HTML recipe. Proven a no-op today:
  // API output and deployed file both end '...rotate(-135deg)}' (5,370B exact).
  return recipe.stripOneTrailingNewline ? raw.replace(/\n$/, '') : raw;
}

/**
 * R4 whitespace stripper (calculate.js / collapsible.js / footer.js).
 * NOT a compression engine — comments are kept. Byte-exact spec, 0 residual.
 * Step order matters (forensics-proven); punctSet from config ("={}").
 */
function r4Strip(code, recipe) {
  const esc = recipe.punctSet.replace(/[^\w]/g, '\\$&');
  code = code.replace(new RegExp(`([${esc}])\\s+`, 'g'), '$1'); // 1. drop ws AFTER punct
  code = code.replace(new RegExp(`\\s+([${esc}])`, 'g'), '$1'); // 2. drop ws BEFORE punct
  code = code.replace(/[\n\t\r]+/g, ''); // 3. strip newline/tab runs
  code = code.replace(/ {2,}/g, ' '); // 4. collapse space runs
  return code;
}

/** Default-compress family (darkLightThemes.js, pokeListObj.js). */
async function defaultCompress(code, recipe) {
  const { code: minified, error } = await terser5514.minify(code, recipe.options);
  if (error) fail(`default-compress terser error: ${error.message}`);
  // pokeListObj.js: the deployed file is engine output + ONE trailing newline.
  return recipe.appendTrailingNewline ? minified + '\n' : minified;
}

// ---------------------------------------------------------------------------
// CRLF guard (see header): canonical source is LF; refuse CRLF-converted trees
// ---------------------------------------------------------------------------

function noteCrViolations(relPath, text, violations) {
  if (text.includes('\r')) violations.push(relPath);
}

function throwIfCrViolations(violations) {
  if (violations.length === 0) return;
  const shown = violations.slice(0, 5).join(', ');
  fail(
    `working tree is CRLF-converted (${violations.length} file(s) contain CR, e.g. ${shown}). ` +
    'Canonical source is LF. Fix: git config core.autocrlf false, then re-checkout the tree ' +
    '(this build refuses to normalize silently).'
  );
}

// ---------------------------------------------------------------------------
// build
// ---------------------------------------------------------------------------

async function cmdBuild(outDirArg, onlySet) {
  const cfg = loadConfig();
  const tracked = listTrackedFiles();
  const classified = classifyFiles(cfg, tracked);
  const outDir = path.resolve(outDirArg);
  const want = onlySet && onlySet.size > 0 ? onlySet : null;
  if (want) {
    // Changed sets legitimately contain deleted files (no longer tracked) and
    // srcOnly paths (never built). Anything else untracked is a typo: fail closed.
    const srcOnlyFiles = new Set(cfg.excluded.srcOnly.files || []);
    const srcOnlyPrefixes = cfg.excluded.srcOnly.directoryPrefixes || [];
    for (const p of want) {
      const srcOnly = srcOnlyFiles.has(p) || srcOnlyPrefixes.some((pre) => p.startsWith(pre));
      if (!tracked.includes(p) && !srcOnly) {
        fail(`--only path is not a tracked file and not srcOnly-excluded: ${p}`);
      }
    }
    console.log(`[build] changed-only mode: ${[...want].join(', ')}`);
  }

  const htmlPages = [...classified.entries()]
    .filter(([, c]) => c.treatment === 'htmlPage')
    .map(([p]) => p);

  console.log(`[build] source: ${tracked.length} tracked files, ${classified.size} classified, ` +
    `${htmlPages.length} HTML pages (Toptal API), out: ${outDir}`);
  console.log(`[build] Toptal API: ${htmlPages.length} requests spaced ` +
    `${cfg.recipes.htmlPage.htmlMinifier.requestSpacingMs}ms apart (<=30 req/min limit)`);

  // Phase 0: read every classified text file into memory and CRLF-check it,
  // BEFORE any transformation. Failing here (rather than mid-loop) keeps a
  // misconfigured tree from burning Toptal API calls first. Binary pass-through
  // files are never read — phase 2 copies them by path.
  const sourceText = new Map(); // relPath -> text (only for non-binary files)
  const crViolations = [];
  const phase0 = want ? [...classified.entries()].filter(([p]) => want.has(p)) : [...classified.entries()];
  for (const [relPath] of phase0.sort()) {
    if (BINARY_EXTENSIONS.has(path.extname(relPath).toLowerCase())) continue;
    if (!fs.existsSync(path.join(ROOT, relPath))) continue; // deleted; logged in phase 1
    const text = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    noteCrViolations(relPath, text, crViolations);
    sourceText.set(relPath, text);
  }
  throwIfCrViolations(crViolations);

  // Phase 1: transform everything in memory.
  const built = new Map(); // relPath -> { kind: 'text'|'binary', data }

  for (const [relPath, { treatment, recipeKey }] of [...classified.entries()].sort()) {
    if (want && !want.has(relPath)) continue;
    if (!fs.existsSync(path.join(ROOT, relPath))) {
      console.log(`[build] ${relPath}: absent in source tree (deleted?) — skipping build; deploy must remove it from gh-pages`);
      continue;
    }
    if (treatment === 'passthrough') {
      const ext = path.extname(relPath).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) {
        built.set(relPath, { kind: 'binary', data: null }); // copied by path in phase 2
      } else {
        built.set(relPath, { kind: 'text', data: sourceText.get(relPath) });
      }
      continue;
    }

    if (BINARY_EXTENSIONS.has(path.extname(relPath).toLowerCase())) {
      fail(`treatment "${treatment}" applied to binary-looking file "${relPath}" — check the config`);
    }
    const text = sourceText.get(relPath);
    const recipe = cfg.recipes[recipeKey];

    if (treatment === 'htmlPage') {
      const { out, inlineScriptCount, skippedSizes } = await buildHtmlPage(text, cfg);
      built.set(relPath, { kind: 'text', data: out });
      console.log(`[build] ${relPath}: ${inlineScriptCount} inline scripts pre-minified` +
        (skippedSizes.length > 0
          ? `, ${skippedSizes.length} left raw (unparseable by pinned engine — deployed build keeps them raw): ${skippedSizes.join(', ')}B`
          : '') +
        ` -> Toptal -> ${Buffer.byteLength(out)}B`);
      await sleep(cfg.recipes.htmlPage.htmlMinifier.requestSpacingMs);
    } else if (treatment === 'toptalCss') {
      const out = await buildCssFile(text, cfg);
      built.set(relPath, { kind: 'text', data: out });
      console.log(`[build] ${relPath}: Toptal CSS API -> ${Buffer.byteLength(out)}B`);
    } else if (treatment === 'r4Whitespace') {
      built.set(relPath, { kind: 'text', data: r4Strip(text, recipe) });
      console.log(`[build] ${relPath}: R4 whitespace strip -> ${Buffer.byteLength(built.get(relPath).data)}B`);
    } else if (treatment === 'defaultCompress' || treatment === 'defaultCompressTrailingNewline') {
      const out = await defaultCompress(text, recipe);
      built.set(relPath, { kind: 'text', data: out });
      console.log(`[build] ${relPath}: default-compress (${recipe.engine}@${recipe.version}${recipe.appendTrailingNewline ? ' + trailing \\n' : ''}) -> ${Buffer.byteLength(out)}B`);
    }
  }

  // Phase 2: write the tree.
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const [relPath, entry] of [...built.entries()].sort()) {
    const dest = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (entry.kind === 'binary') {
      fs.copyFileSync(path.join(ROOT, relPath), dest); // byte-for-byte, no text round-trip
    } else {
      fs.writeFileSync(dest, entry.data, 'utf8');
    }
  }
  console.log(`[build] wrote ${built.size} files to ${outDir}`);
}

// ---------------------------------------------------------------------------
// verify
// ---------------------------------------------------------------------------

function firstDiffIndex(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

/** Human-readable diff snippet around the first differing byte (binary-safe). */
function diffDetail(builtBuf, mirrorBuf) {
  const at = firstDiffIndex(builtBuf, mirrorBuf);
  const span = 60;
  const slice = (buf) => buf.slice(Math.max(0, at - span), at + span).toString('utf8');
  return {
    at,
    builtSize: builtBuf.length,
    mirrorSize: mirrorBuf.length,
    builtCtx: JSON.stringify(slice(builtBuf)),
    mirrorCtx: JSON.stringify(slice(mirrorBuf)),
  };
}

/**
 * Walk a directory tree -> sorted relative paths ('/' separators).
 * Skips VCS metadata: a linked worktree carries a '.git' FILE at its root
 * (and checkouts a '.git' dir) — neither is site content.
 */
function walkFiles(dir) {
  const out = [];
  const walk = (cur, prefix) => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      if (ent.name === '.git') continue;
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(path.join(cur, ent.name), rel);
      else out.push(rel);
    }
  };
  walk(dir, '');
  return out.sort();
}

function bestEffortMirrorRef(mirrorDir) {
  try {
    return execFileSync('git', ['-C', mirrorDir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

async function cmdVerify(builtDirArg, mirrorDirArg, reportPath, changedSet) {
  const want = changedSet && changedSet.size > 0 ? changedSet : null;
  const cfg = loadConfig();
  const tracked = listTrackedFiles();
  const classified = classifyFiles(cfg, tracked);
  const knownDrift = new Set(Object.keys(cfg.knownDrift).filter((k) => k !== '$comment'));
  const deployOnly = new Set(cfg.excluded.deployOnly.files);

  const builtDir = path.resolve(builtDirArg);
  const mirrorDir = path.resolve(mirrorDirArg);
  if (!fs.existsSync(builtDir)) fail(`built tree not found: ${builtDir} (run "build" first)`);
  if (!fs.existsSync(mirrorDir)) fail(`mirror checkout not found: ${mirrorDir}`);

  const lines = [];
  const log = (s) => { lines.push(s); console.log(s); };

  log('== minify build verify ==');
  log(`built:  ${builtDir} (${classified.size} expected files)`);
  log(`mirror: ${mirrorDir} (gh-pages @ ${bestEffortMirrorRef(mirrorDir)})`);
  log('');

  const builtFiles = walkFiles(builtDir);
  const mirrorFiles = walkFiles(mirrorDir);
  const expected = new Set(classified.keys());

  let nMatch = 0;
  let nWarn = 0;
  let nDeploy = 0;
  let nUnchanged = 0;
  const fails = [];

  // 1. every expected file: built must exist, mirror must exist, bytes must match
  for (const relPath of [...expected].sort()) {
    const builtPath = path.join(builtDir, relPath);
    const mirrorPath = path.join(mirrorDir, relPath);
    if (want) {
      // changed mode: changed files are the deploy set (built, not compared);
      // everything else just has to still be present in the mirror.
      if (want.has(relPath)) {
        nDeploy++;
        if (fs.existsSync(builtPath)) {
          log(`DEPLOY  ${relPath.padEnd(40)} changed this push, built ${fs.statSync(builtPath).size}B (not compared)`);
        } else {
          log(`DEPLOY? ${relPath.padEnd(40)} changed this push, absent from built tree (deleted?) — deploy must remove it`);
        }
        continue;
      }
      if (!fs.existsSync(mirrorPath)) {
        fails.push(`${relPath}: missing from mirror (unchanged, config lists it, mirror does not have it)`);
        log(`FAIL    ${relPath} — missing from mirror`);
        continue;
      }
      nUnchanged++;
      log(`ok      ${relPath.padEnd(40)} unchanged (mirror ${fs.statSync(mirrorPath).size}B)`);
      continue;
    }
    if (!fs.existsSync(builtPath)) {
      fails.push(`${relPath}: missing from built tree`);
      log(`FAIL    ${relPath} — missing from built tree`);
      continue;
    }
    if (!fs.existsSync(mirrorPath)) {
      fails.push(`${relPath}: missing from mirror (config lists it, mirror does not have it)`);
      log(`FAIL    ${relPath} — missing from mirror`);
      continue;
    }
    const builtBuf = fs.readFileSync(builtPath);
    const mirrorBuf = fs.readFileSync(mirrorPath);
    if (builtBuf.equals(mirrorBuf)) {
      nMatch++;
      log(`MATCH   ${relPath.padEnd(40)} ${builtBuf.length}B`);
      continue;
    }
    const d = diffDetail(builtBuf, mirrorBuf);
    if (knownDrift.has(relPath)) {
      nWarn++;
      log(`WARN    ${relPath.padEnd(40)} built ${d.builtSize}B vs mirror ${d.mirrorSize}B — knownDrift (firstDiff@${d.at})`);
      log(`        built:  ${d.builtCtx}`);
      log(`        mirror: ${d.mirrorCtx}`);
      log(`        why: ${cfg.knownDrift[relPath]}`);
    } else {
      fails.push(`${relPath}: byte mismatch (firstDiff@${d.at}, built ${d.builtSize}B vs mirror ${d.mirrorSize}B)`);
      log(`FAIL    ${relPath.padEnd(40)} built ${d.builtSize}B vs mirror ${d.mirrorSize}B (firstDiff@${d.at})`);
      log(`        built:  ${d.builtCtx}`);
      log(`        mirror: ${d.mirrorCtx}`);
    }
  }

  // 2. built tree must not contain anything unexpected
  for (const relPath of builtFiles) {
    if (!expected.has(relPath)) {
      fails.push(`${relPath}: present in built tree but not classified in config`);
      log(`FAIL    ${relPath} — unexpected file in built tree`);
    }
  }

  // 3. mirror must not contain surprises: every mirror file is expected or deploy-only
  const mirrorOnly = [];
  for (const relPath of mirrorFiles) {
    if (expected.has(relPath)) continue;
    if (deployOnly.has(relPath)) {
      mirrorOnly.push(relPath);
      continue;
    }
    fails.push(`${relPath}: in mirror but not in source config (unexpected deploy-only file?)`);
    log(`FAIL    ${relPath} — in mirror, unaccounted for (not source, not excluded.deployOnly)`);
  }
  if (mirrorOnly.length > 0) {
    log('');
    log(`INFO    mirror-only (expected deploy-only, not buildable from source): ${mirrorOnly.join(', ')}`);
  }

  log('');
  if (want) {
    log(`summary: ${nDeploy} deploy, ${nUnchanged} unchanged-ok, ${fails.length} fail`);
  } else {
    log(`summary: ${nMatch} match, ${nWarn} warn, ${fails.length} fail`);
  }
  if (fails.length > 0) {
    log('');
    log('FAILURES:');
    for (const f of fails) log(`  - ${f}`);
  }

  if (reportPath) {
    fs.writeFileSync(path.resolve(reportPath), lines.join('\n') + '\n', 'utf8');
    console.log(`report written: ${path.resolve(reportPath)}`);
  }
  if (fails.length > 0) process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      args[key] = argv[i + 1];
      i++;
    } else {
      args._.push(argv[i]);
    }
  }
  return args;
}

function usage() {
  console.log('Usage:');
  console.log('  node tools/build-minify.js build  --out <dir> [--only <f1,f2,...>]');
  console.log('  node tools/build-minify.js verify --built <dir> --mirror <dir> [--report <file>] [--changed <f1,f2,...>]');
  console.log('');
  console.log('  --only/--changed: changed-file mode (push pipeline). build writes just the');
  console.log('  listed files; verify treats them as the deploy set (built, not compared) and');
  console.log('  only asserts the rest still exist in the mirror. Without them: full build +');
  console.log('  strict byte-compare gate (dispatch / provenance runs).');
  process.exit(1);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  const csvSet = (v) => (v ? new Set(v.split(',').map((s) => s.trim()).filter(Boolean)) : null);
  if (command === 'build') {
    if (!args.out) usage();
    await cmdBuild(args.out, csvSet(args.only));
  } else if (command === 'verify') {
    if (!args.built || !args.mirror) usage();
    await cmdVerify(args.built, args.mirror, args.report, csvSet(args.changed));
  } else {
    usage();
  }
}

main().catch((err) => {
  console.error(`build-minify: ${err.message}`);
  process.exit(1);
});
