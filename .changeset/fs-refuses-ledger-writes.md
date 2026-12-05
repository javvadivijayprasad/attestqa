---
"attestqa": patch
---

The agent's file tool no longer writes inside the ledger folder. A ledger kept in the workspace (the default, `.aqa`) was writable like any other folder there. `fs.write_file` and `fs.replace_in_file` now refuse a path inside the `--ledger` folder and say why; reading is unchanged. None of the 941 file writes in the recorded runs was inside a ledger folder.
