# Changelog

## 3.2.0

### Minor Changes

- 610c377: Add your own scenarios at the design approval. With `agent.own_scenarios: true` (Settings: "Let me add my own scenarios at the approval"; it needs `design_scenarios` and is off unless set), the card in the local page that asks you to approve the test cases has an editor under them: choose what the scenario covers (a criterion of the story, or "Not in the story"), its kind (functional or security), and write it as Given / When / Then. It is checked by the rules a proposed test case goes through, and you are told what is wrong before anything is written. One Approve approves the proposed cases and yours together; yours become items of the approved design (the next `D<n>`, marked as added by you), and are written, tagged, implemented and reported like the others. A scenario you added stays in the design if the run proposes it again, and the mark that makes you its source cannot be set by the model: an item carrying it is refused unless the run's record shows you adding it. The approval file gains two optional fields (`adding` on the request, `added` on the answer) and the `approval_resolved` event an optional `added`; without the setting nothing reads them and a run is as it was.

### Patch Changes

- bb8b18c: Record that 3.1.5 shipped. `VERSIONS.md` shows 3.1.5 as current (npm and the Marketplace, 10 Dec 2026) with its Zenodo DOI (10.5281/zenodo.25072760); both citation files carry it, and the roadmap lists it as released and sets the order after it: 3.2.0 your own scenarios at the design approval, 3.3.0 choosing the script file, 3.4.0 the performance smoke.
- bad8129: A scenario you added at the design approval is now marked "added by the reviewer" in the coverage report, in the page's coverage and in the test cases posted to the tracker. Before, it was listed like a proposed case and only the run record said a person had added it. Your name is not sent to the tracker.
- e42205e: A corrected test design that you approve a second time in the same run now takes effect. Before, the run was told every test was already written and not to change the feature file or the script, so a test with wrong data (a wrong password in a step, for example) stayed wrong, and the run asked for the design again or proposed a bug for it. Now the run compares the new design with the one in force before it (the first one you approved in that run, or the one carried over from an earlier run of the same story), including the values in each scenario's steps, names the tests that differ at the approval, and corrects those tests and no others.

## 3.1.5

### Patch Changes

- 93171b3: After a person approves the image of a visual test, the whole suite is run again. It was refused as unchanged, so the report still counted the visual test as failed although it passed.
- 24aa646: Record that 3.1.4 shipped. `VERSIONS.md` shows 3.1.4 as current (npm and the Marketplace, 10 Dec 2026) with its Zenodo DOI (10.5281/zenodo.25028333); both citation files carry it, and the roadmap lists it as released.
- 056d5fb: `aqa eval` knows the list prices of `gpt-5.5` and `gpt-4o` (read on 10 Dec 2026), so a run on either has a cost in the report without a `--prices` file.
- 93171b3: A design no longer leaves out the responsive or the visual kind because no acceptance criterion mentions it: the method says what to design when nothing is known to change between widths, and that the image of a visual test need not exist yet.
- 93171b3: A run the model provider's own safety check ended says so on its page, with what to do: start the run again, and change the model if it happens twice.
- 93171b3: The tests a stopped run left can be repaired by the next run when that run only executes them. Removing stray text after an assertion, which kept the file from compiling, was refused as taking away an assertion, and the run ended blocked with no test run.
- 93171b3: The token budget counts each turn's whole prompt and answer on every provider. A run on Claude (Anthropic or Bedrock) used to leave out the cached part of its prompt, so the same `budgets.tokens` let it go between 1.6 and 3.7 times further than a run on an OpenAI-format model. A Claude run now ends sooner for the same limit: raise `budgets.tokens` if a run that used to finish ends with status `budget`. The page's token totals use the same count.

## 3.1.4

### Patch Changes

- ad393a1: The README on npm says how to use attestqa, step by step, and links to the demo video: install it in a Playwright project, start the page with `npx aqa serve`, set up, start a run for a story, approve, read the result, and what to do when a run stops. Its status line said 2.0.2 and now says the current version. Also records that 3.1.3 shipped: `VERSIONS.md` shows it as current (npm and the Marketplace, 9 Dec 2026) with its Zenodo DOI (10.5281/zenodo.25026961), and both citation files carry it.

## 3.1.3

### Patch Changes

- 86f3bab: The cache share and the cost of a run are right for OpenAI-format models. OpenAI, Azure OpenAI, a gateway, a local server and Copilot report the tokens read from cache inside the input count; Claude reports them beside it. The reports read every provider the Claude way, so a gpt-5.5 run with 83% of its input read from cache was shown as 46%, and `aqa eval` with a price for such a model would have charged the cached tokens twice. Both now follow the provider recorded with each model turn. Runs on Claude read as before, older records are read correctly, and nothing in the record changes.
- 2abde39: Record that 3.1.1 and 3.1.2 shipped. `VERSIONS.md` shows 3.1.2 as current (npm and the Marketplace, 9 Dec 2026) and records both Zenodo DOIs (3.1.1: 10.5281/zenodo.25016920; 3.1.2: 10.5281/zenodo.25023195); both citation files carry them. The roadmap lists both as released.
- f2d5f2b: Token totals count each model turn once. When the model proposed several tool calls in one turn, the record holds one entry per call, each with the usage of the whole turn, and `aqa replay`, the page of `aqa serve` and `aqa eval` added every entry: a run that sent 660,982 input tokens was shown as 1,125,847. They now take a turn's usage once. The token limit of a run was always counted correctly and is unchanged. Older records are read correctly too; nothing in the record changes.

## 3.1.2

### Patch Changes

- 4b31ae1: A test case for an open bug is no longer sent back with two instructions that contradict each other. When "confirmation" was not among the kinds ticked for the run, an item covering a bug was told its type was out of scope and, once changed, that its type must be confirmation; the run ended after six rounds. It now gets one message: remove the item and list the bug as excluded, with the reason.
- 4b31ae1: An edit that replaces the first half of a comment line with code is not written. The generator leaves long `// TODO: … . Add a locator field to the POM, or …` lines; an edit that replaced only the start of one left the rest behind as code and the spec stopped compiling. The file tool now refuses that edit, writes nothing, and shows the rest of the line so the next edit takes the whole of it.
- 4b31ae1: A test file that does not compile is no longer run again and again. When an edit left the spec unparseable, the runtime ran the suite before every turn and the model ran it again in the turn: fifteen runs of the same file, each ending at the same syntax error, until the run was blocked. Now the suite is not run again until a spec or a page object has been written, and the model is told the error, the line to read and how to correct it. Found in the full test of 9 Dec 2026.
- 4b31ae1: The result on a run's page is the last run of the whole suite. A run that ended at 6 passed and 3 failed, then checked the one failing test alone, showed "0 passed, 3 failed — the last of 4 runs of the suite". Runs of one test alone are now counted beside the result, not as it, and the page says when the test file stopped compiling after the result shown.
- 4b31ae1: A run that did not finish now says what you can do next, under "What you can do now" on its page: which test file no longer compiles and at which line, that starting the run again repairs it, which files are safe to delete when that does not help, when to change the model on the Set up screen, and for a run that ended in an error whether it was the key, the model's name, the quota or an address. Before, the page showed one sentence from the run's record and no next step.
- 4b31ae1: The Set up screen, opened on a project that is already set up, shows the saved values and saves what you change. The form used to open empty, and a model name changed on it was not written unless a box at the foot of the screen was ticked ("Nothing needed to change"), so the next run used the old model. The model, the project key or story range, the application's address and the spend limit are now updated in the existing config file, and the rest of the file stays as it is. Keys, tokens and passwords are still never shown.
- 4b31ae1: The tests a stopped run left behind can be repaired or replaced by the next run. When a run ended before running the tests it wrote, the next run for the same story was told to treat them as new, but once its design added a test case every one of them was locked: each correction was refused as "an existing test would lose an assertion", and the run ended blocked after two million tokens. That story's own scenarios and tests are no longer locked in such a run. Other stories' tests in the same files, and tests that did run, stay protected as before.

## 3.1.1

### Patch Changes

- 9088a73: The Documents screen, opened before the project is set up, now links to Set up beside "Set the project up first: there is no config file yet." The line alone did not say where to go.
- d1315a6: Record that 3.1.0 shipped. `VERSIONS.md` shows 3.1.0 as current (npm and the Marketplace, 8 Dec 2026) and records its Zenodo DOI (10.5281/zenodo.24987403); both citation files carry the same DOI. The roadmap lists 3.1.0 as released and moves the performance smoke and guided exploration one release on (3.2.0, 3.3.0).
- 9088a73: Testing a key on the Set up screen says why it was refused when the provider says so: "OpenAI refused the key: it has expired; create a new key". Before, an expired key and a mistyped one both read "refused the key", which looks like a fault in attestqa when the key is the one that worked the day before. Only the provider's short code is read; its sentence, which can quote part of the key, is never shown.
- 9088a73: The Set up screen has one button, **Save**. "Save and start the first run" read as if a paid run began at once, and "Save only" beside it left a new user unsure which to press. After a save that leaves nothing missing, the screen offers the next step: start a run, or add requirement documents.
- 9088a73: The Set up screen says a refused save at the field it is about, and moves there. A save with the project key left empty was refused with "say which stories it may work on" beside the button at the foot of a form longer than a screen, in the Azure DevOps wording although the Jira field is labelled "Project key it may work in". The refusal now uses the words of the field for the chosen tracker, is shown under that field, and the field gets the cursor. Found in the full test of 9 Dec 2026.

## 3.1.0

### Minor Changes

- 7ae43f8: A bug belongs under its story. A bug filed in Azure DevOps, which was already created as a child of the story, now carries the failing test's screenshot, video and trace as attachments. In Jira, `agent.bug_as: subtask` creates the bug as a sub-task of the story (default `linked`: a Bug with a link, as before); a later run still finds such a bug when it reads the project's bugs.
- 7ae43f8: A project set up with 3.1.0 asks before a failing test's locator is changed (`approve_repairs: always` is written by `aqa init` and the set-up screen; a config without the key is unchanged). The question shows the line as it is and as it would be, and now says so when the new line finds less exactly than the old one: it takes the first match on the page, drops a name or a text the old one had, or looks at the whole page where the old one looked inside one part of it.
- b569280: The web page (`aqa serve`) is laid out around what a person does. **New run** shows the story back before anything starts: type its number, choose Find the story, and its title, state and acceptance criteria are read from the tracker; each kind of test has a line saying what it is; you can add a note for the run; and "What will happen" lists the steps of the run with "asks you" on each one that stops for your decision. **Approvals** is a tab of its own with the number waiting, every open question across all runs and the last answers given. When a run needs you, a small box appears on whatever screen you are on, and the browser can also show a desktop notice. **Runs** says for each run its story, where it is and its last result. A run started from the page now waits a day for an answer by default, not 30 minutes; you can choose a shorter wait.
- 7ae43f8: Requirement documents in the web page. A new **Documents** screen names the folders that hold the project's specifications, reads them (what `aqa index` does) and lets you try the search a run makes. **New run** shows the passages that share words with the story you found and lets the run search the documents. Word files (`.docx`) are now read as well as Markdown and plain text; a PDF is listed as left out, with what to do. Reading the documents calls no model and sends nothing anywhere.
- 52b4937: The web page (`aqa serve`) says in plain words what a run is asking and where it is. In the first user test of 3.0.0 the person approving could not tell what was being asked: an approval showed the tool call (`aqa.test_design(items=[{"id":"D1"…`), and a run in progress showed only its ledger lines. Now an approval names what is asked ("Test cases for your approval (4)", "Run the tests", "Create 3 test cases in Azure DevOps", "File 1 bug in Jira", "Change a locator in pages/home.page.ts") and what approving and denying each do. A test design is shown as its test cases, a tracker write as the text that would be written, a locator repair as the line now and after. The exact request stays on the page, folded, and is still what is approved and recorded. A run shows six steps (read the story, test cases, write the tests, run the tests, report, finished) with one sentence for what is happening now, a table of test results with one row per test and browser, and, when it ends blocked, what its final check found. Nothing is added to the ledger or the approval file.
- 82f82b3: A project can be set up in the web page. `aqa serve` in a folder with no config now opens on a Set up screen (and no longer needs `--config`): the tracker, the AI model, the application under test and its test account, each with a button that tests the connection before anything is saved. Saving writes `.env` (after making sure git ignores it), `ai-quality.config.yaml` and, when the folder has none, a `playwright.config.ts` that keeps a screenshot, a video and a step recording for every failed test. A key is written once and never shown again; a value already saved is replaced only by one you type, and the old `.env` is kept beside the new. OpenAI with an API key is now a choice in the page and in `aqa init` (`--model openai --model-name <name>`).
- 71e02c2: Before the tests first run, you can read each scenario and what its script checks, and send it back. In the web page (`aqa serve`) the question "Run the tests" now shows every test as it is written at that moment: its scenario from the feature file (Given / When / Then) and each check its script makes, this story's tests first. Denying with a reason is now a correction, not the end of the run: the reason goes to the agent, and you are asked again once a scenario, a test or a page object has been changed, and not before. A third denial ends the run. A denial with no reason ends the run, as before. Until now a denial of the run ended it whatever the reason when the model had asked, and when the runtime itself had asked, the same question came straight back with nothing changed. The question is also no longer asked while this story's tests are still the empty outlines the generator writes: the first run waits until they are written, so what you read is the tests and their checks, not three tests that check nothing. Needs `approve_execution: true`, which `aqa init` writes.
- 7ae43f8: The test cases you approve can be shown as Given / When / Then. With `agent.design_scenarios: true` (Settings: "Show the test cases as Given / When / Then"; written by `aqa init` and the set-up screen for a new project) each item of the test design carries the scenario that will be written, and a design without them is sent back before you are asked. Off, the design tool is exactly as it was.
- 7ae43f8: Evidence of a test run, opened from the page. Each run of the suite in a run also writes Playwright's own HTML report into the run's folder, and **Open the Playwright report**, on the run's screen and on an open approval, shows every test with its steps and, for a failed test, its screenshot, video and trace. The report is served from a second address on this machine that serves nothing else. `pw.run_tests` records the failing test's video beside its screenshot and trace.

### Patch Changes

- bade246: A bug filed in Azure DevOps is now really a child of its story. The story was named when the bug was created, but Microsoft's server made no link from it, so the bug stood alone. attestqa now reads the new bug and adds the parent link when it is missing; if Azure DevOps refuses, the bug is still filed and the run's report says it must be linked by hand. The report's "Defects found" line now also counts the files attached to an Azure DevOps bug.
- 81744bb: The run page says what is left for you in plain words. A run that did its work and left something for a person was shown as "blocked" in red, and "What needs a person" printed the instruction written for the model. The page now shows "needs a person", says whether the run finished its work or stopped early, names the tests that still fail with no bug filed, and says what you can do about them.
- 3208402: On Azure DevOps, a run no longer ends blocked on a failing test whose bug an earlier run already filed. The bug is a child of the story, and the run now reads that link: the failing test is reported as a known, open defect instead of "failing with no bug".
- 056288d: A sign-in step that names the test account's variable (`enter "AQA_APP_PASS" into the Password field`) now types the password, not the name. When the spec is generated, such a step is changed to read `process.env["AQA_APP_USER"]` or `process.env["AQA_APP_PASS"]`, and the result of the generation says how many were changed. Before, the run had to correct those lines itself, and one did so only after the suite had failed twice.
- 7e6bdb7: Record that 3.0.0 shipped. `VERSIONS.md` shows 3.0.0 as current (npm and the Marketplace, 7 Dec 2026) and records its Zenodo DOI (10.5281/zenodo.24937540); both citation files carry the same DOI; `ROADMAP.md` lists 3.0.0 as shipped; ADR-009 records what shipped and how it was checked. `RELEASING.md` now names the package's own `CITATION.cff` in the files to commit: it was left out of the 3.0.0 release commit, so the copy inside the 3.0.0 npm package still says 2.6.0.
- d478635: A text your approved test case expects is no longer "repaired" to whatever the page shows. When a test looks for a button named "Remove from cart" because that is what was approved, and the page's button reads "Remove", the run used to treat it as a broken locator, offer the page's name as a repair, and go green once a person approved it; the difference was never reported. Now the locator repair offers no such change, an edit that takes an approved expected value out of a test is refused, and the run is told that this is a possible defect to propose as a bug.
- 81744bb: A run no longer ends early because its locator-repair step had nothing to change. When the repair step replied that no locator fix applied, the run took that as its final answer and used up its one chance to act on what the final check found; a test the run could have corrected was left failing and the run ended blocked. The repair step now hands that test back, and the run goes on to correct the test or propose a bug.
- 2d024ee: On a Jira story the run page no longer jumps to "Report" at the start. Reading the story's comments was counted as writing to the tracker, so the progress bar ticked "Test cases", "Write the tests" and "Run the tests" before any of them had happened.
- 9879082: On Jira, an open bug filed as a sub-task of the story now covers its failing test. Such a bug has no link to the story, only a parent, and it was not counted: the run refused to file the bug a second time, and then still ended as needing a person for the failure that bug already records. It now ends done, with the known bug named as the limitation, as on Azure DevOps.
- 056288d: A test with a step such as "I leave the Password field empty" is no longer reported as not implemented. The step rightly does nothing; it is recognised by the generator's own comment together with a title that says the field is left empty. The count of passed tests is also corrected for a suite that runs in several browsers: a test that is taken out of the count is taken out once per browser (9 passes were shown as 8).
- 3208402: A run that only runs existing tests can repair a locator that matched several elements. Narrowing the locator (`.filter(…)`, `.first()`) while keeping the same check was refused as weakening the test; it is now accepted, and the refusal for an edit that changes the check as well says how to write the repair.
- 0ffe17b: A run no longer stays in locator-repair mode for a test the repair step can do nothing with. When a locator matched several elements, the repair step answered that the control might be missing and the run could not leave repair mode, where no bug can be proposed; a real defect found by another test of the same story then went unreported and the run ended blocked. The repair step now says such a test must name which element it means, and its "nothing to repair" answer releases the run to correct the test or propose the bug.
- 6fd2a71: A locator repair may no longer pick the element by the same text its check then reads. Such a repair made the check true on any page that shows the text, so a step meant to prove "the product page is open" also passed on the product list. The run is told to pick the element by where it is instead.
- 15c5d95: A responsive test that sets each width in turn from a list is no longer reported as setting none. A test written as `for (const width of [390, 768])` with `page.setViewportSize({ width, … })` passed in every browser and the run still ended blocked, saying the test "never sets a viewport 390, 768 wide", because the check looked only for the number written inside the call. The width now also counts when the call takes it from a name and the number stands in the test's code; a number that is only in a title, a message or a comment does not count, and a list that leaves out a width the design names is still reported.
- 6fd2a71: A run started on a bug that attestqa itself filed now stops at once and names the story the bug was filed for. Before, the bug was read as a story with no acceptance criteria and the run proposed test cases that expected the fault. The New run screen also says so when the item you look up is a bug.
- 3518953: A run started on the QA sub-task attestqa keeps under a Jira story now stops at once and names the story. Before, the sub-task was read as a story: the run designed a second set of tests from the parent story's text, and Jira then refused the bug and the record because nothing can be filed under a sub-task. The New run page says the same when you look such an item up.
- 446ed66: The run page waits for a run that has only just started. A run has its name a few seconds before it has written its first line; the page opened it in that gap and showed "no such run" and nothing else, although the run was going. While the run this page started is still starting, the page now says so and keeps looking.
- 056288d: The scenario written to the feature file is held to the one you approved. With test cases shown as Given / When / Then, a scenario that drops an approved part (Given, When or Then), drops a check, or changes a quoted value is refused before it is written, and the approved steps are quoted back. A step may still be reworded so that the generator understands it, and steps may be added. Before, nothing compared the two: a run wrote four scenarios without their approved "Given I am on the sign-in page", and every test failed for not opening the page.
- ba89af2: A run that stops before it starts (for example one started on a bug) no longer lists "Test design: started / done" and "Creating defects: none" among its stages. A finished run's closing summary no longer opens with the model's words to itself ("No further tool calls.", "Stopping here.").
- 026eb2a: A story with no epic above it now has a feature file of its own, named for the story (`features/story-<id>-<title>.feature`). The file was named for the epic only, so for such a story attestqa could not see the tests an earlier run had written and wrote them all again on every run. A second run now finds them and only runs them, as it does for a story under an epic.
- 2d024ee: Implementing a step the generator left unbound is no longer refused as "taking out" an approved value. The rule that keeps a test's approved expectation counted every mention of the value, including the `test.fixme` reason, the `[SKIPPED]` step title and the `// TODO` comment that go away when the step is implemented, so a correct edit was refused five times and the run stopped before any test ran. The value is now counted only where the test's code uses it; an edit that removes it from a check is refused as before.

