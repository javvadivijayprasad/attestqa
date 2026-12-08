---
"attestqa": patch
---

The scenario written to the feature file is held to the one you approved. With test cases shown as Given / When / Then, a scenario that drops an approved part (Given, When or Then), drops a check, or changes a quoted value is refused before it is written, and the approved steps are quoted back. A step may still be reworded so that the generator understands it, and steps may be added. Before, nothing compared the two: a run wrote four scenarios without their approved "Given I am on the sign-in page", and every test failed for not opening the page.
