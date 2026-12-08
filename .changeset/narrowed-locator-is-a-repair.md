---
"attestqa": patch
---

A run that only runs existing tests can repair a locator that matched several elements. Narrowing the locator (`.filter(…)`, `.first()`) while keeping the same check was refused as weakening the test; it is now accepted, and the refusal for an edit that changes the check as well says how to write the repair.
