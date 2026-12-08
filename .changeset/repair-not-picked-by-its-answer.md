---
"attestqa": patch
---

A locator repair may no longer pick the element by the same text its check then reads. Such a repair made the check true on any page that shows the text, so a step meant to prove "the product page is open" also passed on the product list. The run is told to pick the element by where it is instead.
