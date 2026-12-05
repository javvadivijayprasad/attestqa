---
"attestqa": minor
---

A run now records the version of the project it started from, and `aqa memory` uses it to recognise a flaky test across runs. Before the first model turn `aqa run` reads git in the workspace and writes an optional `project` field into the ledger's `request` event: the commit, the workspace folder's own tree in that commit, whether files differ from it, and a hash of those files' paths and content. It prints `aqa: project at <commit>`. git is only read, no file content is recorded, and a workspace outside a git repository records nothing. `aqa memory rebuild` then calls a test flaky when its result differs between two runs that started from the same project version and configuration, using only results from before either run changed anything; `aqa memory why` says the fact was confirmed across runs, and that the application's own version is not known. Runs recorded before this version are not compared. No run reads the new field or the facts.
