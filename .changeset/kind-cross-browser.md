---
"attestqa": minor
---

A new kind of test, `cross-browser`, and results per browser. A cross-browser design item names at least two of chromium, firefox and webkit; a design naming a browser the project's `playwright.config.ts` has no project for is sent back before a reviewer sees it, saying which browsers the project runs. `pw.run_tests` now returns one row per test with its result in each Playwright project (`browsers`), a failure names the projects it failed in, and the summary lists the projects. Before this, a suite with several projects returned one unlabelled row per project for each test. A suite with one project returns what it returned before.
