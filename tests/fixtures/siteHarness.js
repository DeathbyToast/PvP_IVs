// Test harness for the E2E suite. Two rules keep every test honest:
//
// 1. Test the local checkout, not the live site. index.html loads its scripts
//    from absolute https://pvpivs.com/... URLs, so serveCheckout() answers
//    EVERY site-owned request - the main document included - from files in
//    this checkout. Without it the page would silently exercise the live site
//    and local changes would look green.
// 2. Don't pollute the owner's analytics. blockAds() aborts ad/tracking
//    domains so runs stay deterministic. cdnjs (awesomplete) is deliberately
//    allowed through, exactly as on the live site.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const GOLDEN_DIR = path.join(__dirname, '..', 'goldens');

// Both hostnames index.html uses for site-owned resources (scripts, styles,
// images). Everything else the page reaches for is a third party.
const SITE_HOSTS = ['pvpivs.com', 'www.pvpivs.com'];

// Ad/analytics domains aborted before they are ever requested. The page
// renders fully without them (owner verified 2026-12-13) and the byte-goldens
// are ad-independent (#outTable is a pure local-JS render).
//
// FIX 2026-12-14: the original glob patterns ('**/intergient.com/**' etc.)
// NEVER matched - every ad host is a SUBDOMAIN (cdn.intergient.com,
// www.googletagmanager.com, stats.g.doubleclick.net, ...) and the glob form
// required a literal '/domain/' substring, which never occurs (0 of 8 probe
// URLs matched). The ad stack therefore loaded live (analytics pollution),
// and a stalled intergient request could hold the page 'load' event past the
// render timeout (suite runtime ~60s). The regexes below match each domain
// anywhere in the URL - a superset of the domain+'/' form - so any probe URL
// the globs missed is blocked too. Verified: 8/8 ad-host probes blocked,
// Playwire/GTM junk gone, suite runtime ~12s. Exported so
// tests/tools/live-verify-goldens.mjs reuses the exact same blocklist.
const AD_PATTERNS = [
  /intergient\.com/,          // Playwire / Ramp (cdn., cd<hash>.cdn., ...)
  /googletagmanager\.com/,    // GA4 + GTM (www.)
  /google-analytics\.com/,    // (www.)
  /doubleclick\.net/,         // (stats.g., securepubads.g., ...)
  /googleadservices\.com/,    // (www.)
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

// Serve every site-owned request from the local checkout; missing files 404.
async function serveCheckout(page) {
  const respond = (route) => {
    const urlPath = new URL(route.request().url()).pathname;
    const file = urlPath === '/' ? path.join(ROOT, 'index.html') : path.join(ROOT, urlPath);
    fs.readFile(file, (err, data) => {
      if (err) {
        route.fulfill({ status: 404, body: 'Not found: ' + urlPath });
      } else {
        route.fulfill({
          status: 200,
          body: data,
          contentType: MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        });
      }
    });
  };
  for (const host of SITE_HOSTS) await page.route(`https://${host}/**`, respond);
}

async function blockAds(page) {
  for (const pattern of AD_PATTERNS) await page.route(pattern, (route) => route.abort());
}

// Navigate to a locally served page and return once the DOM is ready.
// waitUntil: 'domcontentloaded' instead of the default 'load': third-party
// scripts allowed through (cdnjs) can stall the load event, and every spec
// waits for its own DOM signal (expect polling) rather than the load event.
// Parser-blocking scripts (awesomplete, pokeListObj, inline code) have all
// executed by domcontentloaded; only body onload (checkURI) may still be
// pending - specs that need a render poll for #outTable.
async function loadLocal(page, urlPath) {
  await blockAds(page);
  await serveCheckout(page);
  await page.goto('https://pvpivs.com' + urlPath, { waitUntil: 'domcontentloaded' });
}

// PROVISIONAL goldens carry a provenance comment header; strip it so the
// byte comparison sees only the rendered fragment - same contract as the
// owner-verified Venusaur golden, which has no header.
function loadGolden(name) {
  const raw = fs.readFileSync(path.join(GOLDEN_DIR, name), 'utf8');
  return raw.replace(/^\s*<!--[\s\S]*?-->\s*/, '').trim();
}

module.exports = { serveCheckout, blockAds, loadLocal, loadGolden, AD_PATTERNS };
