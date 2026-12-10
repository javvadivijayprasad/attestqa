---
"attestqa": patch
---

The token budget counts each turn's whole prompt and answer on every provider. A run on Claude (Anthropic or Bedrock) used to leave out the cached part of its prompt, so the same `budgets.tokens` let it go between 1.6 and 3.7 times further than a run on an OpenAI-format model. A Claude run now ends sooner for the same limit: raise `budgets.tokens` if a run that used to finish ends with status `budget`. The page's token totals use the same count.
