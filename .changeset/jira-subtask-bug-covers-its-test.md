---
"attestqa": patch
---

On Jira, an open bug filed as a sub-task of the story now covers its failing test. Such a bug has no link to the story, only a parent, and it was not counted: the run refused to file the bug a second time, and then still ended as needing a person for the failure that bug already records. It now ends done, with the known bug named as the limitation, as on Azure DevOps.
