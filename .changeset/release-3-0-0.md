---
"attestqa": major
---

This release is numbered 3.0.0. It carries what the plan of 12 Nov 2026 had as 2.7.0 to 2.11.0 (memory across runs, the local web page, responsive and cross-browser tests, budget reservation, settings in the web page, the agent split, the visual check) in one release, by the maintainer's decision of 5 Dec 2026 (ADR-009). API testing and the stages after it move up one major each. Nothing is removed and every new setting is off by default: a project that sets none of them runs as it did on 2.6.0. One tool result changes shape, described with the cross-browser kind: `pw.run_tests` on a suite with several Playwright projects returns one row per test with its result per browser.
