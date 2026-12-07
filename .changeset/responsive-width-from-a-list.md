---
"attestqa": patch
---

A responsive test that sets each width in turn from a list is no longer reported as setting none. A test written as `for (const width of [390, 768])` with `page.setViewportSize({ width, … })` passed in every browser and the run still ended blocked, saying the test "never sets a viewport 390, 768 wide", because the check looked only for the number written inside the call. The width now also counts when the call takes it from a name and the number stands in the test's code; a number that is only in a title, a message or a comment does not count, and a list that leaves out a width the design names is still reported.
