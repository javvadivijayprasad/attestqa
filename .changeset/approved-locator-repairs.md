---
"attestqa": minor
---

A locator repair can wait for a person. A new optional setting, `agent.approve_repairs`, takes `off` (the default: repairs are applied without asking, as before), `on-disagreement` or `always`. With `on-disagreement` the run asks only when the evidence behind a repair is in doubt: the two rankers put different candidates first, nothing on the page matched the locator that failed, the new locator is not one of the candidates read from the page, or the edit is not about a locator the run read the page for. The approval shows the test, the failed locator, each ranker's pick and score, whether they agree, the other tests failing on the same locator, and the old and new text. A denial writes nothing, leaves the test failing and reported, and the run does not change that locator again. How repairs are found and ranked is unchanged, and so are the ledger events and the approval file format.
