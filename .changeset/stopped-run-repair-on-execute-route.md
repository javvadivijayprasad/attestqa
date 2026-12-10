---
"attestqa": patch
---

The tests a stopped run left can be repaired by the next run when that run only executes them. Removing stray text after an assertion, which kept the file from compiling, was refused as taking away an assertion, and the run ended blocked with no test run.