## 3.0.0

### Major Changes

- 0afaaae: This release is numbered 3.0.0. It carries what the plan of 12 Nov 2026 had as 2.7.0 to 2.11.0 (memory across runs, the local web page, responsive and cross-browser tests, budget reservation, settings in the web page, the agent split, the visual check) in one release, by the maintainer's decision of 5 Dec 2026 (ADR-009). API testing and the stages after it move up one major each. Nothing is removed and every new setting is off by default: a project that sets none of them runs as it did on 2.6.0. One tool result changes shape, described with the cross-browser kind: `pw.run_tests` on a suite with several Playwright projects returns one row per test with its result per browser.

### Minor Changes

- 0afaaae: The agent split, off by default. With `agent.agents: split` the story skill's turns are divided among four agents beside the repair agent: `author` (until the design is approved), `implement` (until the suite has run in full, and while a design item has no test), `execute` (while a failing or unfinished test can be put right, and when the suite is green) and `defect` (when tests still fail and none can be put right). attestqa chooses the agent from the run's record on every turn; the model does not choose. Each agent is shown only its own tools and its own steps of the method, and the run's live lines, its `agent` events and the end of the run say which agent had each turn and what it used. Every rule, approval and refusal is unchanged, and the verifier's one retry is given every tool. Two optional settings come with it: `agent.models.<agent>` gives an agent its own model name, and `agent.budgets.stages.<agent>` limits what one agent may use (`heal` is accepted in both without the split). Replayed against 222 recorded runs, 161 of the 186 calls the split would not have offered were calls a rule refused at the time. Not yet run with a paid model: how a model does with the smaller briefs, and what a run then costs, is not measured. Without the key a run has one agent and the repair agent, with the same config hash, prompt and ledger as before.
- 0afaaae: Part of a run's budget can be kept for the repair stage. `agent.budgets.reserve.heal` takes `steps` and `tokens`; the stages other than repair may then use the budget less that between them, so a stage that gets stuck no longer leaves a broken locator without a turn. The repair stage can also use what the others leave. When nothing needs repairing the reserve is not spent and the run ends with it unused. The end of the run prints how the budget was split, and the ledger's `end` event carries the same figures. Without the setting, or with zeros, a run is budgeted exactly as before: the same config hash, the same checks, the same ledger.
- 0afaaae: A new kind of test, `cross-browser`, and results per browser. A cross-browser design item names at least two of chromium, firefox and webkit; a design naming a browser the project's `playwright.config.ts` has no project for is sent back before a reviewer sees it, saying which browsers the project runs. `pw.run_tests` now returns one row per test with its result in each Playwright project (`browsers`), a failure names the projects it failed in, and the summary lists the projects. Before this, a suite with several projects returned one unlabelled row per project for each test. A suite with one project returns what it returned before.
- 0afaaae: A new kind of test, `responsive`, for `agent.test_types`. A responsive design item names the viewports it is checked at as width x height and says what changes on the page there; the test sets each of those widths itself, and a test that does not is reported as not matching its design. Like accessibility, an item of this kind may cover the story as a whole and cite the config, and does not stand in for the test of a criterion. A project that does not list the kind runs exactly as before.
- 0afaaae: A new kind of test, `visual`: the page, or a region of it, compared with an approved image (`toHaveScreenshot`). A person approves the first image and any intended change. No run of the suite creates or changes an approved image any more: `pw.run_tests` takes out an image the run wrote, puts back one it changed, and returns the new picture as a candidate; the new tool `pw.approve_snapshots` puts the candidates to a person, naming each picture's file, and on approval makes that exact picture the approved image. The approval is asked whatever `policy.write_workspace` says, a denial is final for that image in the run, and the test then stays failing and is reported. A visual test may not set a tolerance its approved design item does not state. Projects that already keep Playwright screenshots keep them; what changes is that a run through attestqa no longer adds or updates one by itself.
- 93e2947: `aqa memory` rebuilds, from the run ledgers and nothing else, what earlier runs observed. `aqa memory rebuild` writes `<ledger>/memory/facts.jsonl` with four kinds of fact: a test whose result changed between two suite runs with nothing changed in between (`flaky-test`), the tests each story had when the suite was last green (`story-tests`), a locator repair to a candidate read from the page after which the test passed (`repair-worked`, marked when a person approved it), and a repair a person denied, with the reason (`repair-denied`). Every fact names the ledger events it was learned from; `aqa memory list` prints the facts and `aqa memory why <key>` prints one with what confirmed it. The same ledgers always give the same file. No model is called, and no run reads these facts yet: this is the first part of memory across runs.
- 632bd5f: A run now records the version of the project it started from, and `aqa memory` uses it to recognise a flaky test across runs. Before the first model turn `aqa run` reads git in the workspace and writes an optional `project` field into the ledger's `request` event: the commit, the workspace folder's own tree in that commit, whether files differ from it, and a hash of those files' paths and content. It prints `aqa: project at <commit>`. git is only read, no file content is recorded, and a workspace outside a git repository records nothing. `aqa memory rebuild` then calls a test flaky when its result differs between two runs that started from the same project version and configuration, using only results from before either run changed anything; `aqa memory why` says the fact was confirmed across runs, and that the application's own version is not known. Runs recorded before this version are not compared. No run reads the new field or the facts.
- a8f51ce: A run can ask what earlier runs observed. Add `memory` to `--servers` and the agent gets one read-only tool, `memory.recall`: when a test fails it looks up that test and the locator that failed, and gets back the facts the earlier ledgers support (the test is known to be unstable, a repair of this locator was denied by a person and why, a repair that worked before), each with what confirmed it, the date it was last seen and the ledger events behind it. It is off unless named, it answers from the ledgers themselves and not from a file, there is no tool that writes a fact, and the call with its whole result is in the run's ledger. A fact decides nothing: triage, the bug rules and the final check judge the run's own results as before. A run without the tool has the same instructions and the same ledger as before.
- 0afaaae: `aqa run` takes two new flags. `--kinds functional,accessibility` names the kinds of test for that one run in place of `agent.test_types`; a different set is a different design, so the story is designed and approved again. `--add-servers docs,memory` adds tool servers to the default set without repeating it.
- 0afaaae: `aqa serve` opens the project in a web page on this machine. From it a person starts a run for a story with the kinds of test ticked, answers the run's approvals (the request is shown with the runtime's note and each call's arguments; a denial can carry a reason), and reads the runs, one run down to a single ledger event, coverage, the evaluation and memory. A count at the top says how many approvals are waiting. The page holds nothing of its own: it reads the run ledgers, answers an approval by writing the same file `--approval file` waits on, and starts a run as an ordinary `aqa run` process. It listens on 127.0.0.1 only, answers only the page it served, and loads nothing from anywhere.
- 0afaaae: Settings can be changed from the `aqa serve` page: the kinds of test a design must cover, the budget and what is kept of it for repairs, and what a person approves. A change is shown first as the lines that would change in the config file and is written only when saved; comments and every other line stay as they are. A value the config loader would refuse is refused with its message, and a file edited since the page read it is not overwritten. Keys and passwords are not shown and are never read: they stay in `.env`.

### Patch Changes

- 9e25698: Record that 2.6.0 shipped. `VERSIONS.md` now shows 2.6.0 as current (npm and the Marketplace, 3 Dec 2026), records its Zenodo DOI (10.5281/zenodo.24776784) and names `release/2.7.0` as the branch the next version is built on; the citation file carries the same DOI; `ROADMAP.md` moves 2.6.0 from planned to shipped; the release-plan appendix of ADR-008 records what shipped and how it was verified. Docs only.
- 593705f: A new package in the repository, `@attestqa/embedder-bedrock`: an embedder plug-in that turns text into vectors with Amazon Titan Text Embeddings v2 on Bedrock, signed in through the AWS credential chain. It is built ahead of the engine change that loads it and is not on npm yet. Nothing in `attestqa` uses it in this change; `VERSIONS.md` and `RELEASING.md` record its state.
- a8f51ce: The agent's file tool no longer writes inside the ledger folder. A ledger kept in the workspace (the default, `.aqa`) was writable like any other folder there. `fs.write_file` and `fs.replace_in_file` now refuse a path inside the `--ledger` folder and say why; reading is unchanged. None of the 941 file writes in the recorded runs was inside a ledger folder.

## 2.6.0

### Minor Changes

- bb0d7f2: A locator repair can wait for a person. A new optional setting, `agent.approve_repairs`, takes `off` (the default: repairs are applied without asking, as before), `on-disagreement` or `always`. With `on-disagreement` the run asks only when the evidence behind a repair is in doubt: the two rankers put different candidates first, nothing on the page matched the locator that failed, the new locator is not one of the candidates read from the page, or the edit is not about a locator the run read the page for. The approval shows the test, the failed locator, each ranker's pick and score, whether they agree, the other tests failing on the same locator, and the old and new text. A denial writes nothing, leaves the test failing and reported, and the run does not change that locator again. How repairs are found and ranked is unchanged, and so are the ledger events and the approval file format.

### Patch Changes

- 32107fa: The citation file and `VERSIONS.md` carry the Zenodo DOI of version 2.5.0 (10.5281/zenodo.24727815). Docs only.
- 5b610f8: Record that 2.5.0 shipped. `VERSIONS.md` now shows 2.5.0 as current (npm and the Marketplace, 1 Dec 2026) and names `release/2.6.0` as the branch the next version is built on; `ROADMAP.md` moves 2.5.0 from planned to shipped; the release-plan appendix of ADR-008 records what shipped and how it was verified. Docs only.
- c38f902: A locator that sits inside an `expect(...)` line can be repaired while a run is also completing or changing design items. The rule that keeps existing tests as they are compared assertion lines as text, so the repaired line read as a lost assertion and the edit was refused until the run ended blocked. The change is now accepted when the line keeps the same matcher and expected value and the new locator is one of the candidates read from the page for the old one. A changed assertion with no such reading behind it is still refused.
- 7f279c4: The locator healer now sees the controls of the whole page. The page snapshot kept with a failing test is its first 4,000 characters, and that was all `aqa.heal_locator` ranked, so on a long page a control lower down was reported as not on the page (a contact form at the foot of a home page, for example) and the repair was never proposed. When the snapshot is cut, the failure now also carries one line for each clickable or typeable control of the whole page, and the healer ranks those too. Nothing changes for a page that fits.

## 2.5.0

### Minor Changes

- 9fe33a9: The defect profile can be built from Jira. `aqa run "build the defect profile" --skill defect-profile --tracker jira --project SHOP` searches the project for bugs that are done, reads each one once, classifies it in the same vocabulary, and writes the same `.aqa-profile/defects.json` that story runs read, with the Jira key as each bug's id. `--project` can be left out when `agent.scope.work_items` allows exactly one Jira project. Every bug read is checked against the scope, as it is for Azure DevOps. A Jira profile covers at most 100 bugs and carries no closed date. Before this the command was refused for Jira. Nothing changes for Azure DevOps: its instructions are character for character what they were.

### Patch Changes

- beb419c: The citation file and `VERSIONS.md` carry the Zenodo DOI of version 2.4.0 (10.5281/zenodo.24406328). Docs only.
- f6b3469: Record that 2.4.0 shipped. `VERSIONS.md` now shows 2.4.0 as current (npm and the Marketplace, 20 Nov 2026) and names `release/2.5.0` as the branch the next version is built on; `ROADMAP.md` moves 2.4.0 from planned to shipped. Docs only; no change to the package's behaviour.
- a5e7180: The rules that judge a proposed bug no longer name Azure DevOps. Each of the six reads one tracker-neutral description of the bug (its title, its steps, its story link and its tags) instead of an Azure DevOps call that a Jira bug was first dressed up as. Nothing a run is told changes: all 626 recorded runs were replayed through the rules before and after (913 tracker calls and proposals, 129 refusals) and every answer is word for word the same. The end-of-run bug settlement and the approval prompt still use the older view and move in their own change.
- 427ea22: The end-of-run bug settlement and the approval prompt now read a proposed bug through the same tracker-neutral description the refusal rules use, so the three judge and show one bug. Before, each took the title, the story link, the tags and the steps out of the call its own way, after a Jira bug had been dressed up as an Azure DevOps one; that conversion is removed. Nothing a run or a reviewer sees changes: the 86 bugs proposed across the recorded runs were settled and rendered before and after, and the output is the same character for character. One edge is deliberately different: a bug proposed with an empty title is shown as "(untitled)" where it used to be shown as nothing.
- 9dd41b4: An audit of the tracker rules, as a test. Every rule that judges a bug is given the same situation as an Azure DevOps call and as a Jira call, and the test records what each run is told. It shows that the six bug rules already refuse a Jira bug where they refuse an Azure DevOps one, and names three gaps for the next changes: one refusal tells a Jira run to pass `parentId` (the Jira argument is `storyKey`), one writes a Jira key as "#TOOL-83", and the defect-profile skill reads Azure DevOps only. `ENGINE_MAP.md` records this. No change to the package's behaviour.
- d598e89: Two refusals now speak to a Jira run in Jira's words. A bug proposed without its story link was told to add `parentId`, an argument `jira.create_bug` does not have; it is now told to add `storyKey: "TOOL-6"`. A bug refused as a duplicate named the existing one as "#TOOL-83"; it is now "TOOL-83", in the refusal and in the run report (which still reads the older form from earlier run records). Nothing changes for Azure DevOps, and no bug is refused or allowed that was not before. The roadmap and the release plan are corrected to say what the tracker audit found: Jira bugs were already held to the same rules.

## 2.4.0

### Minor Changes

- 56d027f: `aqa eval` scores the document search, and recorded runs, against a gold file you write. Offline: it reads ledgers, the document index and the gold file, and calls no model. For the search it reports how often the passage that answers a question is among the first five, the mean reciprocal rank, and what comes back for questions no document answers. For runs it reports completion, whether the values in the approved design are the right ones, values that are in nothing the run was given, whether cited passages were really returned, tokens, cost and time; runs are averaged per story and stories are compared with the search off against on. It writes `eval.json` and prints a summary ending in the bars agreed before the first run, each marked met, missed or not measured; the exit code is 3 when a measured bar is missed. Cost uses a dated price table: a model the table does not have gets no cost until you give its price with `--prices`. A worked gold file is in `examples/eval/booker.gold.json`.
- 2f3184e: `aqa index` builds a search index of the project's own documents. Name the folders or files in a new optional setting, `agent.knowledge.paths`, and the command cuts their Markdown and plain-text files into passages at the headings and writes the index to `<ledger>/knowledge/`, with a manifest of what it read. Ranking is by keyword (BM25), in the package itself: no model, no key, and nothing leaves the machine. Run reports, failure snapshots, credential files and `node_modules` are never indexed, and the index is never rebuilt by itself. This is the first part of document search (ADR-008): in this change the index is only built, and a run is the same with or without the setting. A config that does not use the setting keeps its config hash.
- 70eb58f: A design item that takes a value from a project document is now checked against that document. The item cites the passage in its source (`doc:<passage id>`) and copies the words that state the value into a new optional field, `quote`. Before a person sees the design, the runtime checks that the passage was returned by a search in this run and that the quoted words are in it; a design that fails either is sent back to the agent with the reason. The approval shows the file, the heading and the quote under what the item expects. When a later run would reuse an approved design that cites a passage, and that passage is no longer in the index (the document changed or was removed) or there is no index, the story is designed again. Designs that cite no document are checked and reused exactly as before.
- 68bb33c: The agent can search the project's own documents during test design. With `agent.knowledge.paths` set and `docs` added to `--servers`, a new read-only tool, `docs.search`, returns up to five passages from the index `aqa index` built, each with its file, heading, line range, the date the file was last changed and an id. The agent is told to search when a criterion names a rule without its value, to use the story's value when the story states one, to name the passage in the item's source (`doc:<passage id>`), and to say "not found in the project documents" when no document has it. Every search and its result are recorded in the ledger like any other call. The index is never rebuilt by a run: when the documents have changed since it was built, the result says so. Without `docs` in `--servers`, a run and its prompt are unchanged. The check that a cited passage holds the quoted value follows in the next change.
- 196ac68: `aqa eval --html <file>` writes the evaluation as one page: the agreed bars, each story with the search off and on, the search's own results by kind of question, a table of every run, and under each run its design items with the passage each cites and the quoted words marked. It is a single self-contained file that fetches nothing, so it opens from disk and nothing about the project leaves the machine. `eval.json` now also holds, per run, the design items and the passages they cite.

