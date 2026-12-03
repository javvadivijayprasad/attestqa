---
"attestqa": patch
---

A locator that sits inside an `expect(...)` line can be repaired while a run is also completing or changing design items. The rule that keeps existing tests as they are compared assertion lines as text, so the repaired line read as a lost assertion and the edit was refused until the run ended blocked. The change is now accepted when the line keeps the same matcher and expected value and the new locator is one of the candidates read from the page for the old one. A changed assertion with no such reading behind it is still refused.
