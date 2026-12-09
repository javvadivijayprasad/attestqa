---
"attestqa": patch
---

Token totals count each model turn once. When the model proposed several tool calls in one turn, the record holds one entry per call, each with the usage of the whole turn, and `aqa replay`, the page of `aqa serve` and `aqa eval` added every entry: a run that sent 660,982 input tokens was shown as 1,125,847. They now take a turn's usage once. The token limit of a run was always counted correctly and is unchanged. Older records are read correctly too; nothing in the record changes.