### Patch Changes

- 40772e5: A proposed bug that says another case passed ("the accepted case for age 18 passed") is dropped when that case failed in the final run, with the sentence and the failing test named. Before, only what a bug said about its own test was checked.
- 40772e5: When a design is approved again in the same run and puts an item back to what its test was written for, that item is no longer listed for review as changed. An item that is still changed is reported with the wording of the design in force.
- e6bba88: Record that 2.3.0 shipped. `VERSIONS.md` now shows 2.3.0 as current (npm and the Marketplace, 15 Nov 2026), records its Zenodo DOI (10.5281/zenodo.24249907) and names `release/2.4.0` as the branch the next version is built on; `ROADMAP.md` moves 2.3.0 from planned to shipped. The `CITATION.cff` inside the npm package had not been updated since 2.0.3: it now matches the repository's, and the release script keeps both in step. Docs and release tooling only; no change to the package's behaviour.
- f29dba7: The worked gold file `examples/eval/booker.gold.json` now covers the whole Booker evaluation: 32 search questions of every kind (one passage, several, a similar passage with another value, an old version beside the current one, and questions no document answers) and six stories, with the passages of the old version and a planted instruction named. The repository also holds gold files and documents for the other two evaluation applications, and their search questions run with the tests.
- 2c89e5f: `aqa eval` scores the values in a design more truly. A value the design item quotes from a project document now counts as held. The names, email addresses and sample values a test types in are no longer counted as wrong or invented values: only what the design asserts about the application is. A design that holds none of the expected values scores 0 instead of having no score, so its story stays in the comparison of search off against on.
- 40772e5: A test that fails for the first time in the automatic re-run gets one more unchanged run before it is judged. Before, the single re-run was spent on the first failure, a further full run was refused as unchanged, and a suite that failed a different test on a cold start could end the run blocked.
- 40772e5: A design item is no longer recorded as "not written yet" when another story in the same feature file has a scenario with the same title. The QA record and `aqa coverage` now read each scenario and each test with the tags written above it, instead of looking the tags up by title.
- a8bb533: The runtime no longer runs the suite before a story has any test of its own. When a new story is added to an epic file that other stories already have tests in, the suite used to run the moment the design was approved: a run of the other stories' tests, repeated when one of them failed, before anything was written for this story. The agent could then take a neighbour's tests for its own and report the story done. The first run now waits until the approved design items have tests, or until the agent says it has finished.

## 2.3.0

### Minor Changes

- 695a032: Seed data for the application. A new command, `aqa seed --schema <schema.sql>`, turns the project's `CREATE TABLE` statements into rows for every table and writes them into a folder in the workspace: one CSV per table, and on request an INSERT script, a Postgres or MySQL script, or a SQLite file, with a `seed.json` recording what was made. It runs the synthdata CLI set as `SYNTHDATA_CLI` in its `auto` mode, so no model is called and the same seed gives the same rows. The command only writes files: loading them into an application or a database stays a step of the project. It is separate from `aqa run` and does nothing unless `SYNTHDATA_CLI` is set.
- 8d9faa2: Generated values for form fields. A new opt-in tool, `synthdata.examples`, runs the synthdata CLI (`@vijaypjavvadi/synthdata`, set as `SYNTHDATA_CLI`, for example `npx synthdata`) in its `auto` mode to produce the boundary values (`edge`) and the invalid rows (`negative`, one broken rule each) for a field whose rules the agent states as a small `CREATE TABLE`. The agent calls it before submitting the design for a boundary-value or equivalence-partitioning item, so the approver sees the exact values that will run, and then writes them as one Scenario Outline with an inline Examples table. No model is called, the same seed gives the same rows, and the schema and CSV are written inside the workspace. A range written as two comparisons joined by `AND` is refused with the instruction to use `BETWEEN`, because synthdata 1.4.0 half-reads that form and returns values that are not boundaries. Nothing existing changes: `synthdata.generate` and `SYNTHDATA_CMD` (a project's own generator) work as before, each tool is offered only when its own setting is present, and with neither set a run is unchanged. New environment variable: `SYNTHDATA_CLI`.

### Patch Changes

- 139cb96: When a story changes and the newly approved design gives an existing test a different expected result, the run now updates that test instead of running it unchanged. Before, such an item was reported as "already tested", the old test failed on the earlier expectation, the failure was treated as a moved locator, and nothing was corrected. Now the design tool's result and the approval note name the changed items with what they expected before and expect now; the run may rewrite the scenarios and tests of those items and no others; the suite's first automatic run waits a few turns for those edits; their failures are no longer sent to the locator healer; a rewritten scenario must have a test of its name; and a changed item whose scenario and test were both left untouched is pointed out to the agent once and then to the reviewer. This applies only when the story is known to have changed: a story last run before this release is designed once more and its tests are run as they are. Tests of unchanged items stay protected as before.

  Also: with `--approval file`, the approval request file now carries `note`, the text the terminal prompt shows the reviewer (the cases and their state, what is already tested, what changed). And the rule that protects a passing test no longer mistakes the tag comments above the following test for a change to it, which had refused marking a failing test as a known bug.

- e49afcc: Record that 2.2.0 shipped. `VERSIONS.md` showed 2.1.0 as current; the version-of-record table now says 2.2.0 (npm and the Marketplace, 10 Nov 2026), lists the three `@attestqa/*` plug-ins at 0.1.0 as independently versioned, records the 2.2.0 Zenodo DOI (10.5281/zenodo.24116301), and names `release/2.3.0` as the branch the next version is built on. `ROADMAP.md` moves 2.2.0 from planned to shipped, and the repository `README.md` status line and folder table are brought up to date. Docs only; no change to the published package's behaviour.
- cf55bbb: A failure that already has an open bug is no longer proposed as a new bug under a different title. The duplicate check compared bug titles only, and each run words the same failure differently, so a bug filed by one run was proposed again by the next; when the reviewer answered "duplicate", the run ended blocked. On Azure DevOps the check now also recognises an open bug by the failing test it names in its description: the proposal is refused with the existing bug's number, the run finishes with that bug cited in its report, and the terminal summary shows it on an "Already filed" line. A bug a person has confirmed is handled as before, through the story context. Jira is unchanged.
- 84c67b5: Fixes from the first end-to-end runs of 2.3.0. (1) A write to an epic's shared feature file can no longer remove another story's scenarios when the run has not read the file: the rule compared the write with what the run had seen, and a run that wrote without reading overwrote four scenarios of another story; it now reads the file in the workspace. With no workspace, as when a ledger is replayed alone, nothing changes. (2) `synthdata.examples` refuses a rule on the length of a text column, because synthdata 1.4.0 ignores it and returned a one-character value as valid for a field of 11 to 21 characters; the agent is told to work those boundaries out itself, and number ranges, allowed sets and required fields are unaffected. (3) The run report no longer says "Suite: green" for a story none of whose design items has a test; it says no test of that story ran and that the tests which did run belong to other stories. (4) A URL refused for being out of scope now names the allowed URLs and says that another host name or port is refused the same way; told only "not allowed", an agent that had picked up a stale port tried three other host names before stopping. (5) The skill now says a message's exact wording is asserted only when the story or a named source quotes it; otherwise the test asserts only what the story says the message tells the user. A run had invented a message's wording and failed five tests on it. Also: two stories that state their limits were added to the Booker and Toolshop evaluation backlogs, for testing generated values end to end.
- 84c67b5: A denial written to an approval file can say why. With `--approval file`, the decision file may now carry an optional `reason` beside `decision: "denied"`, and the agent is told it, exactly as it is told a reason typed at the terminal. Until now the file's reason was dropped: in an end-to-end run a test design was denied three times, each time with a reason written in the file, and the agent was told only "denied" and submitted the same design again until the run stopped. Additive: a file without `reason` behaves as before, a `reason` on an approval is ignored, and nothing else in the approval file changes.
- 6d0d268: A story whose acceptance criteria are reworded is now designed again. The story fingerprint, which decides whether an approved design can be reused, read only the criteria's labels (AC-1, AC-2), so editing what a criterion says left the story "unchanged": the earlier design was reused and the run only executed the existing tests. The fingerprint now includes the full wording of the acceptance criteria and the description, for Azure DevOps and Jira. Runs recorded before this release did not keep the wording, so the first run of each story after upgrading asks for its design once more, and the route line says that is the reason.
- 5ae2b08: The first failure of a suite is now run again unchanged by the runtime itself, before the agent is asked anything. The engine already told the agent to do this ("run it again unchanged") and then refused the run as a repeat of unchanged files, so the advice could never be followed. The second run costs no model turn, happens once per run, and the agent's first view of a failure is of one that came back. A test that fails the first run and passes the unchanged second run is reported to the reviewer as unstable; it no longer blocks the run as a modified test.
- a93973e: A repair can no longer point an assertion at a different element to make a test pass. On a run that only executes existing tests, a failing check that a product name is displayed was changed into a check that an unrelated, always-present checkbox is visible, and the suite was reported green. Moving an assertion to another locator is now allowed only when the new locator still names the same text, label or accessible name. Two causes behind it are also fixed: on files with Windows (CRLF) line endings a multi-line edit was not checked by the write rules at all, and a run that reused its design without reading any file could not tell its own tests from another story's, so it tried to repair tests that were not its own.
- 5ae2b08: A run no longer changes another story's failing test. In a shared epic spec, a run for one story narrowed the accessibility scan of another story's failing test until it passed, hiding the violation the scan had reported. A run was already kept off other stories' passing tests; it is now kept off their failing tests too, and such a failure stays in the report as that story's.
- 637278d: The tests of a Scenario Outline are recognised as their story's own. Such tests are written once with the row's value in the title (`age ${example.age}`) and reported as "age 75"; a failing one was reported as belonging to another story and was neither repaired nor filed. An in-place edit of a file with Windows line endings no longer makes the run lose its view of that file. A test that fails once and passes when the suite is run again unchanged is reported as unstable even when another test is edited later in the run; before, the run ended blocked for modifying it. A run can no longer write the steps of another story's unfinished (skipped) test, and an in-place edit whose text contains a masked value such as `[IP]` is now checked by the same write rules as any other edit; before, such an edit bypassed them.
- 5ae2b08: A run is no longer blocked because page objects of other epics navigate to an absolute address. The check now covers the specs the run touched, the page objects those specs import, and the page objects the run wrote. Other page objects with an absolute address are named in the run's limitations for the reviewer, and are checked in the run of the story whose tests use them.
- cea7052: When `synthdata.examples` is available and an acceptance criterion states a number range ("aged 18 to 74"), a test design with a boundary-value or equivalence-partitioning item on that criterion is sent back until the tool has been called for that range with the `edge` and `negative` profiles. Before, the skill only asked for the call and the model could skip it. Ranges of text length are not affected, and nothing changes for a project that has not set `SYNTHDATA_CLI`.
- 5d476c5: Roadmap rescope and the design for 2.4.0. `research/decisions/ADR-008-project-document-retrieval.md` records the decision that 2.4.0 is search over a project's own documents (a read-only `docs.search` tool, a citation check on design sources, an `aqa eval` command with gold sets, and a local dashboard page), why it uses keyword search with no vector database, how it is evaluated, and the order of every release after it; `ADR-008-appendix-release-plan.md` gives the fuller account of each release as agreed. `ROADMAP.md` now shows that order: 2.5.0 tracker seam, 2.6.0 approved locator repairs, 2.7.0 memory across runs, 2.8.0 local web UI with responsive-layout and cross-browser kinds of test, 2.9.0 budget reservation, 2.10.0 the agent split, 2.11.0 visual check, 2.12.0 performance smoke, 2.13.0 guided exploration and requirements review; API testing (3.0.0) moves to 15 Dec 2027 and the later stages follow. Docs only; nothing is built and the published package's behaviour is unchanged.
- e80241b: In a spec that several stories share, a run now attributes scenarios, tests and bugs to the right story. Two stories may have scenarios with the same title without one being read with the other's tags. Two bugs under the same acceptance criterion that are about different failing tests are both put to the reviewer; before, the second was dropped as a duplicate, which lost a real defect. A file read by line range that covers the whole file counts as a full view, so the run knows which tests are its own, and a red suite no longer asks the run to finish another story's unimplemented tests. On Jira, a failing test whose bug an earlier run filed, still open and linked to the story, is counted as reported instead of blocking the next run.
- 8eaebc7: `synthdata.examples` now says when the invalid value below a range's minimum is missing from its rows. synthdata 1.4.0 returns only the value above the maximum (75 for "18 to 74", never 17), and the tool's description had promised both. The answer names the column and, for whole numbers, the missing value, so the agent adds it to the design and the Examples table.
- 4d7c6e8: A failing test that cannot be repaired no longer keeps the run in the repair step. When the repair tool finds that the element a test waits for is not on the page, the run returns to its normal role, where it can correct the test or propose a bug. Before, a run that only executes existing tests stayed in the repair step, which cannot propose bugs, and ended blocked with a real defect unreported. The "suite not green" message now names the failing tests that have no bug and says what can be done about each. On Jira, a bug that an open bug linked to the story already records is refused as a duplicate also when its title is worded differently.

## 2.2.0

### Minor Changes

- 6aa4c0e: Load the model provider and company sign-in plug-ins the config names. The provider seam (a plug-in registry, a `TokenSource` for short-lived credentials, and `buildModel` routing for `auth: entra | aws-sso`) already existed, but nothing loaded the packages that fill it. A run now, before it validates the config, auto-imports the package a non-built-in provider or a sign-in mode names — `provider: bedrock` → `@attestqa/provider-bedrock`, `auth: entra` → `@attestqa/auth-azure`, `auth: aws-sso` → `@attestqa/auth-aws` — registers the provider so the config validator accepts it, and (on a real run, not a dry run or `check-rules`) signs in and builds a `TokenSource` that `buildModel` uses instead of a stored key. A missing package is reported with the exact `npm i` to run, and the run banner says which sign-in supplied the credential. The default (`provider: anthropic`, `auth: key`) is unchanged and loads nothing. Additive: new behaviour behind config a project opts into, and new exports (`resolveModelPlugins`, `ensureProvider`, `loadTokenSource`) for the VS Code extension and web UI to reuse.

### Patch Changes

- 0dd8f0a: `AnthropicModel` no longer requires an API key or gateway auth token when a custom `factory` is supplied. A custom messages factory owns how it reaches the API, including authentication — the AWS Bedrock provider (`@attestqa/provider-bedrock`) signs requests with AWS credentials and has no API key. The key is still required for the default SDK factory that talks to the Anthropic API, so the normal path is unchanged.
- a3e7e1a: Documentation reorganised into three tiers — living, frozen baseline, history (ADR-007). The current docs stay in place; superseded engine docs (`HOW-A-RUN-WORKS`, `FUNCTIONAL`, `PRODUCT_attestqa`, the old `DESIGN_*` memos) and the September handoffs move to `packages/core/docs/history/`, and the signed pre-development design set moves to `Docs/baseline/` byte-identical and no longer maintained. `VERSIONS.md` becomes the single version-of-record, and `RELEASING.md` links to it. No change to the published package's behaviour.
- 181b113: Release process: build each version on a `release/X.Y.Z` branch, with feature and fix branches cut from it and merged back by PR, and merge to `main` only after the version publishes (ADR-006). The version bump is now one command, `npm run version-packages`: the engine and the extension are `fixed` in the changeset config, so both bump together from the changesets (the extension is no longer ignored and left behind), and a sync script stamps `CITATION.cff` with the new version and date. The GitHub release body comes from the version's own CHANGELOG section, so the hand-maintained `RELEASE_NOTES.md` is gone. No change to the published package's behaviour; this is release tooling and documentation.
- c2224ad: Reconcile `ROADMAP.md` and `VERSIONS.md` with reality. `VERSIONS.md` showed the current version as 2.0.3, but 2.1.0 shipped on 5 Nov 2026 (npm, Marketplace and Zenodo DOI 10.5281/zenodo.23979481); the version-of-record table now says 2.1.0 and records that the next version is built on `release/2.2.0` (ADR-006). `ROADMAP.md` listed 2.1.0 as still planned for December and 2.2.0 as a Windows app; it now records the 2.x shipped line (2.0.0–2.1.0) and the committed forward sequence — 2.2.0 company sign-in + Bedrock, 2.3.0 generated test data (synthdata), 2.4.0 tracker seam, 2.5.0 approved locator repairs, 2.6.0 local web UI, 2.7.0 budget reservation, 2.8.0 the agent split — with the later major stages (3.x API, 4.x web version, 5.x security, 6.x ETL) redated to follow. Selenium import is recorded as the standalone sel2pw tool rather than an attestqa subcommand. Docs only; no change to the published package's behaviour.

## 2.1.0

### Minor Changes

- eb324a3: Support an organization-scoped Anthropic API key. Such a key is rejected by the API ("this request must include the anthropic-workspace-id header") unless the request names a workspace, and attestqa's Anthropic client did not send one — so a run with an org-scoped key failed at the first model call. Set `ANTHROPIC_WORKSPACE_ID` in the environment (the id from the Anthropic Console → your workspace → settings) and the client now sends it as the `anthropic-workspace-id` header. A workspace-scoped key sets nothing and the header is omitted, so nothing changes for keys that already worked.

### Patch Changes

- b4a80dc: The accessibility scope rule no longer scopes the story's own control out of the scan when that control lives in the header. SCRUM-18's search box is in the top toolbar; the scan was scoped to `<main>`, which excludes the toolbar, so a real "label" violation on the search box passed and the run reported nothing. The scope guidance now tells the agent to scope to the story's control wherever it lives — a search box or menu in the header is part of the story — rather than narrowing to `<main>`, which would scope the story's own control out. And the verifier adds a review-only check: an accessibility scan scoped to a generic page region alone (main or body) when the story is about a control that usually lives in the header or toolbar (a search box, menu or cart) may have hidden a defect in the story's own control, and that goes to the reviewer (F-0093).
- 6afd9fc: Pin `@vijaypjavvadi/bdd2pw` to `^4.6.7`, which fixes the navigate-drops-path bug (W13, F-0095). bdd2pw's rule-26 used to bind `Given I navigate to "<path>"` to the page object's no-argument `goto()`, which opened the base URL and discarded the captured path — so a search test ran on the home page and the bug it filed named the wrong page. 4.6.7 emits `page.goto("<captured path>")` instead; verified with `bdd2pw analyze`, where the navigate step now produces `await analyzedPage.page.goto("/#/search?q=Juice")`. Raising attestqa's floor to 4.6.7 guarantees the fix is present.
- c84124f: The report no longer calls a test "not implemented" over a leftover marker. A test is counted unimplemented when one of its steps was never written — but the check keyed on a `// TODO` comment or a `[SKIPPED]` step title, which the agent can leave behind after writing a working step. So the strongest AC-1 of a story — it searched through the box and asserted every card contains the term — was reported "not implemented" and dropped from the pass count over a stray generator comment (SCRUM-32 run 3). The check now reads the step bodies: a step is unimplemented only when its body does no work (only comments and whitespace), whatever the title or the comments say. A genuinely empty step is still caught, so a suite that only passes because steps are empty is still not green (F-0096).
- 1d043a5: Wire the synthetic-data generator into the per-test isolation story (W15). The `synthdata.generate` adapter already existed but was never offered to the story-to-tests agent, so the agent could not use it even where a project had one configured. It is now a stage-2 tool in the skill — listed always, but served to the model only when `SYNTHDATA_CMD` is set, so it is a no-op on a project that has not configured one — and the isolation checks (`statesIsolation` for the design, `isolatesTestData` for the spec) now recognise it: a stateful story that generates a unique datum per test with synthdata (a unique room number, a unique guest) satisfies the data-isolation rule. The skill guidance points the agent at it for the unique-datum strategy. The generator itself remains the project's own command behind `SYNTHDATA_CMD`.
- 97ab076: Make per-test data isolation required and visible for stateful stories. SCRUM-19's basket tests shared one account and ran one after another, so the product one test added was still in the basket when the next added it — the application answered HTTP 500 and a badge that expected "1" read "2" — and the agent spent nine runs of nine repairing locators instead of isolating the data (W15/W18/W21, F-0097/F-0100/F-0104). `validateDesign` now requires a story that changes shared server-side state (a basket, booking or order) to say, once, how each test gets its own data: a fresh account per test, the state cleared before each test, or a unique datum per test. A review-only verifier check reports a test that mutates shared state when nothing — its own body or a shared `beforeEach` — isolates it. And the skill now tells the agent that a 500 or a wrong count on a stateful setup is a data problem, not a locator problem (isolate it, do not wrap it in try/catch), and that a missing confirmation message is read from the page snapshot, not guessed at with a widened regex. This makes the right behaviour required and visible; whether the agent then isolates well enough to finish a stateful story within budget is a model question, measured in a run. synthdata-backed account generation is a deferred follow-up.
- ec54f7c: A spec that does not compile is now reported as its own state, not as "no test is failing". When the last edit broke the spec, Playwright found no tests and reported a top-level compile error, but the runtime counted zero passes and zero failures and read that as nothing wrong — so the agent kept going, under budget pressure, as if the suite were fine, and ran out of budget (SCRUM-19 run 2). The run summary now captures Playwright's run-level errors, and `pw.run_tests` reports that the spec does not compile — no test ran, so nothing was measured, this is not a green suite and not "no failing test" — and names the compile error to fix. A normal run is unaffected (F-0099).
- 2cb34c6: The test design is now justified against the story, for the approver to judge. On stories that already have tests, the design tended to adopt the existing test's scope and labels — an accessibility item that scanned the login page on a sign-out story, a security item that cited AC-1 while testing AC-3's case — and the rules passed them, because they check that a source is named, not that it supports the item; the approver passed them too. Whether a source supports an item, or a page fits the story, is a judgement no string match can make. So each design item now carries an optional one-line `rationale` justifying its page and source against the story's own text; it is shown to the approver (and the design says "not justified against the story" for an item that gives none); the design skill asks for it and warns against adopting an existing test's scope; and the design approval now carries a short reviewer checklist — does the source support the item, is the page one the story mentions, is the expected taken from the story. It is a review aid, not a gate (F-0087, F-0088).
- 5b9492d: An accessibility violation a never-passed test found is no longer dropped (W21, F-0104). The bug gate withholds a defect from a test that never passed, because a never-passing functional test may itself be wrong — but an axe scan reports facts about the DOM, so a rule it flags ("button-name" on an icon-only button with no accessible name) is real whether or not the test passed. SCRUM-21's button-name violation recurred across runs and was never surfaced. The verifier's green-suite check now reads each failing test's message through `axeRuleIds`: a scan that found concrete rule ids (not one that threw or ran empty, which triage handles) is put to the reviewer and counted toward "all remaining failures are defects", so the run ends with the violation in the report rather than only "suite not green". It is surfaced for review, not auto-filed, because a scan can be mis-scoped. Verified by replaying the SCRUM-21 ledger: the button-name violation surfaces and another story's color-contrast does not.
- c9c681e: The "completed" line now says how much was left open. A run can pass every test and still be weaker than its design — an unscoped accessibility scan, a transition asserted less specifically than the design — which the runtime sends to review rather than blocking. The headline still read plainly "completed", so a reader skimming it could not see that the run checked less than it was asked to (AB#109 run 2). The completion line now qualifies "completed" with the count of items needing review (and any needing a decision), e.g. "completed — 1 for your review". A clean run is unqualified (F-0106).
- ced5492: When the agent re-reads the same file instead of acting, the no-progress guard now gives it a read-specific nudge. In six runs the model, stuck on a failing test, proposed the same file read three cycles running until the guard stopped it — the guard works, but its generic "you have already made this exact call" message did not break the loop. A repeated `*.read_file` call now gets a message that names what it already has and what to do next: the file's content is already in context, so the next call must change something — edit the file, run the suite, propose a bug, file the cases — or end the run and say what is blocking it. This is a cheap experiment aimed at one observed behaviour; whether it changes outcomes is a model question measured separately (F-0109, F-0111, F-0124).
- 6bc2e94: The design coverage rule no longer forces a functional test for a criterion whose natural type is accessibility or security. "Every criterion has a functional test" refused AB#110's AC-3 — "the sign-in page passes an automated WCAG 2.1 A/AA scan" — for having no functional item, so the agent added a functional item and implemented it as a second copy of the axe scan: the rule meant to guarantee coverage produced padding. A criterion is now satisfied by a functional, accessibility or security item covering it. The design records only the acceptance-criterion labels, not their text, so the criterion's natural type is read from the item the agent wrote for it, and the reviewer approving the design is the check that the type fits the criterion (F-0112).
- 4629e02: Repair now works on the run's own story, not another story's leftovers in a shared epic file. Stories in one epic share a feature file, so a story whose run blocked before scaffold leaves scenarios behind; the next story's scaffold turns them into tests, they fail, and the heal agent was handed one of them first — the next story's budget went on the previous story's leftovers (SCRUM-25 run 1 healed SCRUM-24's "Create Address" scan). The heal role now skips a failing test that belongs to another story (matched by the `@story` tag on its scenario in the feature file, or the `@story` comment in the spec); such a test goes in the report, not the repair queue. An untagged test is nobody's and stays in scope, and a run with no shared leftovers is unchanged. This closes W19 (heal spends the budget on the run's own tests first) as well as W28's repair-queue half (F-0126).
- 897f131: The per-call model output cap is now configurable (W29 part 2). A whole-file write larger than the cap arrives truncated — part 1 made the error honest and points the agent at `replace_in_file` — but a project that legitimately writes large files had no way to raise the limit, because the 8192 default was hard-coded in both model clients and never wired from config. `agent.budgets.max_output_tokens` now sets it, threaded through `buildModel` to the Anthropic and OpenAI-compatible clients. Unset keeps the model's 8192 default, so nothing changes unless a project opts in. Config, not contract — it affects cost, not the ledger shape.
- 5d5e890: A whole-file write that was cut off at the model's output limit now gets an error that says so. A `write_file` whose content is larger than the inference's output cap (about 8192 tokens) arrives with the content missing, and the tool answered "content must be a string" — which did not explain why, so the agent wrote the same large file again and again, paying the full cap each time, until the no-progress guard stopped the run. A write with no content now reports that the call was cut off at the output limit and that repeating it will not help, and points to `fs.replace_in_file` to change only the part that differs — which is smaller than the whole file and does not hit the limit. A content value that is present but not a string is still a plain type error (W29).
- 2e1b422: A design item may cite an issue key as its source — on its own, or with a type word before or after it. The source check accepted "task SCRUM-9" but refused "SCRUM-9" and "SCRUM-9 sub-task", so the agent dropped the true source (a sub-task, where the implementation facts live) to get past a rule that was right in aim but too strict in form. A tracker issue key is now accepted in any of those forms. The key is matched case-sensitively, so a lowercase word like "page-2" is not mistaken for one, and an item with no criterion, task, bug or comment behind it is still refused (F-0086).
- ca27584: A sign-in that fails before a test can start is no longer reported as a product defect. When the configured fixture account could not log in — a 401 at a precondition the test sets before exercising the product, for example after a stateful story changed the shared account and nothing restored it — triage scored it `real-defect` at 0.5, so every functional test in the run looked like a possible defect against the product. A precondition is setup: if it fails, no step reached the product and nothing about it was observed. Such a failure is now classified `environmental` (the mirror of the test-fault fix, and the opposite mislabel), which writes the run off as "fix the account and run again" rather than filing bugs against the product. A bare 401 with no precondition or configured-account signal still stays a product failure (F-0130).
- cf7e782: `replace_in_file` now matches `old` whether the file uses CRLF or LF line endings. When `git checkout` restored a test project with CRLF (as it does on Windows) and the agent, reading a normalised view, wrote its edit with LF, every edit failed with "old does not appear" and a hint to copy the text exactly — advice the model could not act on, because its view showed CRLF, its output was LF, and the error named neither. One story lost two runs to it (10 then 28 failed edits). `old` is now matched with each line break tolerant of CRLF or LF, and `new` is written back in the file's own ending so no other line changes. A genuine content mismatch still refuses, and now says line endings are not the cause (F-0137).
- a467dd9: A test that changes the shared sign-in account and does not restore it is now caught. SCRUM-10's forgot-password test reset the fixture account's password through the security-question flow and never put it back; in a whole-suite parallel run every sign-in after it answered 401 and the suite could not be re-run, and nothing in the design rules, verifier or triage looked for it. A design rule now requires an item whose expected result changes an account credential (a password, e-mail or security question the suite logs in with) to state how the account is left usable — the original restored, or an account the test creates. It reads the expected result, not the setup conditions, so a plain sign-in and an accessibility test that signs in before scanning are not caught, and a refused/rejected/"not changed"/requires-authentication case is excluded. A review-only verifier backstop reports a test whose body runs the change flow when nothing in the spec — an afterEach/afterAll hook included — restores it (F-0151, F-0130).
- 9958a2b: The verifier now checks that a test's assertion is specific to the transition it claims to test. The seeded-fault study found two accepted tests that passed while a fault was live because the assertion was true for the wrong reason: a logout test asserted `toHaveURL(/#\//)`, a prefix that `/#/login` also satisfies, so "returns to the home page" passed on the wrong page; and a "Register button is disabled when the passwords differ" test filled only the two password fields and asserted `toBeDisabled()`, which held because the other required fields were empty, whether or not the mismatch rule existed. Two review-only shape checks now catch these, each scoped to a design item whose own expected result is about that kind of transition (a destination, or a control's enabled state) so neither demands a check the design never named: a `toHaveURL`/url-contains assertion whose pattern is only SPA-root scaffolding and is not end-anchored, and a `toBeDisabled` after an action with no enabled valid-case counterpart. Both go to the reviewer after one agent attempt rather than stopping the run (F-0153).
- 8a88cf1: The edit-surface refusal is scoped to the run's own story. In a shared epic spec the agent edits the earlier stories' tests that already pass; the passing-test rule refused up to eight times in one run, and the no-progress guard then ended a run whose own story was fully green (TOOL-7, TOOL-11). The verifier already counts a run whose own tests are green as done; this adds the other half. When the test being changed belongs to another story in the shared file, the refusal now says so — it is not this run's to change — and points the agent at its own story's failing tests, or tells it that if its own tests all pass the run is done. A run with no story context, or no shared neighbours, is unchanged; the set of refusals is unchanged (only the message), so the message is clearer without loosening the rule (F-0155, F-0158).
- c3e5b44: The Jira start-up line no longer says results go nowhere. On a Jira run it read "the run report stays with the run and is not posted to the issue", which was wrong: the run's QA report is posted to the story's QA sub-task (ADR-004). The line now says so (F-0085).
- 1e3d492: Two more verifier checks for tests weaker than the approved design, building on the W34 work. First, "every approved design item has a test that references it": `design-item-not-tested` read the feature file alone, so an item whose scenario was tagged `@design:<id>` but whose generated test was dropped or never written read as covered — the check now also requires a test in the spec to reference it, once a spec exists. Second, a negative-form assertion must name an element, not prose: a "no match shows no product cards" test asserted `getByText("product cards").not.toBeVisible()`, but "product cards" is a description that is never on any page, so the assertion passed whatever the product did. A review-only check now flags a negative/absence assertion (`.not.toBeVisible()`, `.toBeHidden()`, `.toHaveCount(0)`) whose target is located by text, pointing the author at a role, test id or selector instead. The semantic weaknesses the same study names — absence never checked, an assertion a product name satisfies — are the paper's central measurement and stay with the reviewer (F-0090, F-0092).

