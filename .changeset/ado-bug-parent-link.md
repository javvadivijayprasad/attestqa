---
"attestqa": patch
---

A bug filed in Azure DevOps is now really a child of its story. The story was named when the bug was created, but Microsoft's server made no link from it, so the bug stood alone. attestqa now reads the new bug and adds the parent link when it is missing; if Azure DevOps refuses, the bug is still filed and the run's report says it must be linked by hand. The report's "Defects found" line now also counts the files attached to an Azure DevOps bug.
