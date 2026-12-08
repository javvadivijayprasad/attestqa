---
"attestqa": patch
---

A run no longer ends early because its locator-repair step had nothing to change. When the repair step replied that no locator fix applied, the run took that as its final answer and used up its one chance to act on what the final check found; a test the run could have corrected was left failing and the run ended blocked. The repair step now hands that test back, and the run goes on to correct the test or propose a bug.
