---
"attestqa": patch
---

Implementing a step the generator left unbound is no longer refused as "taking out" an approved value. The rule that keeps a test's approved expectation counted every mention of the value, including the `test.fixme` reason, the `[SKIPPED]` step title and the `// TODO` comment that go away when the step is implemented, so a correct edit was refused five times and the run stopped before any test ran. The value is now counted only where the test's code uses it; an edit that removes it from a check is refused as before.
