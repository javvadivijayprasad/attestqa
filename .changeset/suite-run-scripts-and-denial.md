---
"attestqa": minor
---

Before the tests first run, you can read each scenario and what its script checks, and send it back. In the web page (`aqa serve`) the question "Run the tests" now shows every test as it is written at that moment: its scenario from the feature file (Given / When / Then) and each check its script makes, this story's tests first. Denying with a reason is now a correction, not the end of the run: the reason goes to the agent, and you are asked again once a scenario, a test or a page object has been changed, and not before. A third denial ends the run. A denial with no reason ends the run, as before. Until now a denial of the run ended it whatever the reason when the model had asked, and when the runtime itself had asked, the same question came straight back with nothing changed. Needs `approve_execution: true`, which `aqa init` writes.
