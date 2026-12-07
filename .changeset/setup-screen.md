---
"attestqa": minor
---

A project can be set up in the web page. `aqa serve` in a folder with no config now opens on a Set up screen (and no longer needs `--config`): the tracker, the AI model, the application under test and its test account, each with a button that tests the connection before anything is saved. Saving writes `.env` (after making sure git ignores it), `ai-quality.config.yaml` and, when the folder has none, a `playwright.config.ts` that keeps a screenshot, a video and a step recording for every failed test. A key is written once and never shown again; a value already saved is replaced only by one you type, and the old `.env` is kept beside the new. OpenAI with an API key is now a choice in the page and in `aqa init` (`--model openai --model-name <name>`).
