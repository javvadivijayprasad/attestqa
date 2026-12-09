---
"attestqa": patch
---

The cache share and the cost of a run are right for OpenAI-format models. OpenAI, Azure OpenAI, a gateway, a local server and Copilot report the tokens read from cache inside the input count; Claude reports them beside it. The reports read every provider the Claude way, so a gpt-5.5 run with 83% of its input read from cache was shown as 46%, and `aqa eval` with a price for such a model would have charged the cached tokens twice. Both now follow the provider recorded with each model turn. Runs on Claude read as before, older records are read correctly, and nothing in the record changes.
