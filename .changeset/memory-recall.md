---
"attestqa": minor
---

A run can ask what earlier runs observed. Add `memory` to `--servers` and the agent gets one read-only tool, `memory.recall`: when a test fails it looks up that test and the locator that failed, and gets back the facts the earlier ledgers support (the test is known to be unstable, a repair of this locator was denied by a person and why, a repair that worked before), each with what confirmed it, the date it was last seen and the ledger events behind it. It is off unless named, it answers from the ledgers themselves and not from a file, there is no tool that writes a fact, and the call with its whole result is in the run's ledger. A fact decides nothing: triage, the bug rules and the final check judge the run's own results as before. A run without the tool has the same instructions and the same ledger as before.
