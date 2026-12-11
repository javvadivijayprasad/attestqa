---
"attestqa": patch
---

A corrected test design that you approve a second time in the same run now takes effect. Before, the run was told every test was already written and not to change the feature file or the script, so a test with wrong data (a wrong password in a step, for example) stayed wrong, and the run asked for the design again or proposed a bug for it. Now the run compares the new design with the one in force before it (the first one you approved in that run, or the one carried over from an earlier run of the same story), including the values in each scenario's steps, names the tests that differ at the approval, and corrects those tests and no others.