## 2.0.3

### Patch Changes

- A failure that is the test's own code is no longer reported as "flaky". When a test used an invalid selector, an ambiguous locator (a strict-mode violation), or scoped an accessibility scan to a region that is not on the page, triage already read it as the test's fault and left it for the agent to fix — but it recorded the verdict as category `flake` at high confidence, and the end-of-run analysis counted every `flake` verdict as flaky, so a run whose only failure was a broken selector said "1 flaky". The category is unchanged (it is what hands the test back to the agent); the verdict now carries a test-fault flag that the report reads to count these as test faults, separately from genuine flakes. The rationale, which already said "not a defect and not a flake", is untouched (F-0125, F-0126).
- The `CITATION.cff` shipped in the package now matches the release: version, release date and the Zenodo concept DOI, which resolves to the latest archived version, instead of a fixed version DOI from an earlier release. The release pipeline is one workflow and token-free (trusted publishing on npm and the VS Code Marketplace); `docs/RELEASING.md` describes the four-step routine.

## 2.0.2

### Patch Changes

- 010ec25: An accessibility bug is no longer refused for an unscoped scan after the scan has been scoped. The check reads each spec as the run last left it, and it used to miss changes made with `fs.replace_in_file`, so a scan scoped with `.include(...)` through an edit was still judged by the text from before the edit. Edits are now applied the way the tool applies them.
- b14f27e: On a spec shared with other stories, a run may now correct the tests it wrote itself. The append-only rule protects the tests that were in the spec when the run began; it used to protect every test present at the moment of the write, including the run's own new ones, so replacing a guessed confirmation text with the text the page shows was refused as an existing test losing an assertion. When the run did not read the file before writing it, every test is still protected.
- 6d04950: A bug is no longer held back by a locator failure the run has already repaired. Before a bug may be filed, every test still failing on a locator that matched nothing must have had its page read with `aqa.heal_locator`; the check used to count such failures from every suite run in the session, so a selector fixed in the first run kept blocking a real defect found in the last one. It now looks at each test's latest result.
- cb946a9: The runtime's view of a file "as this run left it" now includes in-place edits made with `fs.replace_in_file` after the last full read. Before, a bug proposed from an edited test could be dropped at the end of the run for describing the test as it now is (for example, a scoped accessibility scan) because the check compared it with the file from before the edit.
- 1d37076: A feature file rewritten to make its steps bind is no longer refused as a loop when each rewrite was analysed with `bdd2pw.analyze`. The loop guard counted only suite runs as a check, and told the agent to run the suite, which cannot exercise scenarios that are not in the spec yet; a run on a shared epic file blocked on it. Unchecked rewrites are still refused after three, now with advice to analyse, and a feature is still stopped after six rewrites with advice to implement its scenarios.
- 678b412: Every run's ledger now records what produced it, in its first (request) event: the attestqa version, the git commit the engine was built from ("+dirty" if its source had uncommitted changes) and the bdd2pw version. `aqa --version` shows the commit too, and the research run manifest reads both. A run of an unreleased or older build is identifiable from its ledger alone, instead of from the bug it happens to hit.
- 755c270: `fs.replace_in_file` now accepts a mask token in `old` where the file holds the value the mask hides. The model sees e-mail addresses as `[EMAIL]` and copies that token into its edits, which then never matched the file, so a line containing an address could not be edited at all; a run proposed the same edit eleven times and blocked. A token in `old` now matches the address at that place (one place only, or the edit is refused as ambiguous), and the same token in `new` keeps it.
- 885977c: The end-of-run check that a state-transition test performs its action now counts a navigation (`page.goto`, reload, back, forward) as the action when the approved design names navigation and no click, fill or other hand action. A redirect test, "navigate to the product list while signed out, land on the sign-in page with a message", was refused as "performs no action" because only clicks and fills counted, and a green run blocked on it.
- c57f731: The append-only rule now recognises a run's own tests by their tags, not only by the order of reads. When bdd2pw scaffolds a story's tests before the run first reads the spec, the tests it just added looked like tests that were there at the start, and correcting a guessed label in one of them was refused as an existing test losing an assertion (four times in one run, which then blocked). A test tagged with the story being worked on and with a design item approved in this run is the run's own and may be corrected; tests from other stories, and tests of this story from earlier runs, stay protected as before.
- 678b412: A test whose page never finished loading is now recognised for what it is. Triage reads every error of the failed attempt (on a timeout, Playwright puts the stuck `page.goto` in a second entry, which was ignored), so the failure is classed as the environment; and when other tests in the same run passed, the application was reachable, so it is treated as a transient and run again rather than writing off the whole run. The progress line after a run with no failing test no longer says "suite is green" when tests with empty TODO steps remain.
- 678b412: The application's address now comes only from `AQA_APP_URL` in the `.env` file, applied as Playwright's `baseURL`. A write that makes a spec or page object navigate to an absolute address is refused, and the verifier reports any that already does (`absolute-navigation`), asking for a relative path; on the execute path, changing a `goto` target counts as a repair. Before, every generated page object carried its application's address as a literal, so the same tests pointed at another build would quietly have kept testing the original one.

## 2.0.1

### Patch Changes

