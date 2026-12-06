---
"attestqa": minor
---

A new kind of test, `visual`: the page, or a region of it, compared with an approved image (`toHaveScreenshot`). A person approves the first image and any intended change. No run of the suite creates or changes an approved image any more: `pw.run_tests` takes out an image the run wrote, puts back one it changed, and returns the new picture as a candidate; the new tool `pw.approve_snapshots` puts the candidates to a person, naming each picture's file, and on approval makes that exact picture the approved image. The approval is asked whatever `policy.write_workspace` says, a denial is final for that image in the run, and the test then stays failing and is reported. A visual test may not set a tolerance its approved design item does not state. Projects that already keep Playwright screenshots keep them; what changes is that a run through attestqa no longer adds or updates one by itself.
