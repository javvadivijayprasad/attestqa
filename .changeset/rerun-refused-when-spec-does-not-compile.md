---
"attestqa": patch
---

A test file that does not compile is no longer run again and again. When an edit left the spec unparseable, the runtime ran the suite before every turn and the model ran it again in the turn: fifteen runs of the same file, each ending at the same syntax error, until the run was blocked. Now the suite is not run again until a spec or a page object has been written, and the model is told the error, the line to read and how to correct it. Found in the full test of 9 Dec 2026.