- Azure DevOps test cases are no longer refused for missing tags. The test-plan tool that creates them has no tags field and rejects fields it does not list, so the rule could never be met and every Azure DevOps run stopped there on "no progress". A case created that way is traced by its TestedBy link to the story and listed in the run's results comment; tags are still required where a tool can carry them.
- Azure DevOps stories whose acceptance criteria are an HTML list (`<ul><li>AC-1: …</li>`) are read correctly again. In 2.0.0 the list bullets hid every label, the story looked as if it had no criteria, and every design item was refused as "not one of the story's criteria ()". Jira and Azure DevOps now read criteria labels with one function. The example configs now show the Azure DevOps story form (`AB#<id>`) and quote the `--env` list, which PowerShell otherwise splits at the comma.
- A new test that fails on its first run because the product is wrong can now be reported. After checking the test against its design and the page, the agent may propose a bug with the evidence; a person decides at the end of the run, as for any bug. While that bug is held, its failing test counts as reported rather than unfinished, so the run can complete. If the reviewer files none of the held bugs and the suite is still red, the run ends blocked instead of done. Locator and test-code failures can never become bugs.
- On the execute path a run may now undo or correct a line it added itself earlier in the same run, and may move an accessibility scan's `.include(...)` / `.exclude(...)` region the way it repairs a locator. Before, a run that scoped a scan to a region not on the page (`.include("main")` on a page with no `<main>`) was refused every attempt to put it right and stopped on no progress. Triage now reads axe's "No elements found for include/exclude" as the test's own error, not a possible product defect.
- An accessibility test's failure now says what failed: each axe rule, its impact, the elements it failed on and, for colour contrast, the measured and required ratios (for example "color-contrast (serious) on 4 element(s): …; contrast 3.42:1 (needs 4.5:1)"). Before, the message was cut to its first 600 characters, which held one rule's tag list and no element, so the agent, triage and any bug it filed could not say which elements failed. The run report no longer lists a failing test under "Needs your decision" once a bug about it has been filed.

## 2.0.0

### Major Changes

- 0b1b138: Engine 2.0.0, the engine inside attestqa release v1.0.0. Breaking: the ledger carries `tool: "attestqa"` and new event kinds (`route`, `agent`, `triage`) and payload fields; Node.js 20 or later is required. New since 1.1.0: Jira beside Azure DevOps through one tracker interface; routes A / A2 / B decided from what is on disk; a test design approved by a person before any test is written; append-only completion of shared feature and spec files; triage with decisive overrides; locator heal with pw-self-heal as a second opinion; `aqa coverage` and `aqa check-rules`; a VS Code extension (released separately as `attestqa-vscode`).
- fca42cd: Ledger 2.0. New ledgers are written with `tool: "attestqa"`; ledgers written as "agentic-qa" (every run before the rename, including the Paper I corpus) still load, replay and report exactly as before. Three new event kinds record what people do: `ruling` (a decision about what the software should do, citable by later runs), `user_edit` (a change made through attestqa by a person, never claimable by the agent) and `run_aborted` (written by the host when a run's process dies without an `end`; replay reports such a run as aborted).

### Minor Changes

- 588039b: Azure DevOps: every run now ends with a results comment on the story (after your approval), like the Jira QA sub-task's results log. Previously a green run that created no test case and proposed no bug posted nothing, which left no record of the run on the story.
- 745a842: Three decisions per Jira story, in order. Approving the test design now also posts its test cases to the story's QA sub-task straight away (the prompt says so); new optional `agent.approve_execution: true` makes the first suite run of each run wait for a person, with later re-runs going ahead under that approval; bugs are still put to you after execution. The results comment follows at the end under the design approval. New `Skill.afterApproved` hook for runtime calls covered by an approval already given. Fixed: after an in-place edit (`fs.replace_in_file`), re-reading the changed lines was refused as "nothing has changed", and the rules judged later edits against the file as it was before the edit.
- ea2f32b: New `aqa coverage --workspace <project> [--ledger .aqa] [--story <id>] [--out <file>] [--json]`. For each story it shows the last approved test design, the scenario and test that implement each design item (matched by `@story` and `@design` tags only), and the last recorded result — passing, known bug reproduced, known bug not reproduced, failing, not run, or no test — plus acceptance criteria with no test and scenarios outside the design. Offline: no model, tracker or browser. Exits 0 when every item is covered and green, 3 otherwise. `storyCoverage` and `renderCoverage` are exported for use as a library.
- fd1c5f7: New `aqa init`: sets up a Playwright project in one step. It asks for the tracker (Jira or Azure DevOps), the stories the agent may work on and the application's address, then writes a valid `ai-quality.config.yaml`, a `.env` with empty credential lines (never overwritten; an existing one is only checked for missing names, never read for values) and `.gitignore` lines for `.env` and `.aqa/`. Flags (`--tracker`, `--scope`, `--url`, `--dir`, `--force`) replace the questions where there is no terminal.
- caf1031: Takes bdd2pw 4.5.0 (pw-emit 1.4.0). Scaffolds now pass `--spec-name`, so an epic's spec is named after its feature file (`features/epic-scrum-5-…feature` → `tests/epic-scrum-5-….spec.ts`), the path every rule and the verifier already expected. The scaffold result reports where each step's code came from, counted from bdd2pw's `// @bdd2pw lane=rule|llm|todo` provenance comments. The agent's browser and generated suites default to the installed Chrome (`AQA_BROWSER`, `PW_CHANNEL` to change it). The design checker accepts Jira task and bug keys as sources.
- Bugs carry their evidence and the report links them. When a person approves a Jira bug, the runtime attaches the failing test's own Playwright screenshot and trace from the final run (chosen from the report, never by the agent; only files inside the test project, at most 5, 10 MB each). The filed bug and the story's QA sub-task are returned with their Jira links, and the end-of-run report lists each filed bug with its link, the QA record link, and each failing test with its screenshot path.
- 6b41189: New `aqa check-rules <run-dir>... --config <file>`: replays each recorded run's proposals through today's rules offline (no model, no tools, no network), lists every decision that would now differ, and probes the run's end point for a rule deadlock (no way left to write a missing design item's test); exits 2 on a deadlock. Fixed the deadlock it found: after a re-route from the execute path to completion, "write the feature first" and the verifier's hand-written-spec check no longer apply — the new test is written by hand beside the existing ones, as the scaffold guard asks.
- fd1c5f7: Claude through a company gateway: attestqa now reads the same two settings Claude Code uses, `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN`, so a machine where Claude Code works through the company's LLM gateway (including gateways in front of Bedrock, Vertex or Foundry) runs attestqa with no new key. `agent.model.endpoint` can set the gateway per project. The run's first line names the gateway and the credential variable, never the value. `aqa init` asks which model route the company uses (Claude gateway, Anthropic key, Azure OpenAI, or an OpenAI-compatible gateway) and points Copilot users to the VS Code extension, the only supported place to use Copilot's models.
- The test design now starts from what already exists. Before designing, the agent sees which acceptance criteria, open bugs and test types of the story already have a scenario in the epic feature file (and whether it is scripted), and which have none. It proposes only the gaps, keeps existing design ids, implements a scenario that has no script yet as written, and can answer "no new test cases are required".
- 588039b: `--env` takes a comma-separated list (`--env .env.booker,.env`); the first file to set a variable wins. One application's project and test account can sit in a small file of their own, layered over the shared credentials.
- 51664df: Jira adapter (`jira.*` tools): read an issue (summary, type, status, description, acceptance criteria from a configured field or a description section, labels, links, sub-tasks), read its comments, and run a JQL search; create a Bug linked to its story after approval. Works with Jira Cloud (API v3, email + API token) and Data Center (API v2, personal access token). There is no tool to edit, transition, comment on or delete anything.
- 745a842: Jira stories get one QA sub-task (ADR-004): its description holds the current test cases from the approved design, and each run adds a comment with every case's result — composed from the ledger and the test files, posted by the runtime at the end of the run after your approval (`jira.record_qa`). The description is rewritten only when the approved design changes; attestqa edits no other field of any issue, and skips its own QA sub-task when reading the story. Projects without a sub-task type get the record as a comment on the story.
- caf1031: Jira stories run end to end. Set `JIRA_BASE_URL` with `JIRA_EMAIL` + `JIRA_API_TOKEN` (Cloud) or `JIRA_PAT` (Data Center) in `.env`, and `aqa run "Write tests for SHOP-12"` reads the story from Jira (`--tracker jira|ado` overrides the guess). The agent sees the four Jira tools instead of the Azure DevOps ones; Jira keeps no test cases, so none are asked for and the feature file's `@story` tags are the record; the run report stays with the run. Every bug rule — held to the end of the run, asked about on its own, refused while the environment was down, refused as a duplicate — now applies to `jira.create_bug` through one shared view of a proposed bug. Fixed: story facts read back from the ledger turned a Jira key into NaN.
- 75098da: Model providers: a `gateway` provider for a company's own OpenAI-compatible gateway (endpoint required, non-secret headers allowed, any header that looks like a credential refused at load time, key from `AQA_GATEWAY_API_KEY`). `agent.model.auth` (`key` | `none` | `entra` | `aws-sso`) and a `TokenSource` interface, so company sign-in can supply a fresh short-lived token for every request instead of a stored key. `registerProvider()` lets plug-ins such as `@attestqa/provider-bedrock` add providers without the core depending on them. A shared conformance suite now runs against every OpenAI-compatible provider.
- 7510a6d: `aqa.heal_locator` now also ranks the candidates with pw-self-heal (heuristic mode, suggest-only) and returns its choice as `secondOpinion`, including whether it agrees with attestqa's own ranking. Nothing is applied: the repair is still a spec write the story rules check, and attestqa's own ranking still decides the verdict. Triage now uses pw-self-heal's stale-element class: a page, frame or element torn down mid-action ("Execution context was destroyed…") is a flake with its own explanation, not a real defect at 0.1 confidence.
- 6b41189: A run that starts on the execute path now switches to "complete" when the approved test design adds items no scenario covers, so the new scenarios can be written; existing scenarios must stay byte for byte. A known-bug marker (`test.fail(true, "Bug #X …")`) added to a test that is not tagged `@bug:X` is refused when proposed: it turns an unexplained failure into a pass.
- 4c680d6: Lessons from the first Jira runs (SCRUM-8 on Juice Shop). Triage now decides two kinds of failure that never reached the product instead of guessing: a failure inside a `beforeEach`/`beforeAll` hook is environmental (nothing in the test body ran), and an invalid selector is the test's fault and is no longer upgraded to a "defect candidate" just because it repeats. The live line no longer presents the no-pattern default as a product defect ("matched no known failure pattern — held for you as possible defects, at low confidence"). Test-design coverage only counts a scenario as testing an item when it is the same type of test, so a security item is not reported "already tested" by a functional scenario on the same criterion.
- A run now announces each stage as it starts and finishes: test design (and when it waits for your approval), test case authoring, building the test script with bdd2pw, execution (and its approval), self-healing, defect analysis and creating defects. It ends with a report: total scripts, passed, failed, defects found, and whether the story completed. In VS Code's Copilot Chat these stage lines appear in the chat itself.
- Test cases have one stable ID everywhere: the story plus its design item (`TOOL-6-D3`), shown in the Jira QA record and matching the `@story:TOOL-6 @design:D3` tags on the scenario and the test. Every run now starts by listing the story's existing cases (`exists` or `exists (no script yet)`), and the design approval lists each proposed case as `exists`, `exists (no script yet)`, `changed` (its expectation differs from the last approved design) or `new`.
- A story that has not changed is not designed again. Each run records a fingerprint of the story (title, acceptance criteria, open bugs with their state, test types in scope). When it matches the latest earlier run that had a design approved, and every item of that design still has its scenario, the run reuses that design: no design turn, no authoring — the existing tests run, and only their results call for work. The terminal says "Test design: reused", and the Jira QA record notes the fingerprint. A changed story, or a design item whose scenario is gone, is designed again, and the route says why.
- 29892b9: Story ids can be Jira keys. `@story:SHOP-12` tags, epic file names (`epic-shop-1-checkout.feature`), bug and task references and the shared-file rules all accept a Jira key beside an Azure DevOps number; Azure DevOps ids behave exactly as before. New `gatherJiraStoryContext` reads a Jira story, its epic and sibling stories, sub-tasks, comments and open bugs into the same facts the Azure DevOps reader produces, leaving out the runtime's own run reports and Bugs.
- fd1c5f7: GitHub Copilot as a model route: `provider: vscode-copilot`. VS Code lends Copilot's models only to extensions, so the attestqa VS Code extension relays a run's model calls to VS Code's Language Model API through a private 127.0.0.1 address with a per-run token (`AQA_VSCODE_LM_ENDPOINT`, `AQA_VSCODE_LM_TOKEN`). Outside VS Code the route stops at once with an explanation. Copilot reports no usage, so token figures are recorded as estimates (`usage.estimated: true` in the ledger). `aqa init` offers it as option 5.

### Patch Changes

