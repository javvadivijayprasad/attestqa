---
"attestqa": patch
---

A sign-in step that names the test account's variable (`enter "AQA_APP_PASS" into the Password field`) now types the password, not the name. When the spec is generated, such a step is changed to read `process.env["AQA_APP_USER"]` or `process.env["AQA_APP_PASS"]`, and the result of the generation says how many were changed. Before, the run had to correct those lines itself, and one did so only after the suite had failed twice.
