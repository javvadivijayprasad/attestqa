---
"attestqa": minor
---

A bug belongs under its story. A bug filed in Azure DevOps, which was already created as a child of the story, now carries the failing test's screenshot, video and trace as attachments. In Jira, `agent.bug_as: subtask` creates the bug as a sub-task of the story (default `linked`: a Bug with a link, as before); a later run still finds such a bug when it reads the project's bugs.
