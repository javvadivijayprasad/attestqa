---
"attestqa": patch
---

A new package in the repository, `@attestqa/embedder-bedrock`: an embedder plug-in that turns text into vectors with Amazon Titan Text Embeddings v2 on Bedrock, signed in through the AWS credential chain. It is built ahead of the engine change that loads it and is not on npm yet. Nothing in `attestqa` uses it in this change; `VERSIONS.md` and `RELEASING.md` record its state.
