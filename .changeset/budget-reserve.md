---
"attestqa": minor
---

Part of a run's budget can be kept for the repair stage. `agent.budgets.reserve.heal` takes `steps` and `tokens`; the stages other than repair may then use the budget less that between them, so a stage that gets stuck no longer leaves a broken locator without a turn. The repair stage can also use what the others leave. When nothing needs repairing the reserve is not spent and the run ends with it unused. The end of the run prints how the budget was split, and the ledger's `end` event carries the same figures. Without the setting, or with zeros, a run is budgeted exactly as before: the same config hash, the same checks, the same ledger.
