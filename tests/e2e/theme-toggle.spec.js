// Break-detection coverage for toggleTheme() (includes/darkLightThemes.js)
// on BOTH pages that load the include. The click listener, the toggle
// function, and the init block all live in that one file; a minimal break
// (e.g. a no-op toggleTheme) must fail here on both pages.
// Determinism: colorScheme pinned to dark so the init block (which
// auto-toggles only for light-preferring users or a stored "light"
// preference) leaves a stable starting state.
// Probes: 2026-12-14.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

test.use({ colorScheme: 'dark' });

for (const url of ['/', '/calculator.html']) {
  test(`theme toggle round-trips dark -> light -> dark on ${url} (toggleTheme)`, async ({ page }) => {
    await loadLocal(page, url);
    await page.waitForSelector('#theme-toggle-icon');
    // darkLightThemes.js loads async defer: wait for the function (and its
    // click binding) before interacting.
    await page.waitForFunction(() => typeof toggleTheme === 'function');

    const state = () => page.evaluate(() => ({
      dark: document.documentElement.classList.contains('dark'),
      src: document.getElementById('theme-toggle-icon').src,
      alt: document.getElementById('theme-toggle-icon').alt,
      saved: localStorage.getItem('colorTheme'),
    }));

    // Start: dark theme, sun icon offered, nothing saved yet.
    let s = await state();
    expect(s.dark).toBe(true);
    expect(s.src).toContain('sun.svg');
    expect(s.alt).toBe('Sun icon');
    expect(s.saved).toBeNull();

    // Click 1: -> light. Icon becomes the moon, preference saved.
    await page.locator('#theme-toggle-icon').click();
    s = await state();
    expect(s.dark).toBe(false);
    expect(s.src).toContain('moon.svg');
    expect(s.alt).toBe('Moon icon');
    expect(s.saved).toBe('light');

    // Click 2: -> dark again, full round trip.
    await page.locator('#theme-toggle-icon').click();
    s = await state();
    expect(s.dark).toBe(true);
    expect(s.src).toContain('sun.svg');
    expect(s.alt).toBe('Sun icon');
    expect(s.saved).toBe('dark');
  });
}