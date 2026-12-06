---
"attestqa": minor
---

A new kind of test, `responsive`, for `agent.test_types`. A responsive design item names the viewports it is checked at as width x height and says what changes on the page there; the test sets each of those widths itself, and a test that does not is reported as not matching its design. Like accessibility, an item of this kind may cover the story as a whole and cite the config, and does not stand in for the test of a criterion. A project that does not list the kind runs exactly as before.
