---
"attestqa": minor
---

`aqa memory` rebuilds, from the run ledgers and nothing else, what earlier runs observed. `aqa memory rebuild` writes `<ledger>/memory/facts.jsonl` with four kinds of fact: a test whose result changed between two suite runs with nothing changed in between (`flaky-test`), the tests each story had when the suite was last green (`story-tests`), a locator repair to a candidate read from the page after which the test passed (`repair-worked`, marked when a person approved it), and a repair a person denied, with the reason (`repair-denied`). Every fact names the ledger events it was learned from; `aqa memory list` prints the facts and `aqa memory why <key>` prints one with what confirmed it. The same ledgers always give the same file. No model is called, and no run reads these facts yet: this is the first part of memory across runs.
