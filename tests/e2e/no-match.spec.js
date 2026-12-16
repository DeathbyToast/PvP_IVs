// Locks the no-render behavior of built-in case (b): the query "PidgEot"
// (deliberate wrong case) matches NO pokeListObj key - main() does an
// exact-match lookup - so it logs "main: No Pokémon received by main()"
// and returns BEFORE writing any output. The locked contract is the
// ABSENCE of a render: this is current behavior, never "fix" it.
//
// Owner live-verification URL:
//   https://pvpivs.com/?mon=PidgEot&r=10&cp=2500&f=0&min=1&max=51
//
// The no-match signal is the console log, not a DOM change, so the listener
// must be attached before navigating. (The related built-in case (d) -
// emptying pokeListObj - is not URL-reproducible; documented, not tested.)

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

test('index.html PidgEot case-variant no-match (built-in case b): locks the no-render state', async ({ page }) => {
  const noMonLogged = page.waitForEvent('console', {
    predicate: (msg) => msg.text().includes('No Pokémon received by main()'),
    timeout: 20000,
  });

  // loadLocal = blockAds + serveCheckout + goto(domcontentloaded); the no-match
  // signal arrives via body onload (checkURI), which the console listener
  // catches whenever it fires.
  await loadLocal(page, '/?mon=PidgEot&r=10&cp=2500&f=0&min=1&max=51');
  await noMonLogged;

  // Settle window: main() returned synchronously; nothing re-renders.
  await page.waitForTimeout(500);

  await expect(page.locator('#outTable')).toHaveCount(0);
  expect(await page.evaluate(() => document.getElementById('outputBox').innerHTML)).toBe('');
  expect(await page.evaluate(() => document.getElementById('instructionsBox').innerHTML))
    .toContain('Please enter a valid Pokémon');
  expect(await page.evaluate(() => document.getElementById('feedbackBox').innerHTML)).toBe('<br>');
  await expect(page).toHaveTitle('PvP IVs - Rankings');
});
