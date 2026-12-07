---
"attestqa": minor
---

A project set up with 3.1.0 asks before a failing test's locator is changed (`approve_repairs: always` is written by `aqa init` and the set-up screen; a config without the key is unchanged). The question shows the line as it is and as it would be, and now says so when the new line finds less exactly than the old one: it takes the first match on the page, drops a name or a text the old one had, or looks at the whole page where the old one looked inside one part of it.