- 6b41189: After a re-route to append-only completion, only the scenarios that existed at the re-route are locked; the run can correct the scenarios it adds. Each new design item gets exactly one scenario, and once every new item has one, further feature edits are refused until `bdd2pw.analyze` has run, so the run moves on to analyze and scaffold instead of rewording.
- 6b41189: After a re-route to append-only completion, the new design item's test is written into the existing spec by hand (scaffold stays refused, since it would regenerate implemented tests). A new rule keeps that safe: every test already in the spec keeps all of its assertions, and each new test carries the @design tag of an item being completed.
- 44e1e37: Adding a second story's scenarios to a shared epic feature file no longer deadlocks. A comment line (`# --- SCRUM-6 ---`) is no longer counted as a step of the scenario above it, so a pure append is not mistaken for rewording another story, and the refusal now says how to append safely (`fs.replace_in_file` on the file's last line). New rule `writesMaskedValue`: a write that would put a read-time mask (`[EMAIL]`, `[PASSWORD]`, `[TOKEN]`, …) into a file is refused with an explanation, instead of corrupting the file or failing as an unexplained "rewording".
- Assertions must come from the approved design. A check of the page address that the design item never mentions is refused (the agent cannot operate the application, so it cannot know whether the address changes), and the instructions now say to assert only what each design item expects and to read where a state sits from the page snapshot. A project's `testIdAttribute` (for example `data-test`) is read from its Playwright config and shown to the agent, so `getByTestId` finds its elements.
- 660704e: On the execute path (route B), removing a line that contains a locator was always treated as a locator repair — including assertion lines, so an `expect(page.getByText(…))…` could be deleted or rewritten. A removed assertion is now allowed only when an assertion making the same claim (locators set aside) remains; moving the locator inside a check is still a repair. "strict mode violation" (an ambiguous locator) is now classified as the test's own fault rather than a possible defect, and "failures-not-triaged" is reported only when triage really gave no verdict for the latest run.
- A test that found its element and failed on a value (a `Received` line, an `Expected pattern`, a deep-equality diff) is no longer treated as "a locator that matched nothing". It stays with the main agent instead of being handed to the heal agent, and it no longer blocks a bug as an unexplained locator failure. An element that never appeared is still a locator failure.
- 7510a6d: Requires bdd2pw 4.5.2 (4.5.1's fixes plus HTTP-worker support for them), which no longer writes `page.locator("")` or blanks a page object it cannot read. When bdd2pw cannot reach the application's pages (exit 4), the tool result now says so plainly (`cause: "discovery-failed"`) and tells the agent to fix the environment rather than the feature file.
- ad31edd: Requires bdd2pw 4.5.4, which no longer rewrites an existing Page Object on a re-scaffold when it cannot read the Page Object's locators back. On 4.5.2, a run that scaffolded a story could empty a shared Page Object that other specs still used.
- A failing test now gets three full runs with repairs. After that, the agent may not change it again, and the run ends with the test reported for a person to decide (a test problem or a possible defect) instead of spending the rest of its budget guessing. The final report lists these under "Needs your decision".

  The cap now counts repairs to each test (three edits to the test itself, each followed by a full run it still failed), not failing suite runs. Runs set off by a page-object or import change no longer use up the repairs of tests nobody touched. `fs.write_file` and `fs.replace_in_file` report `changedTests` for a spec, and `replace_in_file` writes a `$` in the new text literally.

- Requires bdd2pw 4.6.5 (a test with an unbound step is marked fixme instead of passing empty; repeated elements become list fields; a negative active-page rule; an active-page step checks all three common markers and waits for the page to update; pagination steps are no longer bound to opening the home page; accessibility steps use `AxeBuilder`; re-scaffold no longer touches or shrinks a page object a spec still uses; quoted text with `$` and digits, such as prices, is emitted unchanged) and pw-self-heal 1.3.0 (assertion and loading failure classes, `diagnose()`, offline candidate extraction).
- ad31edd: The design check now keeps a design's numbers in step with the feature file before anyone is asked to approve it. An item that one of the story's existing scenarios already tests must use that scenario's `@design` id; a scenario the story already has but the design leaves out is named; and a number another story owns in the shared epic file is refused with the next free one suggested. An accessibility item that covers the story now matches the story's existing scenario of the same type, instead of being treated as new. When a revised design is approved during an append-only completion, the plan is recalculated from that latest approval.
- cca0e4c: A test for a bug must be type "confirmation", and the design check now says so in those words. It used to say the item "is type confirmation", which made the agent change the type the wrong way, again and again (AB#1, 50+ submissions). Separately, the run now stops as blocked when the same design problem comes back on 6 submissions in a row, naming the problem, instead of spending the budget.
- 0b1b138: When several design items cover the same acceptance criterion, the approval screen now shows each item's own scenario — the one carrying its `@design` tag, or else one no other item has claimed — instead of reporting all of them as tested by the first match.
- A test whose steps bdd2pw left empty (a `[SKIPPED]` step or a `// TODO` from the generator) is no longer counted as passed. It is reported as "not implemented", the suite is not green, and the verifier lists the empty steps for the agent to implement. The verifier also counts the spec the suite ran as present, so a scaffolded spec is no longer reported as "no Playwright spec file exists".
- `expect.poll(…)` and `expect.soft(…)` now count as assertions everywhere the runtime reads a test's checks (the design-conformance check, the weakening guards), including when the chain is split across lines as bdd2pw's active-page rule writes it. A test whose checks were all `expect.poll` was sent back as having too few assertions. The accessibility-scope message now says how to build an `.include` selector from what the page snapshot shows.
- 11d6a32: A `test.fail` test that fails as its known bug says it should is now reported as `expected-failure` ("fails as expected — known bug reproduced") instead of `passed`, in the per-test rows, the run summary and the terminal line. Playwright's own pass count is unchanged.
- a58ca20: A spec write that wraps a step of a test in a fallback (`try/catch` or `.catch(...)`) is now refused when it is proposed, not only by the verifier at the end of the run. Only a fallback the write introduces is refused; rewriting a test to remove one is still allowed.
- `aqa run --fresh` (evaluation only) designs and authors a story from scratch: earlier runs and existing coverage are ignored. It stops at once, saying what to move aside, if the story's scenarios are still in the feature file — so a from-scratch measurement never runs over existing tests.
- 6b41189: Heal names the failing locator on a test timeout (the stuck action is read from Playwright's later error entry, not only the first "Test timeout" line) and matches accessible names ignoring spacing, case and punctuation, so a click waiting on "Log in" is pointed at the button named "Login". A Jira bug In Progress now counts as known broken, so its confirmation test is expected to fail, as an Azure DevOps Active bug's is.
- `aqa.heal_locator` no longer treats an assertion failure as a broken locator. When a test found its elements and an assertion about them failed, it now says there is nothing to heal and names the two test mistakes to rule out first (reading the page before its data loaded, and checking a state on the wrong element), instead of ranking unrelated links and suggesting the control "may genuinely be absent".
- 0b1b138: A test quarantined as a defect candidate can now have the locator inside its assertion healed — `expect(page.getByRole("button", { name: "Log in" })).toBeEnabled()` → `{ name: "Login" }` — when the new locator is one `aqa.heal_locator` offered from the page in this run. The matcher and its expected value still may not change, and a locator the heal tool never offered is still refused.
- 6b41189: The heal role is chosen for a "test that catches its own failure" only when the catch is in that test's own body, not anywhere in the spec (a `beforeEach` that dismisses a pop-up with `.catch(() => {})` no longer pulls every failing test into a five-tool heal). An edited `.feature` file no longer triggers an automatic suite run on its own: nothing executes differently until `bdd2pw.scaffold` regenerates the spec, and a scaffold now counts as a change.
- 1ced643: The agent's history now shows each call's key arguments (paths, urls, ids, modes; long text by length only), so two calls of the same tool can be told apart. Without them an agent that had analyzed its new feature file read the result as the old file's and analyzed it again until the run stopped (AB#1). The tag check also now says which tag to change: "(@design:D2) — replace @type:security with @type:functional" instead of "needs @type:functional", which the agent could not act on and rewrote the same tag line 16 times.
- A Jira bug proposal is no longer dropped as "not linked to the story": the check now reads the bug's `storyKey`, as Jira bugs carry it, instead of the Azure DevOps `parentId`. The agent is also told to assert with Playwright's retrying assertions rather than one-off reads of text or counts, which mistook a page still loading its data for a product defect.
- 60824d0: A new story whose tests go into a spec other stories' tests already fill no longer deadlocks. The route records `sharedSpec` when the epic's spec already has implemented tests; scaffolding stays refused (it would regenerate those tests), and the new story's tests are written by hand beside them — each tagged `@story:<id>` and `@design:<Dn>` — while every existing test keeps its assertions. The scaffold refusal now says that writing by hand is the next step.
- 7800b39: One broken selector shared by several tests is now one repair. `fs.replace_in_file` takes `all: true` to change every occurrence (judged by the rules as the write it amounts to); when `old` is not found, the error names the closest real line and says when the model escaped quotes the file does not have. `aqa.heal_locator` lists the other tests the last run lost to the same selector and says to fix them in one call. Triage recognises `waiting for getByRole(…)` and `element(s) not found` as a locator that matched nothing, not a possible defect at 0.1.
- While some tests are failing, a test that passed in the last full run can no longer be changed, unless the verifier named it as not matching its design. Before, repairs to one test regularly broke tests that were already passing.
- The agent's screenshots and page snapshots are saved beside the run's ledger (`.aqa/playwright/`) instead of in whatever directory `aqa` was started from. Messages that told users to run a non-existent `aqa init-framework` command now say to set up a Playwright project (`npm init playwright@latest`).
- 8d661ec: The Jira QA sub-task's description now gives each test case in BDD form: the Gherkin scenario its test is generated from (with the feature's Background), under a summary table of ID, criterion, type and scenario. A case whose scenario is not written yet shows its conditions and expected result until the next refresh. Cloud renders the scenarios as code blocks; Data Center as `{noformat}`.
- A failing test is quarantined as a possible product defect only when the verdict is confident and the test is proven: it passed earlier in the run, existed before the run, or is a known bug's test. A test written in this run that has never passed stays the agent's to check and fix. Triage, the edit guard and the verifier now share this one definition. Bugs are proposed only for quarantined failures, using the tracker's own bug tool.
- Repairs to a quarantined test are recognised more fairly. The same assertion read from a parent or child of the old element (for example a page marker that sits on the list item around a button) keeps the claim; the end-of-run check now sees in-place edits as well as whole-file writes and uses the same rule as the write guard; and a failure's evidence names its locator, so fixing one broken step and moving on to the next is no longer counted as the same failure twice.
- The approval for the Jira QA record and for a test run now reads as plain sentences: where it goes, what it changes, the test cases and this run's results, one per line (press `v` for the raw arguments). A state-transition test that performs no action at all is now sent back; it was let through as "nothing to check".
- A call the gate refused can be proposed again once something has happened since. Before, the agent analyzed a feature as told, proposed the scaffold that had been refused, and was told it had "already made this exact call", so the run stopped with no progress. The run now also says when the agent's browser was refused an origin outside `scope.urls` (for example an application's API on another port), since the page is then missing its data.
- ae7fb10: The replay report is headed "attestqa replay" (it still said "agentic-qa replay"), and the MCP client announces itself as attestqa.
- A test that works but checks less, or more broadly, than its approved design (a page-wide accessibility scan, a missing "took effect" assertion) no longer blocks the run forever. The agent gets one attempt to fix it; after that it is listed under "Needs your review" in the run report and in the Jira QA comment, and the run can complete. Broken or fake tests (failing, empty steps, a state change with no action, a design item with no test) still block. The Jira QA comment and its approval now show, for each test case, what the design expects beside what the test checks.

  When a reused design is checked against tests that already pass, the agent is now told up front which of them do not match the design and must change; before, it was told its only work was fixing failures, so a green suite with a wrong test ended the run with nothing done. The review note in the report and Jira comment is now one sentence.

- 18cfe0f: The runtime's own calls at the end of a run (the Jira results comment, held bugs) are judged against the skill's whole toolset, not the active role's — a run that ended with the heal role active had its results post refused as "unknown tool". Playwright's "Browser logs:" block (the full Chrome command line when an installed Chrome is used) is removed from failure messages before they are cut to length, so the locator a stuck action was waiting for reaches triage and heal.
- An address check is no longer refused when the design item does speak of where the browser goes ("returns to the home page", "is sent to the login page", "stays on /#/login"). Found by replaying every proposal of 36 recorded runs through all the rules; no rule turned out redundant. Key moments of two real runs are now kept as interaction tests.

  A scaffold proposed after the feature file was rewritten is now told to analyze the new file again, instead of being refused with the old file's unbound steps (which the agent read as a stale refusal and repeated until the run stopped).

- A run now stops, blocked and with the reason quoted, when the same call is refused five times for the same reason even though its arguments are reworded each time; before, it carried on until the token budget ran out. The rule that refuses an accessibility bug from an unscoped scan now applies only to accessibility bugs, not to every bug proposed while that scan was failing.
- A feature with steps bdd2pw cannot bind may be scaffolded after one round of rewording (a second analysis), with the remaining steps left as TODO for the agent to implement. Requiring zero unbound steps made the agent weaken scenarios until they bound, or deadlocked the run.
- A test that passed earlier in a run and fails only after the agent edited it is now classified as the test's fault, and a bug resting on it is dropped with that reason. A bug about AC-2 now matches a failing AC-2b test, and repeated proposals for the same failing test keep only the last. The state-transition check applies only to tests with an action, quotes the design item's expectation, and no longer suggests an address check; the design check sends back a state-transition item that names no action.
- 6b41189: A `test.step(...)` or `test.describe(...)` is no longer read as a test. Every rule that reads a spec by test (coverage, the weakening and append-only rules, heal, the role choice, the scaffold-overwrite guard) now sees each test's whole body and the right test count.
- A run's tests are only built on when that run finished and ran its suite after its last change. Tests left on disk by a run that was stopped earlier are executed but treated as new (repaired, never frozen as proven), and its design is asked for again rather than reused. Tests still failing when the reused run ended are likewise repaired rather than frozen. A state-transition design item must say both what shows the action took effect and the state it leaves. The QA record now reads results from full suite runs only, matching the terminal report.
- 11d6a32: When a test catches its own failure, the verifier now quotes the offending line and says how to remove it, and says a green suite does not close the gap. The terminal shows the whole first sentence of a gap, including what follows a colon, instead of stopping at the colon.

All notable changes to this project will be documented in this file. Format: Keep a Changelog;
versioning: SemVer. Any change to the contract (PLAN §0: CLI flags, exit codes, env vars,
config schema, ledger event shapes, approval file mode, artefact paths) is a MAJOR bump.

## [Unreleased]

### Renamed — `@vijaypjavvadi/agentic-qa` is now `attestqa`

- The package is published as **`attestqa`** from 1.1.0. The old name stays on the registry
  as a shim that depends on `attestqa` and forwards the `aqa` command, so existing installs
  keep working; it is marked deprecated with a pointer here. The GitHub repository is renamed
  in place (GitHub redirects the old URL; the Zenodo concept DOI is unchanged).
- What does NOT change: the `aqa` command (a second `attestqa` command is added beside it),
  the ledger's `tool: "agentic-qa"` field — the corpus is frozen under that name and every
  earlier ledger carries it — the config schema, the exit codes and the artefact paths.
- Why the name: the runtime's distinguishing property is that it attests. Its report is
  counted from a replayable ledger rather than from the model's account of its own work, and
  the name should say so. "Agentic" describes the category; "attest" describes the claim.

### Added — the model is a provider, not a dependency

- **`agent.model.provider`** in `ai-quality.config.yaml`: `anthropic` (the default),
  `openai`, `azure-openai` or `local`. The original string form (`model: claude-sonnet-4-6`)
  still loads and still means Anthropic, so every existing config and every ledger in the
  corpus is unchanged. Set once per environment; the credential comes from the environment
  where the runtime runs — `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `AZURE_OPENAI_API_KEY`, or
  none for `local` — and never from the config file. `AQA_MODEL` overrides the name, never
  the provider.
- **`src/runtime/openai.ts`**: one OpenAI-compatible chat-completions adapter for OpenAI,
  Azure OpenAI and local servers (Ollama, vLLM, LM Studio). Same `renderCycle`, same
  `RUNTIME_SYSTEM`, same wire names, same `scrub`, same stance: no provider-side
  conversation — the ledger is the memory whichever model is reading it. No SDK; one `fetch`.
- **`src/runtime/provider.ts`**: the one place a provider name becomes a model client. A
  missing credential names the variable, not the symptom.
- **`inference.provider`** on the ledger (additive, optional): absent on every ledger written
  before this, which were all Anthropic; present from now on so a corpus run on a second
  model is distinguishable without reading the model name.
- Why: every run in the corpus used one provider through one SDK, so "governance works"
  could be read as "one model respects refusals"; and a company standardised on GitHub
  Copilot has no Anthropic account. The seam answers both.

### Changed

- `AgentConfig.model` is a `ModelConfig` object rather than a string. The YAML accepts both
  forms; library callers reading `config.model` directly get `{ provider, name }`.
- The terminal's credential line names the configured provider's variable rather than
  assuming `ANTHROPIC_API_KEY`.

## [1.0.0] - 2026-09-18

First version under the stated contract. `EVENT_KINDS`, the ledger event shapes,
the CLI flags, the exit codes and the artefact paths are now things to depend on,
because the VS Code extension and the platform read them and Paper I's figures
are counted from them. Adding an event kind after this is a major bump.

### Added — failure triage

- **`src/triage/`: what kind of red this was.** A run that goes red gets its
  failures classified before anything decides what to do about them. Five
  categories, ported from `defect_analysis/engine/classifier.py`:
  `infrastructure`, `environmental`, `flake`, `real-defect`, `expected-failure`.
- **The port is a mirror, not a rewrite.** Each pattern keeps its Python source
  text and is compiled at load, so divergence between the two implementations is
  a string comparison rather than behaviour nobody noticed changing. The
  algorithm is scored, not first-match: each bank scores as the fraction of its
  patterns that matched, and the precedence order only breaks ties. A
  reimplementation that walked the precedence list would have been a different
  classifier wearing the same category names.
- **Contagion.** `environmental` and `infrastructure` invalidate every other
  result in the run: if the application was not serving, nothing was measured,
  and a `real-defect` verdict elsewhere in that run is not evidence of anything.
  The other three categories say something about one test and nothing about any
  other. This distinction is agentic-qa's, not the service's — a dashboard never
  has to decide what a verdict implies about its neighbours; a loop does.
- **Contagion requires evidence.** A failure over a minute long with no
  recognisable error reaches `infrastructure` on the duration boost alone. That
  is faithful to the Python and harmless there. Here it would write off a whole
  run, so the run-level verdict additionally requires that a pattern actually
  matched. A stopwatch is not grounds for the strongest claim triage can make.
- **Quarantine.** A test triaged `real-defect` may not be edited, and the rule is
  enforced by a check rather than an instruction: the failing test and its exact
  error are recorded, and a later attempt where it no longer fails the same way
  raises `quarantined-test-modified`. "It passes now" and "the assertion was
  relaxed" look identical from inside the run, and only one of them is good news.
- **The suite always runs to completion.** Triage never stops execution; what it
  can stop is the agent's edit-and-rerun loop. Twenty-nine other results cost
  nothing extra to collect and are worth having.
- **New gaps:** `sut-unavailable`, `harness-unusable`, `product-defect-suspected`
  (one per candidate), `quarantined-test-modified`. `suite-not-green` is
  suppressed when triage produced a more specific gap — it restates the exit code
  where the others name the fix.

### Changed — what running the real reporter showed

The unit tests above used Playwright JSON that I wrote by hand. Running the
actual reporter against a deliberately broken suite produced three verdicts and
all three were wrong, for reasons no synthetic fixture would have contained.

- **ANSI colour codes.** Playwright writes assertion diffs coloured, so a real
  `toBe` failure arrives as `Error: \u001b[2mexpect(\u001b[22m...`. The escape
  sequences sit between the words the patterns look for, and the evidence string
  a human reads came out as garbage. Messages and stacks are now stripped before
  matching.

- **The retry boost fired on every failure.** classifier.py nudges toward
  `flake` when `retries > 0`, and its comment says it means "retries WITH A
  SUBSEQUENT PASS HISTORY" — but the code only checks the count. Under
  Playwright, `retries: 1` in the config makes every failing spec report one
  retry regardless: the real report showed `results: failed,failed` on all three
  failures. At +0.25 that boost outscores most pattern banks, so a plain
  `connect ECONNREFUSED` — an outage, the most consequential verdict there is —
  came back classified `flake`. Worse, the count carries the opposite evidence
  to the one claimed: a test retried that failed again is _less_ likely to be a
  flake, and a test that is flaky by Playwright's own definition never reaches
  this code at all, because its spec is `ok: true`. `FailureSignal.flakyHistory`
  now makes the Python's stated condition explicit. **Documented deviation.**

- **The ported banks barely match Playwright.** They were tuned on Defects4J and
  BugsInPy — Java and Python phrasing. Playwright says `Timeout 5000ms exceeded`
  where the ported flake patterns want `timed out after 5000 ms` or `wait for`;
  it says `expect(received).toBe(expected)` where the real-defect bank wants
  `AssertionError`. A textbook flake and a clean assertion failure both scored
  zero. `PW_BANKS` adds Playwright-native patterns as a **separate** bank, scored
  independently with the higher score winning — appending to the ported lists
  would have changed every ported score, since scoring is a fraction of bank
  size, and made the two implementations disagree by arithmetic rather than by
  judgement. **Documented deviation.**

- **Evidence is the failure's own words.** It was the matched pattern fragments,
  which on a real failure read `expect(received). · Object.is equality ·
expect(received).toBe` — three pieces of one sentence, none of them the useful
  part, while the message itself said `Expected: 90` and `Received: 100`. That
  string is what gets quoted into a bug report. Which patterns matched is still
  recorded in `matchedPatterns`, where a machine can find it.

Six regression tests now carry real reporter bytes.

### Fixed — triage ran too late to stop anything

The first implementation put triage inside the verifier. The verifier only runs
when the model declares the goal reached — so on a run where the model keeps
repairing, it never runs at all.

Observed on run `20260918T154354Z-1f5d7538` against a live Juice Shop: 33
inferences, four `pw.run_tests`, fifteen rewrites of one spec, **zero triage
events**. The suite reported `4 passed, 1 failed` identically all four times
while the agent rewrote the spec around the one failure. That is exactly the
scenario triage exists for, and triage was structurally unable to see it. A stop
rule that can only speak after the loop has ended is not a stop rule, and the
claim that this turns a 76-inference run into ~10 was false as shipped.

- Triage now runs **after every cycle**, from the loop, not from the verifier.
- `TriagePayload.reportFingerprint` (contract, additive) — a content hash of the
  execution report. Re-triaging an unchanged report is a no-op, so a per-cycle
  call cannot flood the ledger, inflate `attempt`, or make the quarantine check
  compare a report against itself. The loop therefore needs no knowledge of
  which tool produces a report or when.
- `triageAction()` gives the loop a decision in terms it can act on without
  knowing anything about defects: **stop** when nothing was measured; **stop**
  when every remaining failure is a product defect or a known failure, since the
  only route to green from there is to damage the evidence; otherwise **carry
  on**, with the quarantined tests named in the next context.
- `ScriptedVerifier`'s triage script no longer repeats its last entry — past the
  end it returns `undefined`, mirroring an unchanged report.

On the observed run this would have stopped at the second `pw.run_tests`:
roughly 12 inferences instead of 33, with the failing test named as a defect
candidate instead of rewritten fifteen times.

### Fixed — the execution report was written once and never again

`PwTools` persisted `.aqa-report/playwright.json` only when no file was already
there, guarded with `!existsSync(reportAbs)`. The first run a workspace ever did
froze the file; every run after it left the stale copy in place. In
`examples/sandbox` a report from 14 September saying "5 passed, 0 failed" was
still on disk on 18 September while the live suite reported 4 passed, 1 failed —
so triage read a green report, correctly found no failures, and said nothing,
across three suite runs. The comment above that line claimed the write made the
run's raw evidence "as durable as its conclusions"; it made it permanently wrong.

Now always overwrites: that file is the current call's evidence, and anything
already there belongs to a run that is over.

The failure mode is the dangerous kind — not a crash, but silence that reads as
agreement — so the verifier now catches the whole class. `failures-not-triaged`
fires when the suite reports failing tests and triage classified none, whatever
the reason: missing report, stale report, unreadable report. The verifier is the
only place that sees both the suite's own count and what triage made of it.

### Added — a failure that reproduces is not a flake

`flake` means one thing: it would pass if you ran it again. A failure that comes
back with identical evidence after the agent edited the spec and re-ran has
falsified that claim by the definition of the word. No pattern bank can see
this — every bank reads one message in isolation — and neither can the service,
which classifies one failure at a time with no memory of the previous attempt.
Only the run's own history has it.

`applyRepetition()` re-classifies a repeated `flake` as `real-defect` at LOW
confidence. That is not a claim that the product is broken; it is a claim that
the failure has stopped being the agent's to fix by guessing. Quarantine stops
the rewriting, the failure becomes a defect candidate, and a person decides
whether the product or the test is wrong — the decision that actually needs a
human, with bug filing gated on their answer.

Related, and deliberately NOT "fixed": the real-defect pattern
`to(Be|Equal|Contain|Match)\b` does not match `toBeVisible`, `toBeEnabled` or
the rest of Playwright's waiting-assertion family. Widening it was the obvious
move and would have been wrong — `expect(locator).toBeVisible()` timing out means
either the product never rendered the element or the test is looking for the
wrong one, and no regular expression can tell which. That ambiguity is settled by
repetition, not by a pattern. The boundary now carries a comment saying so, since
it reads like an oversight.

### Measured — run 20260918T161031Z-b0686ec0, live Juice Shop

The first end-to-end run with triage working:

|                      | before triage                   | with triage                           |
| -------------------- | ------------------------------- | ------------------------------------- |
| inferences           | 33                              | **19**                                |
| suite runs           | 4                               | 2                                     |
| rewrites of the spec | 15                              | **1**                                 |
| outcome              | budget spent, nothing concluded | `blocked`, one defect candidate named |

The progression is the designed one, and it happened without being scripted:

1. Suite red: 4 passed, 1 failed on AC-1.
2. Triage #1 — `flake` at 0.167 on `expect(locator).toBeVisible() failed`.
   Ambiguous on sight, so the agent is allowed one repair attempt.
3. The agent investigates the live page with the browser tools and rewrites the
   spec once.
4. Suite still 4/1, but the failure has changed shape, so the report fingerprint
   changes and triage runs again.
5. Triage #2 — `real-defect` at 0.4 on
   `expect(page).not.toHaveURL(...) Expected pattern: not /#\/login/`.
   Quarantined, run stops, candidate reported.

### Added — defect candidates become proposed bugs, on approval only

The rule is the operator's: **any Playwright or environment failure is re-run once; if
it fails again it is real, and the user is asked whether to create a defect; if they say
no, it ends there.**

- **Triage no longer ends a run.** Its first verdict in a run is never acted on: it asks
  for one clean re-run of the suite, unchanged, and forbids editing a spec, selector,
  timeout or config value first — an edit makes the two runs incomparable and destroys
  the only evidence separating a flake from a defect. This replaced an immediate stop on
  `environmental`/`infrastructure`, which decided on the operator's behalf that an
  unreachable application could never be worth filing. That is a judgement about the
  product and it belongs to a person.
- **A failure that survives the retry becomes a proposed Bug.**
  `ado.wit_work_item_write` action `create`, `workItemType` "Bug", classified
  `write_record` → the gate asks. Deny is final: the instructions forbid rewording it,
  retrying it, or opening it as another work item type.
- **New governance capability: `ActionDescriptor.requireArgIn`.** Confines an action to
  named argument values — here `workItemType ∈ {Bug}`. A disallowed value is REFUSED,
  not raised to `ask`: a reviewer approving something the manifest never meant to permit
  is answering the wrong question, and their yes would be indistinguishable from a yes to
  the intended case. `update`, `update_batch` and `add_child` stay unlisted, so the agent
  still cannot edit fields on an existing work item — acceptance criteria remain a
  human's to write.
- **Bugs must say what was RULED OUT.** Not what the agent saw — what it checked that
  would have made this _not_ a defect, and what that check said. Confidence follows from
  that paragraph; no named check means "nothing ruled out" and low confidence.
  Prompted by a real proposal that claimed "Confidence: High that this is a product
  defect" while its own repro steps opened "Enter a REGISTERED user's email" — a
  precondition asserted and never tested. A 200 from the login endpoint makes it a
  defect; a 401 makes it a fixture problem and no bug at all, and the two are
  indistinguishable from outside.

**The unchanged retry is instructed, not enforced — deliberately.** Nothing in the gate
stops the agent editing a spec between the failed run and the retry. Decided against on
2026-09-18: the instruction held on the first real run (`20260918T170400Z-4683360d` made
two `pw.run_tests` calls with no `fs.write_file` between them), and enforcement would
cost a gate rule guarding a case that has not happened. The quarantine check still
catches the specific harm. Revisit if a run is observed editing before its retry.

### Measured — run 20260918T170400Z-4683360d, live Juice Shop, deny path

|                      | this morning | now                                         |
| -------------------- | ------------ | ------------------------------------------- |
| inferences           | 33           | **15**                                      |
| suite runs           | 4            | 2 (one is the mandatory retry)              |
| rewrites of the spec | 15           | **0**                                       |
| test cases           | 0            | 4, and **not** re-created on the second run |

The agent re-ran the suite with nothing edited between the two runs, proposed one bug,
had it denied, and wrote: _"per policy, this is the end of the matter and no further bug
is filed."_ It did not reword it or retry under another type.

### Added — contract

- **`triage` event kind**, with `attempt`, `runLevel`, `verdicts[]`,
  `quarantined[]` and optional `disagreements[]`. Its own kind rather than a
  field on `verify`, because triage runs more than once per run (a flake verdict
  means a retry) and because the quarantine check reads back what an earlier
  attempt recorded. A run from before this version has no `triage` line, which is
  the correct answer to "what did triage decide", not a missing field.
- `Verifier.triage?()` — optional, runs before `verify`, and the loop writes its
  result to the ledger. Verifiers do not write to the ledger; the loop does.
- `aqa replay` renders triage in the timeline and adds a **Defect candidates**
  section, or a **Nothing was measured** section when the run was written off.

### Added — the defect analysis service, as an upgrade

- `DEFECT_ANALYSIS_URL` unset (the default) means triage runs entirely
  in-process and **nothing leaves the machine**. Set, failures are POSTed to the
  service and its verdicts win where it answered.
- The service can never fail a run: a timeout, a non-200, a malformed body or an
  out-of-vocabulary category all fall back to the built-in verdict already in
  hand, and the report says the run's verdicts did not all come from one
  classifier.
- Disagreements between the two are **recorded, not resolved** — they are the
  training signal for the service and the drift alarm for the port, and they are
  the one thing two implementations buy that one does not.
- The URL is read from the environment and only from the environment. An
  endpoint the agent could nominate from a work item or a tool result would be
  an exfiltration path with a helpful name.

### Added — tests

- 48 tests for the triage module: the first unit tests for any defect-side code
  in this project. One of them found a real interaction on the day it was
  written (the duration-boost/contagion collision above).

### Fixed

- A backtick inside a template literal in `src/skills/story-to-tests.ts` broke
  the build. Second occurrence of this exact class.

### Docs

- `docs/DESIGN_triage.md` — the design, including the three questions it closed
  and what changed after the first draft got the algorithm wrong.
- `docs/VERSIONS.md` — what is released where, and the release order.
- `docs/ADOPTION.md` — a data-egress section, since this is the first feature
  that can send anything outside the workspace.

### Added (A10 — prompt caching)

- **Cache breakpoints on the tools block and the system prompt.** Both are
  byte-identical on every cycle of a run and are most of what a cycle sends — a
  fix → run → fix cycle costs roughly 14k tokens, the bulk of it the fixed tool
  schemas. Assembling each cycle from the ledger rather than continuing an
  API-side conversation is what makes a run replayable; re-sending that prefix
  every cycle was the price of the property. Caching removes the price without
  touching the property.
- **Contract, additive and optional:** `InferencePayload.usage.cacheReadTokens`
  and `.cacheCreationTokens`, written only when the provider reports prompt-cache
  accounting. Absent is not zero — a zero says the prefix missed, absent says the
  provider does not report caching — and keeping them off the payload otherwise
  is what leaves the golden fixture unchanged.
- `aqa replay` reports cache reads as a share of input, and omits the clause
  entirely when nothing was cached. Counts, not money: the price per token is
  not this project's to assert, and a run report that quotes a figure it cannot
  derive from its own ledger is the kind of claim the verifier exists to stop.
- A test asserts the tools and system bytes are identical across two cycles.
  The saving depends entirely on that, and a change that reordered tools or
  rewrote the system prompt per cycle would fail no other test — it would just
  quietly stop the cache from hitting.

### Fixed (A10 — a model call had no bound)

- **A stalled model request hung a run indefinitely.** Every other wait here is
  bounded — the step and token budgets, `--approval-timeout`, the adapters'
  command timeouts — but the Anthropic call was issued with no timeout and no
  retry bound, so a connection that stopped responding never returned control to
  the loop. Observed on run `20260915T222657Z-73bb1bab`: the ledger's last event
  is a `context` at 22:44:17 and nothing followed it for 26 minutes.
  `DEFAULT_TRANSPORT` now sets a 5-minute timeout and 2 retries, configurable per
  model via `AnthropicModelOptions.transport`.
- The worse half of that defect was evidential rather than operational. A hung
  request writes no event, so the ledger — the one artefact this project relies
  on to explain a run — recorded only that a cycle had been assembled, and the
  reason for the silence was not in it. A timeout turns silence into a recorded
  failure, which is the property that was actually missing.

**Measured** on run `20260915T222657Z-73bb1bab`, 76 inferences: 75 of them hit the
cache — only the first missed, which is the write — and the cached prefix was
exactly 6,282 tokens every time, confirming the tools and system bytes really
are identical across cycles. Input-token-equivalents fell from 1,654,057 to
1,231,592, a **25.5% reduction**.

The shape of the saving matters more than the total. An early cycle sends 3,445
real tokens against 6,282 cached — **57% cheaper**. A late cycle sends 25,974
against the same 6,282 — **17%**. Caching removed the cost that was constant and
left the cost that scales: the message content, which grows with the run's
history and cannot carry a breakpoint while it is assembled as a single string.
Splitting it so the stable sources sit ahead of the growing history is the next
move, and this run is the evidence for it.

Also observed: a **260-second gap** between two inferences, across a suite run,
and the cache still hit — 4.3 minutes against a five-minute window. It survived,
barely. A slower suite would miss, which makes the one-hour TTL a question with
evidence behind it rather than a guess.

## [0.1.2] — 2026-09-15

### Fixed

- **Documentation claimed the ledger was scrubbed of secrets. It is not, by design.** Five places
  across four documents said credentials were "redacted on the way in" and that a ledger could be
  shared without review. `scrub()` is applied to model input and to stderr, and deliberately **not**
  to ledger observations — tool results are stored verbatim because redacted evidence is not
  evidence, a decision the code has always carried in a comment. The docs now state the real
  position: no prompt text, no PAT, but whatever the tools returned. Found by auditing
  `ARCHITECTURE.md` against the source rather than against memory.

### Added

- `ARCHITECTURE.md` §8b — why tools arrive over MCP at all, why both servers are pinned, why the
  Azure DevOps server forced per-action classification, why the browser server is deliberately
  half-used, and why six adapters are in-process.
- A statement of what the `bdd2pw`, `synthdata` and `tcg` adapters actually are. They carry the
  names of separate projects of the author's and none is a dependency: `bdd2pw` is reimplemented
  here, `synthdata` is invoked as a subprocess, `tcg` is a remote service. Enabling `tcg` sends the
  story and its acceptance criteria to `TCG_URL`, which is a data-egress decision and is now named
  as one in `ADOPTION.md`.
- `FUNCTIONAL.md` — "What provides each capability": both MCP servers with their pinned versions and
  all six adapters with their real tool names.
- README — "What it is built on", so the runtime's actual composition is visible without opening
  `TECHNICAL.md`.
- A VS Code extension under `extension/`, versioned and released separately. It answers approvals
  through the existing `--approval file` contract and renders the ledger as a browsable tree. Not
  part of this package: `files` is an allow-list and does not include it.

## [0.1.1] — 2026-09-14

### Fixed (found by the pre-publish tarball check)

- `aqa --version` reported `0.1.0-dev.0`. The version was a string literal in `src/cli.ts`, so
  `npm version` bumped `package.json` and left the CLI reporting the last value anyone typed. It is
  now read from `package.json` at runtime, and a test asserts the two are equal. The test that
  should have caught this matched `/0\.1\.0/`, which `0.1.0-dev.0` satisfies — a substring assertion
  on a version number is not an assertion. Found by installing the tarball into a clean directory,
  which is the only step that exercises the package as a user receives it.
- The `files` allow-list shipped `docs/` wholesale, putting eleven internal `HANDOFF_*.md` notes and
  a 272 kB observed-tool dump into the tarball — more than half its size. The seven user-facing docs
  are now listed individually, so a working note added to `docs/` cannot silently join a release.

### Added

- `docs/ADOPTION.md` — what a team has to change before this is useful, who does it, and in what
  order.

## [0.1.0] — 2026-09-14

First public release. One skill — `story-to-tests` — working end to end against a live Azure DevOps
project and a real application, with the governance gate, ledger, replay and verifier behind it.

Packaging: `publishConfig.access: public` stated explicitly, documentation shipped in the tarball,
and `prepublishOnly` now runs lint as well as typecheck, tests and build.

Everything below is the development history that produced it.

### Added (A0 — scaffold)

- Package scaffold: `@vijaypjavvadi/agentic-qa`, TypeScript strict, tsup (ESM+CJS+d.ts), vitest,
  ESLint flat config, Prettier, MIT, CITATION.cff, SECRETS-CHECKLIST.md, CI matrix (node 18/20 ×
  ubuntu/windows).

### Added (A1 — types, ledger, replay, fixture)

- `src/types.ts`: contract types — 11 event kinds, 5 policy classes, decisions, run status and exit
  codes, config schema, `Skill` and `Verifier` interfaces.
- `src/ledger/ledger.ts`: append-only JSONL `Ledger` (flush per event, resume-safe numbering),
  strict parser with line-numbered `LedgerFormatError`, monotonic/same-run checks.
- `src/ledger/replay.ts`: `renderLine` (stable one-liners for the platform run page),
  `computeStats`, `renderMarkdown`.
- `src/cli.ts`: `aqa replay <path> [--out]`, `--version`, `--help`; `aqa run` stubbed until A2.
- `examples/fixture-ledger/`: 34-event synthetic story→tests→Test Plans run covering every kind,
  `make-fixture.mjs` generator, `emit.mjs` streamer with `--approval file` wait for the platform
  track, README.
- Tests: 27 (ledger, parser, replay, CLI).

### Added (A2 — loop with scripted model and stub tools)

- `src/runtime/loop.ts`: plan → act → observe → verify cycle with stop rules (done / blocked /
  refused-fed-back / budget / error), step and token budgets, one batched approval per cycle,
  refused and denied calls fed back to the model as history, `summary.md` written at `end`.
- Interfaces + test doubles: `ModelClient`/`ScriptedModel`, `ToolClient`/`StubTools`,
  `Approver`/`ScriptedApprover`, `Verifier`/`ScriptedVerifier`, `Clock`/`SteppingClock`,
  `ContextBuilder`/`BasicContextBuilder` (hashes + token estimates only).
- `src/governance/policy.ts`: `Gate` interface and `TableGate` (class from the tool manifest,
  decision from the policy table; unknown or non-allow-listed tools are destructive → refuse).
  Scope checks and argument inspection arrive in A3.
- Fixture is now GENERATED by the loop (`examples/fixture-ledger/scenario.ts`,
  `npm run fixture:make`); the golden test asserts byte equality and CI fails on drift.
  Fixture grew from 34 to 42 events (one `context` event per cycle; one `policy` event per call).
- Tests: 41.

### Added (A3 — gate hardening, approvers, scrub)

- `ScopedGate` (design §7): class raised for destructive tool names and protected branches
  (`main`, `master`, `release`, `production`, `prod`); scope allow-list checks on work item, repo,
  test plan and branch arguments declared via `ToolDescriptor.scopeArgs` (exact / numeric range /
  glob; `"*"` only in sandbox mode); out-of-scope → refuse regardless of the policy table.
- `TerminalApprover` (`--approval terminal`, default No) and `FileApprover` (`--approval file`:
  writes `approvals/<id>.json` with `decision:null`, polls, 30-minute timeout → denied by
  "timeout"). Both injectable for tests.
- `scrub()` local redaction rules (Anthropic/OpenAI/AWS/GitHub keys, bearer tokens, basic-auth
  URLs, PAT/password assignments, ADO PAT shapes, email, IPv4, SSN, card) and `mask()` for logs.
- Fixture regenerated: scenario now uses `ScopedGate`; reasons carry scope notes
  (e.g. "read-only; work item 1 in scope"). Still 42 events, no shape change.
- Tests: 85.

### Added (A4 — real MCP client, config, discovery)

- `src/config.ts`: `loadAgentConfig` (JSON or YAML `ai-quality.config.yaml`, PLAN §0 schema,
  defaults + clear `ConfigError`s), `loadDotEnv` (never overrides existing env), `readRuntimeEnv`
  (ANTHROPIC_API_KEY, AZURE_DEVOPS_ORG_URL/PAT/PROJECT, AQA_MODEL, AQA_SANDBOX, TCG_URL,
  AI_GOVERNANCE_URL, SYNTHDATA_CMD).
- `src/mcp/client.ts`: `McpToolClient` over `@modelcontextprotocol/sdk` (stdio transport, one
  session per server, lazy connect, `listTools` → qualified `ToolDescriptor`s classified via the
  manifest, `callTool` → normalised `{ok,result,artefacts}`, errors never throw), `CompositeTools`
  to merge MCP servers with in-process adapters. SDK imported lazily so tests need no network.
- `src/mcp/manifest.ts`: governance manifest (qualified tool → policy class + scopeArgs). Unknown
  tools are `destructive` → refused. Only `fs.*` is filled in; `ado.*`/`playwright.*` are added in
  A5 from `docs/tools-observed.md`, not from memory.
- `src/mcp/servers.ts`: specs for Microsoft's `@azure-devops/mcp` (PAT via env, never argv) and
  `@playwright/mcp --headless`; versions from `AQA_ADO_MCP_VERSION` / `AQA_PLAYWRIGHT_MCP_VERSION`
  or `latest` until pinned after discovery. `npx.cmd` on Windows.
- `src/mcp/adapters/fs.ts`: workspace-bounded `fs.read_file` / `fs.list_dir` / `fs.write_file`
  (path-escape refused).
- `aqa discover [--servers ado,playwright,fs] [--out docs/tools-observed.md] [--env .env]
[--workspace .]`: connects, lists tools, writes a Markdown + JSON report of real names, schemas
  and classification status, closes servers.
- `aqa run "<request>" --config <file> --dry-run`: loads config + env, connects, prints each tool
  as `class → decision`, makes no model or tool calls. Non-dry-run exits 1 until A7.
- `examples/ai-quality.config.yaml`: the sandbox config (work item 1, `agent/*` branches).
- Dependencies: `@modelcontextprotocol/sdk`, `yaml`.
- Tests: 113.

### Added (A5 — per-action governance, adapters)

- **Per-action classification.** Microsoft's Azure DevOps MCP server multiplexes operations behind
  an `action` argument and mixes reads with writes under one tool name (`wit_backlog` does `list`
  and `reorder`; `wit_work_item_link_write` does `link` and `unlink`). `ToolDescriptor` gained
  `actionArg` + `actions`, `ManifestEntry` the same, and `resolveAction()` resolves a call to one
  operation before the gate classifies it. An action absent from the manifest is refused exactly
  like an unknown tool; a missing `action` argument is refused rather than guessed.
- `DEFAULT_MANIFEST` filled in from `docs/tools-observed.json` (67 tools, 2026-09-12): 13 Azure
  DevOps read actions/tools, 6 write_record actions (test case / suite / plan create, add cases,
  update steps, work item comment), 1 write_branch tool, 6 observational Playwright tools. Every
  name is checked against the recorded schemas by a test — nothing is admitted from memory.
- Gate: destructive-by-name now also inspects the ACTION name, and `unlink` / `remove` joined the
  destructive patterns. Scope arguments may be lists (`ids: [1,2]`) and every element must be in
  scope.
- In-process adapters: `bdd2pw` (Gherkin → Playwright spec skeleton; `Scenario Outline` rows
  expanded; every generated test is `fixme` so an unimplemented skeleton can never report a pass),
  `pw` (runs the suite, parses the JSON reporter, `green` requires zero failed AND zero skipped),
  `tcg` (POSTs to `TCG_URL`, which is the full endpoint), `synthdata` (runs `SYNTHDATA_CMD` with no
  shell). All external I/O is injected, so the suite spawns nothing and makes no requests.
- CLI: `--servers` learned `bdd2pw`, `pw`, `tcg`, `synthdata` (the last two opt-in, requiring
  `TCG_URL` / `SYNTHDATA_CMD`); default is now `ado,playwright,fs,bdd2pw,pw`. `run --dry-run`
  prints one line per classified action with the argument each still needs.
- `examples/sandbox/features/login.feature` — AB#1's four acceptance criteria as a feature file,
  for exercising bdd2pw and pw without touching Azure DevOps.
- Pinned `@azure-devops/mcp@2.10.0` and `@playwright/mcp@0.0.80` (the versions discovery recorded).
- Tests: 144.

### Added (A6 — skill, verifier, context ordering)

- `src/verify/evidence.ts`: reads the ledger into `CallRecord`s by pairing `call` with
  `observation` events. A call with no observation (refused, denied, or cut short) never appears,
  so a refused write can never be mistaken for a completed one.
- `src/verify/story-to-tests.ts`: `StoryToTestsVerifier` decides "done" from six observed facts —
  story read, spec file present on disk, suite run green (zero failed AND zero skipped), cases
  created, every case carrying `testsWorkItemId`, cases in a suite. Each failure is a `Gap` whose
  `evidence` records what WAS seen, distinguishing not-attempted from attempted-and-failed.
  `minCases`, `requireGreenSuite` and `requireSuiteMembership` are configurable.
  `parseWorkItemRef()` pulls "AB#1" / "#1" / "work item 1" out of a request.
- `src/skills/story-to-tests.ts`: the slice-1 skill — instructions (goal, the verifier's checks
  stated as not the model's to decide, method, the `action` calling convention, working rules),
  the 14 tools it may see, and the source tools. Tests assert the instructions name only actions
  the manifest admits and only tools it classifies, so skill and governance cannot drift apart.
- `src/runtime/context.ts`: `OrderedContextBuilder` (design §6) — primary sources ordered ahead of
  step history and trimmed last, newest steps kept when over cap, tool schemas never trimmed, and
  gate feedback never trimmed at any size (dropping it makes the model re-propose refused calls
  until the budget dies). Now the loop's default; `BasicContextBuilder` remains for tests.
- Contract, additive only: `ContextPayload.sections[].dropped` and `ContextPayload.droppedItems`
  (optional, present only when trimming happened); `Skill.sourceTools` (optional). The `context`
  event now reports a `sources` section alongside `history` — the fixture shows sources growing to
  a plateau while history grows, which is the shape the run page should render.
- Fixture regenerated (still 42 events) with `sourceTools` declared.
- Tests: 177.

### Added (A7 — Anthropic model adapter, live runs)

- `src/runtime/anthropic.ts`: `AnthropicModel` over the Messages API. Tool descriptors become
  tool-use definitions; the qualified name `ado.wit_work_item` is mapped to `ado__wit_work_item`
  because the API only accepts `^[a-zA-Z0-9_-]{1,128}$`, and mapped back on the way in, so the
  ledger keeps the qualified name. Each tool's description states its governance class and, for
  multiplexed tools, exactly which `action` values are permitted — the model learns the boundary
  from the tool definition instead of by being refused. A tool name the model invents is dropped
  with a warning rather than passed to the gate.
- `RUNTIME_SYSTEM`: the runtime's own instructions (what a cycle is, what the gate does to a call,
  that the verifier decides done), sent ahead of the skill's. The adapter deliberately does NOT
  keep an API-side conversation with tool_result turns: every cycle is a fresh request assembled
  from the ledger, which is what keeps a run replayable.
- `scrub()` is applied to the system prompt and every message before it leaves the process, and to
  adapter warnings on stderr.
- `aqa run` without `--dry-run` now runs: `--work-item` (or "AB#1" parsed from the request), scope
  checked before a token is spent (out-of-scope exits 3), ledger under `--ledger`, `--approval
terminal|file`, and the loop's status as the exit code. `ToolingDeps.buildModel` injects a model
  for tests.
- Contract, additive: `InferencePayload.note` records the model's own words when it declares the
  goal reached, so the ledger shows the claim beside the verifier's verdict.
- Dependency: `@anthropic-ai/sdk` (lazy-imported; the suite never loads it).
- Fixture regenerated (42 events; context sections now mark sources, inference records the note).
- Tests: 196.

### Added (A8 part 1 — URL scope, browser tools)

- **Contract change (PLAN §0.3):** `agent.scope.urls` — where the agent may point a browser. An
  entry may be an origin (allowing every path under it), a path prefix, or a glob; `"*"` only in
  sandbox mode. Empty means the agent may not browse at all. Existing configs must add the key.
- `matchesUrl()` matches on the parsed origin plus path, so a differing scheme, host or port is out
  of scope and a userinfo prefix (`http://localhost:3100@attacker.example`) cannot sneak through a string
  test. `ScopeArgs.url` carries the argument name; `ScopedGate` checks it before the class table.
- Playwright browser tools classified — **exploration only**. `browser_navigate` (scope-checked),
  `browser_navigate_back`, `browser_snapshot`, `browser_find`, `browser_wait_for`,
  `browser_take_screenshot` and the console/network readers are admitted. Everything that OPERATES
  the page — click, type, fill_form, press_key, select_option, hover, drag, drop, file_upload,
  handle_dialog — stays unclassified, so the only thing that ever interacts with the application
  under test is the suite the agent writes. `browser_evaluate` and `browser_run_code_unsafe` are
  never classified.
- `playwrightServer()` now passes `--allowed-origins` (derived from `agent.scope.urls`) and
  `--isolated`. Microsoft states this flag "does not serve as a security boundary and does not
  affect redirects", so it is a second layer under the gate, not the control. Documented as such.
- The skill may now explore an SPA: `browser_navigate`/`snapshot`/`find`/`screenshot`/
  `console_messages` added, `browser_snapshot` declared a primary source (an SPA's selectors live in
  the DOM, not on disk), and the instructions tell the model to take expected behaviour from the
  acceptance criteria rather than by trying it in the browser.
- Known limitation, stated in code and docs: only navigation carries a URL, so a link the agent
  follows or a redirect is not re-checked by the gate.
- Fixture regenerated: adding `urls` to the scope changes the config hash recorded in the `request`
  event. Still 42 events, no shape change.
- Tests: 209.

### Added (A8 part 2 — first live runs against Azure DevOps and Juice Shop)

Everything here comes from defects observed in real runs, not from review. The ledger of each
failing run is what diagnosed it; the run ids are cited so the evidence can be re-read.

- **Authorization failures are terminal** (`src/runtime/denials.ts`). A call can fail because the
  arguments were wrong — retry — or because the environment will not perform that operation for
  this identity at all, which no argument list fixes. `authorizationFailure()` recognises the
  second kind from a narrow set of phrases; `operationKey()` identifies the operation (tool plus
  multiplexed `action`, so `testplan#list_plans` staying open does not depend on
  `testplan_test_plan_write#create`). The loop closes a refused operation for the rest of the run,
  refuses it **before** the approval batch is assembled, and tells the model plainly that
  retrying cannot help. Observed in run `20260914T015933Z-4a2806d0`: Azure DevOps answered "You
  are not authorized to access this API" four times; the model varied `iteration` and `areaPath`
  between attempts, so the exact-argument repeat memo never fired and the reviewer was asked to
  approve the same dead write three more times.
- **Contract change (PLAN §0.3):** `agent.capabilities` — what the environment CAN do, as distinct
  from what the agent is allowed to do (`policy`) or where it may act (`scope`). One key so far,
  `test_plans` (default `true`). Creating a test _case_ is an ordinary work-item write and needs
  only Basic access; creating a test _plan_ or _suite_ goes through the Test Plans service, which
  needs the Test Plans access level — a paid extension. With `test_plans: false` the plan and
  suite tools are removed from the skill's view, the instructions drop the suite step and say why,
  and the verifier stops requiring suite membership.
- **Contract, additive:** `VerifyPayload.limitations` — checks the verifier did not make, and why.
  A run can be done without being complete, and the difference belongs in the ledger rather than in
  a footnote. `aqa replay` renders them under "Checks not made".
- `ServerSpec.defaultArgs`, merged before gating so the ledger and the policy record the arguments
  actually sent. Fixes "Client does not support form elicitation": the Azure DevOps server asks the
  client for `project` when it is missing, and this client cannot answer.
- No-progress stop rule (`MAX_STALE_CYCLES = 3`): a cycle whose calls were all made before is fed
  back once, then the run ends as blocked. Observed: the same two files read 29 times. A
  successful call that produced artefacts, or that is not a read, clears the memo — re-running the
  suite after editing a spec is the same call with a different meaning, and refusing it stranded
  the agent (observed: the model rewrote the spec 13 times working around the rule).
- The model's own notes are fed back cycle to cycle (`NOTE_WINDOW = 4`). Each cycle is assembled
  from the ledger rather than from an API-side conversation, which is what makes a run replayable —
  but without its own notes the model receives identical input and makes an identical decision.
- Context windows split by role: `SOURCE_CHARS = 16_000` for primary sources, `STEP_CHARS = 2_000`
  for step results. A flat 400-character cap had been starving the agent of the acceptance criteria
  it had just read, so it read the work item again, forever.
- `spawnable()`: on Windows a `.cmd`/`.bat` is run through `ComSpec`, since Node refuses to spawn
  one directly (`EINVAL`).
- Azure DevOps auth: `--authentication envvar` with the PAT in `ADO_MCP_AUTH_TOKEN`, passed through
  the child process environment and never argv. The server's default is interactive browser OAuth,
  which opened a browser window mid-run.
- The skill names the credential variables exactly (`AQA_APP_USER`, `AQA_APP_PASS`) and forbids
  falling back to credentials the model happens to know for the application — observed: it invented
  `AQA_USER_EMAIL`, then signed in as the Juice Shop administrator.
- Budgets raised to 60 steps / 1,500,000 tokens; a fix → run → fix cycle costs roughly 14k tokens,
  most of it the fixed tool schemas.
- Fixture regenerated: `agent.capabilities` changes the config hash in the `request` event. Still
  42 events, no shape change.

### Fixed (A8c — the verifier could never pass on a real ledger)

- **`completedCalls()` now returns the server-qualified tool name.** A `call` event stores `server`
  and `toolName` separately, with the tool name bare (`wit_work_item`); the verifier compared it
  against the qualified spelling everything else uses (`ado.wit_work_item`), matched nothing, and
  reported every check as "never attempted". Observed in run `20260914T032555Z-366ff951`: the story
  was read, the suite ran 5/0/0 green, four cases were created — and the verifier answered
  `story-not-read, suite-not-run, no-test-cases`. An already-qualified name is left alone, so a
  ledger from an older build still reads.
- **The unit fixtures had encoded the wrong shape**, writing the qualified name into a `call` event
  the loop would have written bare. That is why 223 tests were green while the verifier could not
  pass a single check against a real run. The fixture builder now writes what the loop writes.
- **Added an end-to-end test** that runs the real loop and hands its ledger to the real verifier.
  Every other fixture in the suite encodes an assumption about the event shape; this one encodes
  none, and is the test that would have caught this.

### Changed (A8d — the verifier checks state, not effort)

Three findings from the first `done` run (`20260914T034436Z-a69f71a5`), all the same mistake wearing
different clothes: a check that asks "did this run DO the thing" rather than "is the thing TRUE".

- **Check 2 accepts a spec that already exists.** It required an artefact recorded in this run's
  ledger, so a run that found a correct spec in the workspace and simply executed it was told "no
  spec written" and had to rewrite the file to pass. It now counts any spec path the run named —
  written, generated or merely read — that is present on disk. A path named but absent is still a
  gap.
- **Check 4 counts cases the story already had.** It required creation, which is precisely why three
  consecutive runs each filed a fresh set of test cases against AB#1. It now counts cases created
  this run plus those already linked by a `Microsoft.VSTS.Common.TestedBy` relation.
- **New check 4b: it looked before it wrote.** Whether a criterion is already covered is a semantic
  judgement — the create tool exposes no tag and no automated-test-name field to key on, and the
  model rewords every title between runs — so the model decides it and code insists only that the
  existing cases were read first (`wit_work_item get` with `expand: "Relations"`). Creating without
  looking is now a gap.
- The skill reads the story with `expand: "Relations"`, reads any linked cases before writing, and
  is told to create only what is missing, `update_steps` what is stale, and leave the rest alone —
  with "a run that creates nothing is a successful run" stated, because the previous instructions
  implied the opposite.

### Fixed (A8d)

- **Azure DevOps results are fenced text, not objects.** Every ADO result reaches the ledger wrapped
  in the untrusted-content fence that keeps the model from reading it as instruction; `asRecord` saw
  a string and returned undefined, so `createdCaseIds` reported nothing on runs that had created
  five cases. `unfence`/`payloadOf` now parse the body, and `testedByIds` reads a story's tested-by
  links out of it.

### Changed (A8d, continued — the grain of a test case is stated)

- One test case per acceptance criterion, whatever number of Playwright tests that criterion
  needs. AB#1 produced **five** cases on one run and **four** on the next, from the same four
  criteria, because nothing said which unit a case represents: the agent split "empty fields show
  validation messages" into two cases one time and kept it as one the next. A traceability link
  whose granularity changes run to run is not a traceability link. The skill now fixes the case
  grain at the criterion, fixes the test grain at the behaviour, and says explicitly that the two
  counts may differ.

### Added (A8e — the run reports itself from the ledger)

- **`aqa.run_summary`** (`src/mcp/adapters/summary.ts`), a new in-process adapter classed `read`.
  It counts the suite result, the cases created and the cases the story already had, the spec files
  written, and anything the environment prevented — all from the ledger — and returns the markdown
  to post. The skill now calls it and posts the text verbatim.

  This closes the one place where the design's own rule did not hold. Everywhere else the model
  proposes and code decides; the comment written back to the story was the model narrating its own
  work — "5 passed", "no duplicates were introduced" — with nothing checking it. It was accurate
  both times we looked. It was still a claim standing where evidence belongs, and it could drift
  from `aqa replay` without anyone noticing. The agent may still add its own judgement around the
  block, clearly marked as its own; it no longer restates the figures, because it no longer has to.

- **The test naming convention is stated**: a test is named for the criterion it covers, suffixed
  `a`, `b`, `c` when a criterion needs several (`AC-3a`, `AC-3b`); the case keeps the bare id. The
  model invented this convention on one run and might not have repeated it. It has to hold in both
  directions, because stripping the suffix off a failing JUnit test name is how the regression
  pipeline will map a failure back to a requirement.

### Changed (A8e)

- **The Playwright JSON report is kept**, written to `.aqa-report/playwright.json` in the workspace
  and recorded as an artefact. The reporter writes to stdout, which was parsed into a flat summary
  and then discarded — so per-test durations, retries and error stacks, exactly what failure triage
  needs, were never persisted at all. Best-effort: a workspace that cannot be written still returns
  a usable summary.

### Added (A9 — the file-approval contract)

- **`--approval-timeout <seconds>`** on `aqa run`. Contract addition, optional, default 1800. With
  `--approval file` nobody is at a keyboard, and silence past the timeout becomes
  `{ decision: "denied", by: "timeout" }` so an unattended run cannot sit forever holding a browser
  and two MCP servers open. A joint smoke or a CI run wants seconds, not half an hour.
- **Four tests covering the platform's path end to end** — the loop asks, the ledger announces, a
  simulated platform answers by writing the file, the run carries on. They pin the parts the other
  track depends on: approve → `done` with the approver recorded, deny → `blocked` with the call
  never made, silence → `blocked` by `timeout`, and the request file carrying the whole batch.
- **Documented the ordering race**: `approval_requested` is appended to the ledger _before_ the
  approver writes `approvals/<id>.json`, so a platform that stats the file the instant it sees the
  event will sometimes find nothing. "Not there yet" means still arriving. There is a test for the
  ordering, because this is the kind of race that appears once in fifty runs and gets blamed on
  something else.
- `docs/HANDOFF_A9_2026-09-14.md`: the full contract, the four things to get right, the status/exit
  table, and the smoke script.
