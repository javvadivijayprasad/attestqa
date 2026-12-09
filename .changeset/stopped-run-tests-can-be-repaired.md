---
"attestqa": patch
---

The tests a stopped run left behind can be repaired or replaced by the next run. When a run ended before running the tests it wrote, the next run for the same story was told to treat them as new, but once its design added a test case every one of them was locked: each correction was refused as "an existing test would lose an assertion", and the run ended blocked after two million tokens. That story's own scenarios and tests are no longer locked in such a run. Other stories' tests in the same files, and tests that did run, stay protected as before.
