---
"attestqa": patch
---

A run no longer stays in locator-repair mode for a test the repair step can do nothing with. When a locator matched several elements, the repair step answered that the control might be missing and the run could not leave repair mode, where no bug can be proposed; a real defect found by another test of the same story then went unreported and the run ended blocked. The repair step now says such a test must name which element it means, and its "nothing to repair" answer releases the run to correct the test or propose the bug.
