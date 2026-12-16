# Live verification of traffic-coverage goldens - 2026-12-14

Tool: `tests/tools/live-verify-goldens.mjs` (manual, never runs in CI). Protocol: fresh context per case; intergient/googletagmanager/google-analytics/doubleclick/googleadservices blocked; GET-only; pvpivs.com NOT intercepted; byte-exact compare with golden header stripped (same contract as siteHarness.loadGolden). Concurrency 3, stagger 200ms.

## Table goldens (851 URLs)

- verified byte-exact: **851**
- divergences: **0**
- errors: **0**
- distinct golden files: 826 (verified 826, divergent 0)

## Page-load live sanity (3 URLs)

- `/`: title="PvP IVs - Rankings", #outTable count=0
- `/calculator.html`: title="PvP IVs - Calculator", #outTable count=0
- `/indexTest.html`: title="PvP IVs - Rankings (Beta)", #outTable count=0
