---
"attestqa": minor
---

Settings can be changed from the `aqa serve` page: the kinds of test a design must cover, the budget and what is kept of it for repairs, and what a person approves. A change is shown first as the lines that would change in the config file and is written only when saved; comments and every other line stay as they are. A value the config loader would refuse is refused with its message, and a file edited since the page read it is not overwritten. Keys and passwords are not shown and are never read: they stay in `.env`.
