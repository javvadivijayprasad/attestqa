---
"attestqa": minor
---

Evidence of a test run, opened from the page. Each run of the suite in a run also writes Playwright's own HTML report into the run's folder, and **Open the Playwright report**, on the run's screen and on an open approval, shows every test with its steps and, for a failed test, its screenshot, video and trace. The report is served from a second address on this machine that serves nothing else. `pw.run_tests` records the failing test's video beside its screenshot and trace.
