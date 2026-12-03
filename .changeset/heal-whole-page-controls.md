---
"attestqa": patch
---

The locator healer now sees the controls of the whole page. The page snapshot kept with a failing test is its first 4,000 characters, and that was all `aqa.heal_locator` ranked, so on a long page a control lower down was reported as not on the page (a contact form at the foot of a home page, for example) and the repair was never proposed. When the snapshot is cut, the failure now also carries one line for each clickable or typeable control of the whole page, and the healer ranks those too. Nothing changes for a page that fits.
