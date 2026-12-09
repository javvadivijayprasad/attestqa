---
"attestqa": patch
---

The result on a run's page is the last run of the whole suite. A run that ended at 6 passed and 3 failed, then checked the one failing test alone, showed "0 passed, 3 failed — the last of 4 runs of the suite". Runs of one test alone are now counted beside the result, not as it, and the page says when the test file stopped compiling after the result shown.
