---
"attestqa": patch
---

A text your approved test case expects is no longer "repaired" to whatever the page shows. When a test looks for a button named "Remove from cart" because that is what was approved, and the page's button reads "Remove", the run used to treat it as a broken locator, offer the page's name as a repair, and go green once a person approved it; the difference was never reported. Now the locator repair offers no such change, an edit that takes an approved expected value out of a test is refused, and the run is told that this is a possible defect to propose as a bug.
