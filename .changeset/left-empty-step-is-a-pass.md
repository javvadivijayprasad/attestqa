---
"attestqa": patch
---

A test with a step such as "I leave the Password field empty" is no longer reported as not implemented. The step rightly does nothing; it is recognised by the generator's own comment together with a title that says the field is left empty. The count of passed tests is also corrected for a suite that runs in several browsers: a test that is taken out of the count is taken out once per browser (9 passes were shown as 8).
