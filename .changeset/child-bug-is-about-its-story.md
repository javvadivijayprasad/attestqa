---
"attestqa": patch
---

On Azure DevOps, a run no longer ends blocked on a failing test whose bug an earlier run already filed. The bug is a child of the story, and the run now reads that link: the failing test is reported as a known, open defect instead of "failing with no bug".
