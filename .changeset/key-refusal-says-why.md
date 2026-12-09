---
"attestqa": patch
---

Testing a key on the Set up screen says why it was refused when the provider says so: "OpenAI refused the key: it has expired; create a new key". Before, an expired key and a mistyped one both read "refused the key", which looks like a fault in attestqa when the key is the one that worked the day before. Only the provider's short code is read; its sentence, which can quote part of the key, is never shown.
