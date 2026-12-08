---
"attestqa": patch
---

A run started on the QA sub-task attestqa keeps under a Jira story now stops at once and names the story. Before, the sub-task was read as a story: the run designed a second set of tests from the parent story's text, and Jira then refused the bug and the record because nothing can be filed under a sub-task. The New run page says the same when you look such an item up.
