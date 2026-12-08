---
"attestqa": patch
---

A story with no epic above it now has a feature file of its own, named for the story (`features/story-<id>-<title>.feature`). The file was named for the epic only, so for such a story attestqa could not see the tests an earlier run had written and wrote them all again on every run. A second run now finds them and only runs them, as it does for a story under an epic.
