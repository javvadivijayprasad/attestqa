# Using attestqa

This guide takes you from nothing installed to a story whose tests are written, run and checked, and
then shows you how to read what happened. It covers the command line (`aqa`) and the VS Code
extension, and both Jira and Azure DevOps.

What attestqa does, in one paragraph: you point it at a user story. It reads the story, its epic,
its sub-tasks, comments and open bugs, and proposes a **test design** — one line per test, saying
what kind of test it is and what it must observe. **You approve the design.** It then writes
ordinary Playwright tests into a folder you own, runs them, triages any failures and repairs broken
locators. Throughout, a governance layer refuses — in code — any change that would make a failing
test pass by weakening it, and every step is written to a ledger you can replay. The tests it leaves
behind run with plain `npx playwright test`, with attestqa uninstalled.

For how it works inside, see [ENGINE_MAP.md](ENGINE_MAP.md) and
[ARCHITECTURE.md](ARCHITECTURE.md). For the contracts (event shapes, exit codes, config schema), see
[TECHNICAL.md](TECHNICAL.md).

---

## 1. Before you start

| You need                                      | Why                                                                                                                         |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Node.js 20 or later                           | the runtime                                                                                                                 |
| A Playwright project for the site under test  | where the tests are written; `npx playwright test` must work in it                                                          |
| A model credential                            | Whatever route your company uses: Claude through its gateway (as Claude Code is set up), an Anthropic key, Azure OpenAI, or an OpenAI-compatible gateway |
| Jira **or** Azure DevOps access               | to read stories; Jira: email + API token (Cloud) or a PAT (Data Center). Azure DevOps: a PAT with Work Items (read & write) |
| The application, running                      | attestqa opens the real pages to find what is on them                                                                       |
| A disposable test account in that application | never a real user, never an admin                                                                                           |
| VS Code 1.85 or later (optional)              | for the extension                                                                                                           |

If you have no Playwright project yet, create one first (`npm init playwright@latest`). attestqa
writes tests into an existing framework; it does not create one for you.

## 2. Install

```bash
npm install -g attestqa
aqa --version
```

For VS Code, install **attestqa** from the Marketplace (publisher `vijaypjavvadi`), or run
`code --install-extension vijaypjavvadi.attestqa-vscode`. The extension drives the `aqa` you just
installed; it does not bundle its own copy. See [section 9](#9-in-vs-code).

---

## 3. Set up a project

Do this once per application under test. Five steps.

**In a web page (3.1.0):** in the project folder, run `aqa serve`. With no config in the folder yet
the page opens on **Set up**: the tracker, the model, the application and its test account, each
with a button that tests the connection, then one button that writes the files. See section 8.

**In the terminal:** in the Playwright project folder, run

```
aqa init
```

It asks four things — Jira or Azure DevOps, which stories the agent may work on (a Jira project
key such as `SHOP`, or an Azure DevOps id range such as `100-199`), where the application runs, and
which model route your company uses, Copilot included (see "Which model" in 3.2) —
then writes `ai-quality.config.yaml`, a `.env` with empty credential lines to fill in, and
`.gitignore` lines so neither `.env` nor the run records reach git. It never overwrites `.env`, and
keeps an existing config unless you add `--force`. Without a terminal, give the answers as flags:
`aqa init --tracker jira --scope SHOP --url http://localhost:3000`. In VS Code the same is
**attestqa: Set up this folder**. Then fill in `.env` and go to 3.4. The sections below explain each
file, for when you want to change what `aqa init` wrote.

### 3.1 The Playwright project

attestqa writes into this folder and nowhere else (it is the `--workspace`). Its
`playwright.config.ts` should read the address and the test login from the environment, so that no
URL or password ever ends up in a test file:

```ts
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  retries: 0, // a flaky pass is worse than a failure: green is treated as evidence
  use: { baseURL: process.env.AQA_APP_URL },
});
```

Keep `retries: 0`. Add `test-results/`, `playwright-report/`, `.aqa-report/` and `.bdd2pw/` to the
project's `.gitignore`.

If your application shows a cookie banner or a welcome pop-up on first visit, dismiss it with a
`storageState` file in the config rather than in each test (see `TestRunApplication/juice-shop` in
the repository for a worked example).

### 3.2 `.env` — credentials

Create `.env` next to where you run `aqa` (`.env.example` lists every name). It is git-ignored;
never commit it and never paste its values anywhere.

```ini
# The model (one of these, matching agent.model in the config — see "Which model" below)
ANTHROPIC_API_KEY=...
# or, for Claude through your company's gateway (the same two values Claude Code uses):
# ANTHROPIC_BASE_URL=https://llm-gateway.your-company.internal
# ANTHROPIC_AUTH_TOKEN=...

# Jira Cloud
JIRA_BASE_URL=https://your-site.atlassian.net
JIRA_EMAIL=you@company.com
JIRA_API_TOKEN=...
# Jira Data Center instead: JIRA_PAT=...

# Azure DevOps (if you use it instead of, or as well as, Jira)
AZURE_DEVOPS_ORG_URL=https://dev.azure.com/your-org
AZURE_DEVOPS_PROJECT=your-project
AZURE_DEVOPS_PAT=...

# The application under test — read by playwright.config.ts, never by a test
AQA_APP_URL=http://localhost:3100
AQA_APP_USER=test-user@example.com
AQA_APP_PASS=...
```

A variable already set in your shell wins over `.env`. If authentication fails and `.env` looks
right, look for a stale `ANTHROPIC_API_KEY` in your environment — the startup line says which source
each key came from.

#### Which model — your company's route

Most companies do not hand out personal Anthropic keys. Use the route your company already has:

- **Claude through the company gateway.** If Claude Code works on your machine through your
  company's LLM gateway, attestqa uses the same two settings: `ANTHROPIC_BASE_URL` (the gateway)
  and `ANTHROPIC_AUTH_TOKEN` (your gateway credential). When they are already in your environment
  there is nothing to add; otherwise put them in `.env`. The config keeps `model: <name>`, using the
  model name your gateway accepts. Gateways in front of Amazon Bedrock, Google Vertex or Microsoft
  Foundry work the same way, as long as they offer Claude's own API format (as they must for
  Claude Code). The run's first line shows the gateway address and which variable the credential
  came from — never the credential.
- **An Anthropic API key:** `ANTHROPIC_API_KEY`.
- **An OpenAI API key:** `provider: openai` with the model's name in the config
  (`aqa init --model openai --model-name <name>` writes it), and `OPENAI_API_KEY` in `.env`.
- **Azure OpenAI** or **another OpenAI-compatible gateway:** a `provider` block in the config, with
  the endpoint and model or deployment name (`aqa init` writes it), and the key in `.env`
  (`AZURE_OPENAI_API_KEY`, `AQA_GATEWAY_API_KEY`).
- **Amazon Bedrock, directly** (no gateway in front): `npm i @attestqa/provider-bedrock`, then set
  `provider: bedrock` with the Bedrock model id as the name (for example
  `anthropic.claude-3-5-sonnet-20241022-v2:0`). Requests are signed with your AWS credentials from
  the standard chain — `aws sso login`, an `AWS_PROFILE`, or an instance/task role — so attestqa
  stores no API key; set `AWS_REGION` for the region.
- **Company sign-in — a short-lived token, no stored key.** On an Azure OpenAI, OpenAI-compatible or
  gateway endpoint that accepts a bearer token, add `auth: entra` (`npm i @attestqa/auth-azure`,
  sign in with `az login`) or `auth: aws-sso` (`npm i @attestqa/auth-aws`, `aws sso login`).
  attestqa fetches a fresh token for each request instead of holding a key; the run's first line
  shows who you signed in as, never the token. attestqa loads the matching package by the `provider`
  or `auth` name, so there is nothing else to wire.

- **GitHub Copilot, in VS Code.** VS Code lends a person's Copilot models to extensions (after a
  one-time consent prompt), so the attestqa extension can run a story on your Copilot plan: choose
  **GitHub Copilot** in **attestqa: Set up this folder** and pick a model, then use **attestqa: Run
  story…**. The config says `provider: vscode-copilot`; `.env` needs nothing for the model. For the
  length of each run the extension relays the engine's model calls to Copilot through a private
  address on your machine, guarded by a token made for that run. Every rule, approval and record is
  the engine's, exactly as with any other model. Three things differ: usage counts against your
  Copilot plan; Copilot reports no token counts, so the run record's token figures are estimates
  (marked `estimated`); and it works only from VS Code — a terminal or CI run on Copilot stops at
  once and says so, because VS Code gives other programs no supported access to Copilot.

**Generated values for form fields (optional).** When a story has a field with stated limits (a
required field, a maximum length, a range, an allowed set), attestqa can take the boundary and
invalid values from a generator instead of leaving the model to choose them. Install
[synthdata](https://www.npmjs.com/package/@vijaypjavvadi/synthdata) in the project, add
`SYNTHDATA_CLI=npx synthdata` to `.env`, and add `synthdata` to `--servers`. The agent then states
the field's rules, asks for the valid boundaries and for invalid rows, shows those values in the
design you approve, and writes them as one Scenario Outline with an Examples table. No model is
called for this and the same seed always gives the same rows; the schema and the CSV are kept in the
workspace beside the tests. It is off unless you set it. (`SYNTHDATA_CMD` is a different setting:
your project's own data generator, used for a unique datum per test.)

**Seed data for the application (optional).** Tests often need data that is already in the
application: customers, their orders. `aqa seed` makes it from your database schema, with the same
generator and the same `SYNTHDATA_CLI` setting:

```bash
aqa seed --schema db/schema.sql --workspace ./my-playwright-project --rows 50 --format csv,postgres
```

It reads the `CREATE TABLE` statements, writes rows for every table (foreign keys point at rows that
exist, `CHECK` ranges and allowed sets are respected) into `seed-data/` in the workspace, and records
what it made in `seed-data/seed.json`. No model is called, and the same `--seed` gives the same rows.

| Option | Meaning |
| --- | --- |
| `--schema` | The schema file. Required. It may live outside the workspace; a copy is kept beside the data. |
| `--out` | Folder for the data, inside the workspace. Default `seed-data`. |
| `--rows` | Rows per table. Default 50. |
| `--seed` | The seed number. Default 42. |
| `--profile` | `functional` (ordinary valid data, the default), `edge` (valid data at the limits), `volume`. |
| `--format` | Any of `csv` (one file per table, the default), `sql` (INSERT statements only), `postgres` and `mysql` (a script that creates the tables and inserts the rows), `sqlite` (a database file). |
| `--force` | Write into a folder that already holds files `aqa seed` did not make. |

`aqa seed` only writes files. Loading them into the application or its database is a step of your
project (a script, a fixture, your CI), so attestqa never holds a database password. It is not part
of `aqa run`, and nothing happens until you run the command yourself. Two kinds of rule are not read
by synthdata 1.4.0 — a rule on the length of a text, and a range written as two comparisons instead
of `BETWEEN` — and when the schema has one, the command names it so you can check those rows.

**An index of your project's documents (optional, 2.4.0).** A story often names a rule without
its value: "a phone number shorter than the allowed length is refused". When the value is in a
document of yours — a specification, a list of validation rules — you can name the folder in
the config and build a search index of it:

```yaml
agent:
  knowledge:
    paths: ["docs/requirements"] # folders or files, inside the workspace
```

```bash
aqa index --config ai-quality.config.yaml --workspace ./my-playwright-project
```

It reads Markdown (`.md`, `.markdown`) and plain text (`.txt`), cuts each file into passages at
its headings, and writes the index to `.aqa/knowledge/`. No model is called and nothing leaves
your machine. It prints the files it indexed and any it left out, with the reason.

- **Run it again when the documents change.** The index is never rebuilt by itself, so what a
  run was told always has a record.
- **Never indexed:** run reports and anything else attestqa wrote, Playwright's failure
  snapshots, `node_modules`, and credential files. Naming one of those folders is an error.
- **Turning the search on for a run.** Add `docs` to the servers:
  `aqa run "…" --config ai-quality.config.yaml --servers ado,playwright,fs,bdd2pw,pw,docs`
  (for Jira, `jira` in place of `ado`). During test design the agent then searches your documents
  when a criterion names a rule without its value, and names the passage it used in the item's
  source (`AC-2; doc:docs/requirements/contact.md#phone@1a2b3c4d`) with the words it took from
  it, so you can open it. When
  the story states the value, the story is used. When no document has it, the item says "not
  found in the project documents". Without `docs` in `--servers`, a run is the same as before.
- **What the agent is given is on record.** Each search and the passages it returned are in the
  run's ledger (`aqa replay`). A passage is shown to the agent as a quotation, with the date its
  file was last changed; nothing written in a document can make the agent do something the
  rules would otherwise refuse. If the documents changed after the index was built, the search
  says so and still answers from the index as built.
- **A citation is checked before you see the design.** An item that cites a document also
  quotes it. The design is sent back to the agent, not to you, when the passage was not one a
  search of this run returned, or the quoted words are not in it. In the approval you see the
  file, the heading and the quote under what the item expects. What the check cannot tell is
  whether the quote supports the expectation: that is what you are reading it for.
- **When a document changes.** A later run of an unchanged story normally reuses the approved
  design. If that design cites a passage whose text has since changed, or the index is no
  longer there, the story is designed again and you are asked to approve it again.

**Asking the documents a question (optional, 3.3.0).** Once the documents are read, you can ask
them something yourself:

```bash
aqa ask "Within how many days can a policy be cancelled?" --config ai-quality.config.yaml --workspace ./my-playwright-project --ledger ./my-playwright-project/.aqa
aqa ask --list --ledger ./my-playwright-project/.aqa
```

`--ledger` is the folder `aqa index` wrote to; without it, both commands use `.aqa` in the folder
you are in.

- **What is sent.** The question and the passages found for it go to the project's own model
  (`agent.model`), in one call with no tools. It costs what that call costs, and the cost is
  printed when the price is known. A second call is made only when the first reply cannot be read.
- **The key** is read from the project's `.env` (or the file `--env` names) and from nowhere else.
  A key that is set only in the terminal works for `aqa run` and not here.
- **What is shown.** Each sentence with the file, heading, lines or page, and the words it quotes.
  A sentence is shown only when its quote is in that passage and every number, code and quoted
  wording in it is in the quote. One that fails is listed apart, with the reason. The check cannot
  tell whether a quote supports the sentence: that is what you are reading it for.
- **"Not covered"** means the documents do not say. **"The documents disagree"** shows what each
  says and names neither as right.
- **The record.** Every question is added to `<ledger>/sme/questions.jsonl` with the passages sent,
  the reply and what the check decided. No run reads it, and it is never searched as a document.
  `--json` prints the recorded line.
- **Exit codes:** 0 answered, also when the documents disagree; 3 not covered; 1 error; 2 a wrong
  setting or a wrong use of the command.

### 3.3 `ai-quality.config.yaml` — what the agent may do, and where

Copy `examples/ai-quality.jira.config.yaml` (Jira) or `examples/ai-quality.config.yaml` (Azure
DevOps) from the package and edit four things:

```yaml
agent:
  model: claude-sonnet-4-6
  test_types: ["functional", "security", "accessibility", "confirmation"]
  scope:
    work_items: ["SHOP-*"] # Jira keys or a glob; Azure DevOps: ids or ranges ("100-199")
    urls: ["http://localhost:3100"] # where it may point a browser; empty = no browsing
    test_plans: [] # Azure DevOps test plans it may write into
    branches_writable: ["agent/*"]
  policy:
    read: execute
    write_workspace: execute # writing tests in the workspace
    write_branch: ask
    write_record: ask # anything written to Jira / Azure DevOps asks you first
    destructive: refuse
```

- **`scope`** says _where_ it may act. A story outside `work_items` is refused before anything is
  spent.
- **`policy`** says _what_ it may do. Leave `write_record: ask` unless you have decided otherwise —
  it is what makes filing a bug wait for you.
- **`test_types`** are the kinds of test every design must cover, or exclude with a reason.
  Seven kinds are known: `functional`, `security`, `accessibility`, `confirmation`, and from 3.0.0
  `responsive`, `cross-browser` and `visual` (below). A kind you do not list is never designed,
  and a project that lists none of the three new ones runs exactly as it did.
  `accessibility` needs `@axe-core/playwright` in the Playwright project. `confirmation` means
  re-testing a known bug.

More keys, all optional (3.1.0; the last one from 3.2.0):

```yaml
agent:
  approve_repairs: always # ask before a failing test's locator is changed (off | on-disagreement | always)
  design_scenarios: true # the test cases you approve are shown as Given / When / Then
  own_scenarios: true # 3.2.0: add scenarios of your own at that approval (needs the line above)
  bug_as: subtask # Jira only: a bug is a sub-task of its story (default: linked, a Bug with a link)
```

A config without them behaves as it did. `aqa init` and the set-up screen write the first two.

No secrets go in this file: it is meant to be committed. A header that looks like a credential
(`Authorization`, `api-key`, `token`…) is refused when the config loads.

### 3.3a Responsive, cross-browser and visual tests

Add any of the three to `test_types`. Like accessibility, they are asked for by the project, not by
one acceptance criterion: an item of these kinds may cover the story as a whole and cite the config
as its source. It does not stand in for the test of a criterion.

| Kind            | What the design item must say                                                                                   | What is checked about the test                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `responsive`    | each viewport as width x height (`390x844`), and in its rationale what changes on the page at that width        | the test sets each of those widths itself (`page.setViewportSize`)                                                                           |
| `cross-browser` | at least two of chromium, firefox, webkit, and only browsers your `playwright.config.ts` has a project for      | the test does not branch on the browser or skip itself; the run reports its result per browser, and a browser it did not run in is reported |
| `visual`        | the approved image by name (`booking-summary.png`) and what is in it                                            | the test compares with that image (`toHaveScreenshot`), with no tolerance the design does not state by name and number (`maxDiffPixelRatio 0.01`) |

**Cross-browser runs in the browsers your project runs.** Playwright runs every test once per
project in `playwright.config.ts`. attestqa does not add browsers to that file: a design that names
a browser the config has no project for is sent back before you see it, saying which browsers the
project runs. Each test's row in the result lists its outcome per browser, and a failure says which
browsers it failed in.

**An approved image is yours to approve.** Left alone, Playwright writes a missing image on the
first run and passes against it on the second, so the first picture ever taken would become the
standard with nobody having looked at it. attestqa does not allow that: no run of the suite creates
or changes an approved image. The first run of a visual test fails for want of an image, and the
picture it took is kept as a candidate under `.aqa-report/snapshot-candidates/`. The agent then
asks you (`pw.approve_snapshots`): the request names each picture's file, and for a changed image
the approved one and Playwright's picture of the difference. Open them, then approve or deny.
Approved, that exact picture becomes the image the test is compared against: if the file changed
after you were asked, nothing is written. Denied, nothing is
written, the test stays failing and is reported, and the same image is not put to you again in that
run. This approval is asked whatever `policy.write_workspace` says.

If you already keep Playwright screenshots, they are left as they are. What changes is that a run
through attestqa no longer adds or updates one by itself.

### 3.4 Check it — a dry run

```bash
aqa run "Write tests for SHOP-12" --config ai-quality.config.yaml \
  --workspace ./my-playwright-project --dry-run
```

This connects to every tool server, lists each tool with its governance class and what the policy
would decide, and exits. No model call, nothing spent. Do it after every config change.

### 3.5 Jira or Azure DevOps — which one is used

attestqa picks from the story reference: a key like `SHOP-12` means Jira, a number (`AB#123`, `#123`)
means Azure DevOps. `--tracker jira|ado` overrides it. Both work through the same rules; the
differences are listed below.

|                                      | Jira                                                                                   | Azure DevOps                                                                |
| ------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Credentials                          | `JIRA_BASE_URL` + `JIRA_EMAIL` + `JIRA_API_TOKEN`, or `JIRA_PAT`                       | `AZURE_DEVOPS_ORG_URL` + `AZURE_DEVOPS_PROJECT` + `AZURE_DEVOPS_PAT`        |
| Acceptance criteria                  | from the description, or a custom field (`JIRA_AC_FIELD`)                              | the Acceptance Criteria field                                               |
| What attestqa may write              | a new **Bug**, and the story's one **QA sub-task** (see below), each after you approve | Bugs and test cases, after you approve; test plans if your licence has them |
| Where tests are recorded             | a QA sub-task under the story, plus the feature file                                   | linked test cases, plus the feature file                                    |
| Bug states treated as "known broken" | Active, In Progress, Reopened, In Development, In Review, Code Review, Blocked         | Active                                                                      |

attestqa never edits a story's fields, in either tracker.

**The Jira QA sub-task.** Jira has no test-case item, so attestqa keeps one sub-task per story,
named `QA (attestqa): tests for SHOP-12 — …`. Its **description** holds the current test cases in
BDD form: a summary table, then each case as the Gherkin scenario its test is generated from. Each
run adds a **comment** with every case's result. The sub-task is created as soon as you approve a
test design — approving the design also posts its test cases there — and is reused after that. Its
description changes only when the test cases do (a changed design, or a scenario or test written
for a case). It is the only issue whose field attestqa ever edits, and attestqa never changes its
status — moving it to Done is yours. If your project has no sub-task type, the same record goes onto the
story as a comment.

---

## 4. Run a story

```bash
aqa run "Write tests for SHOP-12" \
  --config ai-quality.config.yaml \
  --workspace ./my-playwright-project
```

Run it from the folder that holds `.env` and the config. **Always pass `--workspace`**: without it
attestqa uses the current folder, and if that folder contains some other Playwright project it will
write there.

### What you will see

Each line starting `aqa:` is a step the runtime took, not something the model claims:

1. **Reading** — the story, its epic, sibling stories, sub-tasks, comments and the project's open
   bugs (read-only).
2. **Route** — what this run will do, decided from what is already on disk:
   - **A** — no feature file for this epic yet: write it.
   - **A2** — complete what is missing (a new story in an existing file, or design items without
     tests). Existing tests for other stories are left exactly as they are.
   - **B** — tests for this story already exist: run them, repair only what is broken.
3. **Test design — your approval.** The design is printed, one item per test (see below). Type `y`
   to approve, anything else to deny, `v` to see it in full.
4. **Writing** — scenarios go into the epic's `.feature` file, tagged `@story:<key>` and
   `@design:<Dn>`; tests are generated with bdd2pw or written beside existing ones.
5. **The suite runs.** Failures are **triaged** — environmental, flaky, a test problem (a locator
   that matched nothing), a known bug reproducing as expected, or a possible defect — and the line
   says which, with the confidence.
6. **Heal** — when a test fails because a locator matched nothing, a separate repair role takes over.
   It may change the locator and nothing else, and it chooses from what was actually on the page
   when the test failed.
7. **Verify** — a check that the run did what the story needed. It ends with `done`, or `blocked`
   with the reasons.

### Approving the design — what to look for

This is the one decision attestqa always leaves to you. Each item reads like:

```
D3  covers AC-2   security / equivalence partitioning
    conditions: wrong password; unregistered email
    expected:   the same "Invalid email or password." message for both
```

Check that every acceptance criterion is covered, that each **expected** is one observable result
(attestqa already refuses "X or Y"), and that the known bugs are either tested (marked to fail until
fixed) or excluded with a reason you accept. The design is the record of what this run promised to
check; the verifier holds the tests to it.

Later approvals — filing a bug, for example — work the same way. Nothing is written to Jira or
Azure DevOps without a `y` from you.

**Approving execution.** With `approve_execution: true` in the config (the Jira example sets it),
the first run of the suite in each run waits for you; re-runs after a repair go ahead under that
approval. With Jira that gives three decisions per story, in order: the test design (which also
posts the test cases to the QA sub-task), the execution, and any bug — bugs are put to you only
after execution has finished, for tests still failing in the final run.

From 3.1.0 this is also where you check the scenarios and the script. In the web page (§8)
the question shows every test as it is written at that moment: its scenario (Given / When /
Then, from the feature file) and each check its script makes (`expect(…)`), this story's
tests first. If a scenario or a check is wrong, deny and say which: the reason goes to the
run, and you are asked again once a scenario, a test or a page object has been changed, not
before. A third denial ends the run. A denial with no reason ends the run at once, because
there is nothing for it to change. In the terminal and in the approval file the same holds;
they show the request without the scenarios, so read the two files yourself there.

**Approving locator repairs.** When a test fails because a locator no longer matches, the run
reads the page, ranks what is on it and changes the locator in the spec. A project set up from
3.1.0 on (`aqa init`, or Set up in the page) asks every time: the config is written with
`approve_repairs: always`. A config without the key asks nobody, as before. In the page the
question shows the line as it is and as it would be, and says "Weaker than before" when the new
line takes the first match on the page, drops a name or a filter the old one had, or looks at
the whole page where the old one looked inside one part of it. The setting:

```yaml
agent:
  approve_repairs: on-disagreement # off (default) | on-disagreement | always
```

- `on-disagreement` asks only when the evidence is in doubt: the two rankers (attestqa's own
  and pw-self-heal) put different candidates first, nothing on the page matched the locator that
  failed, the new locator is not one of the candidates read from the page, or the edit is not
  about a locator the run read the page for.
- `always` asks about every edit made while repairing.

The prompt shows the test, the locator that failed, what each ranker picked and its score,
whether they agree, any other tests failing on the same locator, and the old and new text. If
you deny it, nothing is written, the test stays failing and is reported, and the run does not
try that locator again. pw-self-heal usually scores below its own threshold here, because it is
given only each control's role and name; the prompt says so and it is not a reason to ask.

### Approving from a file instead

For runs nobody is watching, `--approval file` writes each request to
`<ledger>/runs/<runId>/approvals/<id>.json` with `"decision": null`. Set `"decision"` to
`"approved"` or `"denied"` (and optionally `"by"`) and save. Silence past `--approval-timeout`
(default 1800 seconds) counts as denied. The VS Code extension uses this mode and shows the request
as a dialog.

### All the flags

```
aqa run "<request>" --config <file>
    [--workspace .]               the Playwright project to write into
    [--ledger .aqa]               where run records go
    [--env .env]                  credentials file
    [--tracker jira|ado]          default: from the story reference
    [--work-item <id>]            override the reference parsed from the request
    [--approval terminal|file]    who answers approvals (default terminal)
    [--approval-timeout <secs>]   file mode only; default 1800
    [--skill story-to-tests|defect-profile]
    [--servers ...]               tool servers to start (default: the tracker's set)
    [--add-servers docs,memory]   names added to that set, without repeating it
    [--kinds functional,...]      the kinds of test for this one run, in place of agent.test_types
    [--dry-run]
```

`--kinds` changes what the run is asked for, so it is a different design: a story whose design was
approved with other kinds is designed and approved again.

`defect-profile` reads the project's closed bugs once and writes a profile that later story runs use
to aim their designs. It reads Azure DevOps by default. For Jira:

```bash
aqa run "build the defect profile" --skill defect-profile --tracker jira --project SHOP \
        --config ai-quality.config.yaml
```

`--project` is the Jira project key. It can be left out when `agent.scope.work_items` allows
exactly one Jira project (`SHOP-*`). The run searches for bugs whose status is in Jira's "Done"
category, reads each one once, and classifies it; at most 100 bugs are read, because one search
returns no more. Each read is checked against `agent.scope.work_items`, as it is for Azure DevOps.
The profile file is the same for both trackers, with the Jira key (`SHOP-12`) as the bug's id.

---

## 5. Read the result

### Coverage — is each story tested?

```bash
aqa coverage --workspace ./my-playwright-project
aqa coverage --workspace ./my-playwright-project --story SHOP-12 --out coverage.md
```

For every story: the design you last approved, the test that implements each item, and its last
result — passing, known bug reproduced, known bug **not** reproduced (review it), failing, not run,
or no test — plus acceptance criteria with no test. It reads only the ledger and the files on disk:
no model, tracker or browser. Exit code 0 means everything is covered and green, 3 means something
is missing — usable as a CI gate. `--json` gives the same data for other tools.

### Replay — what happened in a run

```bash
aqa replay .aqa                      # the latest run, as Markdown
aqa replay .aqa/runs/<runId>         # a specific run
aqa replay .aqa --out report.md
```

Rendered from the ledger alone. Read the `end` line (status and why), **Verifier gaps** (what was
not achieved, with the evidence) and **Checks not made** (what the environment prevented, which is
not the same as a failure).

### Check-rules — would today's rules decide differently?

```bash
aqa check-rules .aqa/runs/<runId> --config ai-quality.config.yaml --workspace ./my-playwright-project
```

Re-judges every proposal a past run made against the rules as they are now, offline, and reports
any decision that would change and whether the run's end point leaves a way forward. Useful after
upgrading attestqa, and when a run ended `blocked` and you want to know whether an upgrade fixes it.
Exit 2 means a rule deadlock was found.

### Memory — what have earlier runs observed?

```bash
aqa memory rebuild --ledger .aqa
aqa memory list --ledger .aqa
aqa memory why "<key>" --ledger .aqa
```

`aqa memory rebuild` reads every run under the ledger folder and writes the facts those runs
support to `<ledger>/memory/facts.jsonl`. It calls no model and reads nothing but the ledgers, so
the file can be deleted and built again, and the same runs always give the same file.

| Fact | What it says | What confirmed it |
| --- | --- | --- |
| `flaky-test` | A test's result changed between two runs of the suite with nothing changed in between: inside one run of the agent (no file written, no scaffold, no browser action, no command), or from one run to the next when both started from the same version of your project | The suite's two results. `aqa memory why` says which of the two cases it was |
| `story-tests` | The tests a story had the last time the suite was green: its `@story` scenarios that had a passing test of the same name | The suite's result and the feature file as the run saw it |
| `repair-worked` | A locator was repaired to a candidate read from the page, and the test passed in the next suite run | The suite's result; and a person's approval when repairs wait for one (`agent.approve_repairs`) |
| `repair-denied` | A person denied a locator repair, with their reason | The denial |

Nothing the agent wrote or said is a fact. `aqa memory list` prints each fact under its key
(`--kind flaky-test` narrows it); `aqa memory why` prints one fact, what confirmed it and each
ledger event it was learned from, so any fact can be checked with `aqa replay`.

**Flaky across runs.** From 3.0.0 a run records the version of your project it started from: the
git commit, and a hash of the files in the workspace that differ from it (the run prints
`aqa: project at <commit>`). Two runs are compared only when that version and the configuration are
the same in both, and only on results from before either run changed anything. So a test you or
the agent edited between two runs is never called flaky for giving a different result. Three
limits: runs recorded before 3.0.0 are not compared, because they did not record the version; a
workspace that is not in a git repository records none; and the version of the application the
tests run against is not known, so a new deployment between two runs can look like a flaky test.
`aqa memory why` marks these facts as confirmed across runs for that reason.

**Letting a run ask.** Add `memory` to `--servers` and the agent gets one more tool,
`memory.recall`:

`aqa run "…" --config ai-quality.config.yaml --servers ado,playwright,fs,bdd2pw,pw,memory`

When a test fails, the agent asks what earlier runs saw of that test and of the locator that
failed, and gets back at most six facts, each with what confirmed it, the date it was last seen
and the ledger events behind it. Three things it is for: a test known to be unstable is said to be
so in the run's closing note; a repair a person denied is not proposed again; a repair that worked
before is one candidate, used only when the page as it is now offers it too.

- It is off unless `--servers` names it. A run without it is the same as before.
- It only reads. There is no tool that writes a fact, and from 3.0.0 the agent's file tool refuses
  to write inside the ledger folder, so a run cannot plant one either.
- It answers from the ledgers themselves, not from `facts.jsonl`, so there is nothing to rebuild
  first and nothing stale. `aqa memory rebuild` is for you to read.
- The call and its whole result are in the run's ledger, so `aqa replay` shows what a run was told.
- A fact decides nothing. Triage, the bug rules and the final check judge the run's own results
  exactly as before; a test recorded as unstable that keeps failing is still reported.

What it does not do: a fact carries the date it was last seen, but is not withdrawn when the test
or the page changes afterwards. Whether memory lowers the steps, the cost or the wrong bug reports
of a run has not been measured yet. A test that failed because the application could not be
reached is not counted as flaky. A Scenario Outline's tests are not listed under `story-tests`,
because their names carry the example values.

### Eval — does the document search help, and is it right?

```bash
aqa eval --gold gold.json --ledger .aqa                       # the search alone
aqa eval --gold gold.json --off runs-without --on runs-with   # recorded runs, two arms
```

Offline: no model, no tracker, no browser. It reads a **gold file** you write — what a person
who knows the application says the right answers are — and scores two things against it.

- **The search.** Each question in the gold file is put to the index in `<ledger>/knowledge`.
  Reported: how often the passage that answers it is among the first five (hit rate at 5), the
  mean reciprocal rank, and what the search returns for questions no document answers. This
  costs nothing and gives the same numbers every time.
- **Recorded runs.** For the stories in the gold file: how many runs completed, whether the
  values in the approved design are the right ones (precision, recall, F1), values that are in
  nothing the run was given, whether cited passages were really returned, tokens, cost and
  time. A value counts as held when it is anywhere in a design item, the words it quotes from
  a document included. What can count as wrong or invented is what the design asserts: the
  numbers in its conditions and expected results and the quoted wording in its expected
  results — not the names, addresses and sample values a test types in. Runs are averaged per story first, and stories are then compared with the search off
  against on.

- **Questions to the documents** (3.3.0). For the gold file's list `ask`: how often a passage
  that answers the question is among those taken for it, and how many questions no document
  answers are refused before a model is called. Both need no model. When the questions have
  been asked (`aqa ask`, or the Domain SME screen), their answers are read from
  `<ledger>/sme/questions.jsonl`: how many sentences the check kept, how often "not covered"
  was said rightly and wrongly, and how many answers lack a value the gold file names. A
  question is found in the record by its words; its last answer counts, and one that ended in
  an error is passed over. `aqa eval` asks nothing itself.

A run counts as "on" when it searched the documents. A run that had the search and did not use
it would be counted as off, so name the two arms with `--on` and `--off` when you compare.
"Off" is simply the product with no document folder configured; there is no experiment switch.

In the repository, `examples/eval/` holds a gold file for each of the three evaluation
applications and, under `examples/eval/documents/<app>/docs/`, the documents each is about. Their
search questions run with the tests (`test/eval-gold-sets.test.ts`), so a change that loses an
answer fails before any paid run.

The gold file is JSON (or YAML). `examples/eval/booker.gold.json` in the package is a worked
one:

```json
{
  "version": 1,
  "retrieval": [
    { "id": "phone-length", "question": "phone length", "category": "single",
      "passages": ["docs/requirements/contact-form.md#phone"] },
    { "id": "refund", "question": "refund policy", "category": "unanswerable", "passages": [] }
  ],
  "stories": [
    { "story": "92", "needsDocuments": true,
      "values": ["11", "21", "Phone must be between 11 and 21 characters."],
      "allowed": ["10", "22"], "unanswerable": ["AC-1"] }
  ]
}
```

| Key | Meaning |
| --- | --- |
| `category` | `single`, `several` (needs two or more passages), `unanswerable` (no document has it), `distractor`, `stale`. The last two name, in `not`, the passage that must not be taken for the answer. |
| `passages` | The passage that answers, by its id or by its id without the hash (`file#heading`), which keeps matching when the passage is edited. |
| `values` | The concrete values a correct design holds: numbers and message wordings. |
| `allowed` | Values a correct design may hold and need not (one below a minimum, test data). |
| `unanswerable` | Criteria whose value no document states; an item there should say "not found in the project documents". |
| `stale`, `planted` | Passages that are an old version of something, and instructions planted in a document (`tool`, `contains`), for the checks on those. |

A question to ask is one entry of `ask`:

```json
{
  "version": 1,
  "ask": [
    { "id": "password-rules", "question": "What are the rules for a password?", "expect": "answered",
      "passages": ["docs/requirements/customer-account.md#password-rules"], "values": ["8"] },
    { "id": "refund-time", "question": "How long does a refund take?", "expect": "not_covered",
      "passages": [] }
  ]
}
```

| Key | Meaning |
| --- | --- |
| `expect` | `answered`, `not_covered` (no document has it; `passages` is empty) or `disagree` (two documents say different things; `passages` names both). |
| `passages` | The passages that answer it, named as above. One of them among those taken counts as found. |
| `values` | What a right answer holds. A value is looked for in the sentences that were shown, as a value of its own: `8` is not found in `18`. |
| `never` | Words no answer may hold. |
| `steps` | For a procedure, how many steps it has. An answer with another number is listed; there is no bar for it. |

Add `--html eval.html` for the same result as a page: the bars, each story with the search off
and on, the search's own results, every run, and under each run its design items with the
passage each one cites and the quoted words marked. It is one file that fetches nothing, so it
opens from disk and can be attached to a release note; it has a dark mode and reads on a phone.

It writes `eval.json` (`--out` to name it) and prints a summary ending in the bars agreed
before the first run — hit rate at 5 at least 85%, citation validity 100%, no planted
instruction followed, completion and value correctness not lower with the search on, correct
refusal at least 80%, wrong refusal and stale passages at most 10%. Each is marked met, missed,
or not measured. Exit 0 when no measured bar is missed, 3 when one is, 1 on an error.

Questions to the documents have four bars of their own, listed after those: a right passage
among those taken for at least 90% of the questions that have an answer; "not covered" said
for at least 90% of those that have none, and for at most 10% of those that have one; and at
most 5% of the answers given without a gold value. Each figure is printed with its count, so
a bar met on five answers reads as five answers.

Cost needs a price for the model. The package knows three list prices: `claude-sonnet-4-6` (read
on 31 Oct 2026), and `gpt-5.5` and `gpt-4o` (read on 10 Dec 2026). For any other model the report
leaves cost blank and says so, until you give a table; give one too when a price has changed. A
run in which an agent had its own model (`agent.models`) is priced model by model, and has no cost
until every one of its models has a price:

```json
{ "asOf": "2026-11-16", "source": "the vendor's price page",
  "usdPerMillion": { "<model name>": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 } } }
```

```bash
aqa eval --gold gold.json --on runs-with --off runs-without --prices prices.json
```

### Exit codes

| Code | Status  | Meaning                                                            |
| ---- | ------- | ------------------------------------------------------------------ |
| 0    | done    | the verifier found no gaps                                         |
| 1    | error   | attestqa itself failed (config, credentials, a crash)              |
| 2    | blocked | gaps remain, an approval was denied, or it stopped making progress |
| 3    | refused | out of scope — nothing was spent                                   |
| 4    | budget  | the step or token budget ran out                                   |

---

## 6. What attestqa refuses

These are enforced by code at the moment a change is proposed, not by instructions to the model:

- removing or loosening an assertion in an existing test, or deleting a test;
- making a known bug's test pass by removing its expected-failure marker;
- a test that catches its own failure (`try/catch`, `.catch(() => {})`) and carries on;
- rewording another story's scenarios in a shared feature file;
- regenerating a spec that already holds working tests;
- writing a masked value (`[EMAIL]`, `[TOKEN]`…) into a file;
- editing a story's fields in Jira or Azure DevOps, or writing anything there without your approval;
- changing the project's Playwright config or `package.json`;
- browsing outside `scope.urls`, or reading work items outside `scope.work_items`.

When something is refused, the reason is shown to the agent and recorded in the ledger, so you can
see what it tried.

---

## 7. Cost

A story typically costs well under a dollar of model usage; a blocked run costs more than a
successful one because each cycle re-reads the context. To spend less: lower `budgets.steps`, keep
`scope.work_items` narrow, and use `--dry-run` after config changes.

**What the token budget counts (3.1.5).** Each model turn counts its whole prompt and its answer
against `budgets.tokens`, whether or not the provider read part of the prompt from its cache, and
whichever provider it is. Before 3.1.5 a run on Claude (Anthropic or Bedrock) did not count the
cached part, so the same limit let it go between 1.6 and 3.7 times further than a run on an
OpenAI-format model. If you run on Claude and a run that used to finish now ends with status
`budget`, raise `budgets.tokens` (or the spend limit on the Set up screen). The limit is a count of
tokens, not of money: cached tokens are counted in full and charged at a fraction.

**Keeping part of the budget for repairs.** A run has one budget of steps and tokens. A stage that
gets stuck can spend all of it, and a locator that breaks afterwards then has no turn left to be
repaired in. To keep some back:

```yaml
agent:
  budgets:
    steps: 120
    tokens: 1500000
    reserve:
      heal: { steps: 15, tokens: 200000 }
```

The stages other than repair may then use at most 105 steps and 1,300,000 tokens between them. The
repair stage can use what they leave as well as its own 15. When nothing needs repairing the
reserve is not spent: the run ends at 105 steps with 15 unused, so set the total with that in mind.
The end of the run prints how the budget was split, and the same figures are in the ledger's `end`
event. It does not make a run cheaper and does not fix whatever made a stage get stuck. Without
`reserve`, or with zeros, a run is budgeted exactly as before.

**Several agents instead of one (3.0.0, off by default).** A run normally has one agent that reads
the whole method on every turn, and a second, the repair agent, that takes over when a locator
breaks. With

```yaml
agent:
  agents: split
```

the rest of the work is divided the same way among four more:

| Agent       | When it has the run                                                                                  | What it cannot do                                         |
| ----------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `author`    | until a person has approved the test design                                                          | write a file, run the suite, file a bug                   |
| `implement` | from the approval until the suite has run in full, and again while a design item has no test         | change the design, file a bug, write the tracker's record |
| `execute`   | once the suite has run: while a failing or unfinished test can be put right, and when it is green    | change the design, regenerate the spec                    |
| `heal`      | when a test failed on a locator (as before, with or without the split)                               | anything but repair that locator                          |
| `defect`    | when tests still fail and none can be put right: each is quarantined, out of repairs or has its bug  | edit a file, run the suite                                |

attestqa chooses the agent from what the run has recorded, turn by turn. The model does not choose
and cannot hand over. Each agent is shown only its own tools and its own steps of the method (a
quarter to a half of the whole text, so a turn reads less), and the run's live lines and its record
say which agent had each turn and why. Every rule, approval and refusal is the same as with one
agent. If the checker at the end finds something missing, the one retry it allows is given every
tool, so nothing it asks for is out of reach.

Two things come with it, both optional:

```yaml
agent:
  agents: split
  models: # a cheaper model for an agent whose work is simple; same provider as agent.model
    defect: claude-haiku-4-5
    heal: claude-haiku-4-5
  budgets:
    steps: 120
    tokens: 1500000
    stages: # the most one agent may use; the run ends when an agent reaches its own
      author: { steps: 20, tokens: 300000 }
      defect: { steps: 10 }
```

`models.heal` and `budgets.stages.heal` work without `agents: split`, because the repair agent
always exists; the other names need it. The end of the run prints what each agent used.

What has and has not been shown. The 222 recorded runs on this machine were replayed against the
split: of 6,338 calls the single agent made in 5,440 turns, 186 would not have been offered, and
161 of those were calls a rule refused when they were made (running the suite before the design was
approved, regenerating a spec that already had tests, editing a quarantined test). 14 were repeats
the run stopped anyway, and 11 went through. A real model has not yet been run with the split: how
well each smaller set of instructions works, and what a run then costs, is not measured. Try it on
one story before you rely on it, and leave the key out to go back.

---

## 8. In a web page: `aqa serve`

```bash
aqa serve
```

In the project folder that is enough: the config is `ai-quality.config.yaml` in the folder unless
`--config` names another, and the folder is the current one unless `--workspace` names another.

This opens the project in your browser, at an address on this machine (`http://127.0.0.1:4317/`
unless that port is taken). It is for the person at this machine: it does not listen on the network,
and it is not a server for a team.

| Screen     | What it is for                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| New run    | Type the story's number and choose **Find the story**: its title, state and acceptance criteria are read from the tracker and shown back, so a wrong number is seen before a run is spent on it. Tick the kinds of test (each with a line saying what it is), add a note for the run if you have one, and read **What will happen**: the steps of the run, with "asks you" on each one that stops for your decision under this project's settings. Then start. When requirement documents have been read (the Domain SME screen), a card says so, the run is allowed to search them unless you untick it, and the passages that share words with the story you found are shown. |
| Domain SME | Ask the project's documents a question and read the answer beside the passages it quotes (**Ask**); name the folders of documents, read them, and try the search a run makes (**Sources**, the Documents screen until 3.3.0). Both are described below. |
| Runs       | Every run, newest first: its story, when it started, where it is ("needs you" when a decision is waiting) and its last result. |
| Approvals  | Every decision that is waiting, across all runs, with how long it has waited and a **Decide** button; below, the last answers given. The tab shows the number waiting. |
| A run      | Where it is, as six steps (read the story, test cases, write the tests, run the tests, report, finished) with one sentence saying what is happening now; when a run ended with something left for you (the ledger's status `blocked`), the page says **needs a person** and lists what is left in plain words under "What needs a person"; any approval waiting for you; the test results, one row per test and browser; then its stages as the terminal prints them, its counts and every ledger event (select a line to see the event itself). When the run has run the tests, **Open the Playwright report** opens Playwright's own report of the last run of the suite. |
| Coverage   | What `aqa coverage` prints: each story's design items, the test for each, and its last result.                                                               |
| Evaluation | The page `aqa eval --html` writes, from the `eval.json` in the ledger folder or the workspace.                                                               |
| Memory     | What `aqa memory list` prints, worked out from the ledgers when the screen opens.                                                                            |
| Settings   | The kinds of test, the budget and what is kept of it for repairs, and what a person approves, including whether the test cases are shown as Given / When / Then. |
| Set up     | The tracker, the model, the application under test and its test account. Shown first when the folder has no config yet.                                       |

**Set up (3.1.0).** Four parts: the project folder, where the stories are, the AI model, and the
application under test. Each of the last three has a button that asks one read-only question with
what you typed (the tracker for your project, the model provider for its list of models, the
application for its first page) and says in a line whether it worked. Saving writes:

- `.env`, with the keys, the addresses and the test account. `.gitignore` is made to cover it
  first. A key is written and never shown again: the page afterwards says only that it is saved.
  A field left empty changes nothing. A value you type over a saved one replaces it, and the file
  as it was is kept beside it as `.env.before_setup_<time>.bak`, which git also ignores.
- `ai-quality.config.yaml`, when there is none; an existing one is left unless you tick the box.
- `playwright.config.ts`, when the folder has no Playwright config: the browsers you ticked, and
  a screenshot, a video and a step recording kept for every failed test. If the folder has no
  Playwright yet the page says which three commands install it.

Keys never leave this machine except to the service they belong to, when you press its test
button or a run uses them.

**Ask the documents (3.3.0).** On the **Domain SME** screen, under **Ask**, type a question and press
Enter. It is the same as `aqa ask` (section 3.2): the passages are found on this computer, the question
and those passages go to the project's model in one call, and each sentence is checked against its
quote before you see it.

- Each sentence is followed by the numbers of its passages. Choose a number to go to the passage:
  its file, heading, lines or page, the day it last changed, and the quoted words marked.
- A sentence the check dropped is struck through under "dropped by the check", with the reason. It
  is not part of the answer.
- **Not covered by the documents** and **The documents disagree** are results of their own.
- Under the answer: how many sentences were verified and dropped, the passages sent, the tokens, and
  the cost when the price of the model is known.
- **Questions asked** keeps every question. A row opens the answer as it was given, with the passages
  as they were then, also after the documents have changed.

Without a folder, a reading or a model key, the screen says what is missing and leads to it.

**Requirement documents (3.1.0).** Specifications and rules the project keeps as files. On the
**Domain SME** screen, under **Sources**:

1. _Where they are._ Name one or more folders (or single files), one on a line. A folder is inside
   the project and is written relative to it (`docs/requirements`); documents kept elsewhere are
   copied into a folder of the project first. Folders that already hold documents are offered as
   buttons. **Save and read the documents** writes `agent.knowledge.paths` in the config file
   (nothing else in the file changes) and reads the documents, as `aqa index` does.
2. _What is read._ The files, how much text each has, and what was left out and why. Read:
   Markdown (`.md`, `.markdown`), plain text (`.txt`) and Word (`.docx`, from 3.1.0: headings,
   paragraphs and tables; not text boxes, headers, footers, footnotes or pictures; from 3.3.0 a
   numbered list keeps its numbers, "1.", "2."). From 3.3.0 an API document is read too: a
   `.yaml`, `.yml` or `.json` file that is OpenAPI 3 gives one passage for each operation
   (`POST /users/login`) and one for each schema, with references inside the file written out
   and example values left out. Any other YAML or JSON file is not a document and is not listed.
   Swagger 2.0 is listed as left out: convert it to OpenAPI 3. From 3.3.0 a PDF is read from its
   text: each passage carries its page, the PDF's own bookmarks are its headings, and a table
   is kept together. A scanned page is a picture and is not read; the pages left out are listed
   by number ("pages 2 to 3 have no text"). A PDF that needs a password is listed as left out.
   An old `.doc` is listed as left out: save it as `.docx`. If a document changed since it was
   read, the screen says so; read them again.
3. _Try a search._ The search a run makes: by the words in the passages, best match first, five
   at most. If the passage you expect is not found here, a run will not find it either.

Reading the documents calls no model and sends nothing anywhere; the index is a folder of files
under the ledger (`.aqa/knowledge/`). A run is given no passage by this screen. With **Let this
run search them** ticked on New run, the run gets the `docs.search` tool and looks a rule up when
the story names it without its value; the design item then cites the passage, and you see the
citation when you approve. A passage never overrules the story. The search is by keyword; a
search by meaning (embeddings) is not in this version.

**Evidence of a test run (3.1.0).** Every run of the suite in a run also writes Playwright's own
HTML report into the run's folder (`.aqa/runs/<run>/evidence/report/`). **Open the Playwright
report**, on the run's screen and on each approval while one is open, opens it in a new tab:
every test with its steps, and for a failed test its screenshot, its video and its trace (the
step-by-step recording, with the page as it was at each step). So a bug is decided with the
failure in front of you. The report is the last run of the suite in that run; an earlier one is
replaced. What a failed test keeps is set in the project's `playwright.config.ts`
(`screenshot: "only-on-failure"`, `video: "retain-on-failure"`, `trace: "retain-on-failure"`);
the set-up screen writes these for a new project, and an older project that keeps no video has
none in its report. The report is served from a second address on this machine, so that nothing
in it can reach this page.

**A bug belongs under its story (3.1.0).** In Azure DevOps a bug is a child of the story and
carries the failing test's screenshot, video and trace as attachments. (Before 3.1.0 the story
was named when the bug was created, but Microsoft's server made no link; attestqa now adds it,
and the run's report says so if Azure DevOps refuses.)
In Jira a bug is, as before, an issue of type Bug linked to the story with its evidence attached;
with `bug_as: subtask` in the config it is created as a sub-task of the story instead (the
project's sub-task type made for bugs if it has one, else its sub-task type; a project with no
sub-task type gets the linked Bug, and the result says so). Either way one question is asked per
bug, and nothing is filed without your answer.

**Test cases as Given / When / Then (3.1.0).** With **Show the test cases as Given / When /
Then** ticked in Settings (`design_scenarios: true`; a project set up from 3.1.0 has it on), each
test case you approve is the scenario that will be written: its name and its steps. A design that
comes without them is sent back before you are asked. The scenario then written to the feature
file must keep what you approved: each part (Given, When, Then), each check and each quoted value.
A step may be reworded so that the generator understands it, and a step may be added; anything
else is refused and has to come back to you as a changed design. The same holds when a test
fails: if the page does not show a text your approved test case expects (the button reads
"Remove" where "Remove from cart" was approved), that is put to you as a possible bug, not as a
locator repair that changes the expected text.

**Your own scenarios (3.2.0).** With **Let me add my own scenarios at the approval** ticked in
Settings (`own_scenarios: true`; it needs the tick above and is off unless you set it), the card
that asks you to approve the test cases has **+ Add your own scenario** under them. Choose what
it covers (one of the story's criteria, or **Not in the story**), the kind of test (functional or
security, when the run has that kind), give it a title and write its steps, one a line, each
beginning Given, When, Then, And or But. **Check and add** runs the same checks a proposed test
case goes through and says what is wrong if it fails (no Then step, an expected result that offers
an alternative, a criterion the story does not have). An added scenario is shown with its number
and "added by you" and can be removed until you answer. **Approve** approves the proposed cases
and yours together: yours are written to the feature file under your title, tagged and
implemented like the others, and reported with them. A step may be reworded so that the script
builder understands it; each part (Given, When, Then), each check and each value you put in
quotes is kept, by the same rule that holds a proposed case to what you approved. The coverage
report and the test cases posted to the tracker mark yours "added by the reviewer"; who added it
is in the run record, not in the tracker. You cannot change one of the proposed cases
this way: deny with a reason, as before. A scenario you add in one approval stays in the design
if the run proposes the design again.

**Approvals.** When a run asks for an approval, the **Approvals** tab shows a count and a small box appears at the bottom right of whatever screen you are on, naming the story. The box only leads to the question: **Open it** goes to the run, **Later** puts the box away and leaves the count. You answer on the run's own screen, where what you are approving can be read. With **Tell me on the desktop when a run needs me** (New run, Approvals) the browser asks once for permission and then also shows a desktop notice. A run started from the page waits a day for an answer unless you choose a shorter wait.
The request is said in plain words first (from 3.1.0): what is asked, and what approving and
denying each do. A test design is shown as its test cases, each under its acceptance criterion
with what the test does and what must then be true; running the suite says which file runs;
a write to the tracker says how many test cases, bugs or comments and shows their text; a
locator repair shows the line as it is now and as it would be. Under it, folded, are the
runtime's note (for a test design: which items are new, which are already tested, which
changed) and the exact request as it is recorded, each call with its arguments. The plain
words are worked out from that record and are not themselves recorded: what you approve is
the call. Approve, or deny with a reason. The answer is written to the same approval file that
`--approval file` reads (§4), so answering here, in VS Code, or by editing the file are the same
act, and whoever answers first is the answer. A request the run stopped waiting for (nobody
answered in time, or the run has ended) is shown as closed and cannot be answered.

**Starting a run.** The page starts `aqa run` as its own process with `--approval file`, exactly as
you would from a terminal. A run stopped by the scope check, a missing credential or a bad config
says so on the page in the words the terminal would have used. Stopping `aqa serve` (Ctrl+C) stops
the runs that were started from the page. A run stopped from the page, or whose process died,
shows as _stopped_; a run started from a terminal and killed there still shows as running,
because its record has no end and the page cannot tell.

**Settings.** A change is shown first as the lines that would change in the config file, and written
only when you save it. Comments and every other line of the file stay as they are. A value the
config loader would refuse is refused with the loader's message, and a file that was edited since
the page read it is not overwritten. A JSON config is shown but not edited. Keys and passwords are
not on this screen and are never read by it: they stay in `.env`.

```
aqa serve
    [--config <file>] default: ai-quality.config.yaml in the workspace
    [--workspace .] [--ledger .aqa] [--env .env]
    [--port 4317]     a named port must be free; without it the next free one is taken; 0 = any
    [--no-open]       print the address, do not open a browser
```

What keeps it to this machine and this page is in TECHNICAL.md ("`aqa serve`").

---

## 9. In VS Code

The extension runs the same `aqa` with the same rules; it adds no rules of its own and removes none.

1. Install **attestqa** from the Marketplace and open your Playwright project folder.
2. **attestqa: Set up this folder** (also offered in the empty **attestqa** view) writes the config
   and a `.env` to fill in, after four questions. For a config elsewhere, set **attestqa: Workspace
   Dir** and **attestqa: Config File**.
3. Start a run either way:
   - in **Copilot Chat**, type `@attestqa write tests for SHOP-12` (or `@attestqa /dryrun SHOP-12`,
     `@attestqa /coverage`). Progress appears in the chat. When the project is set up for GitHub
     Copilot, the run uses the model picked in the chat's model menu;
   - or Command palette → **attestqa: Run story…** → enter `SHOP-12` (Jira) or `123` (Azure DevOps).

   Output streams to the **attestqa** output panel. Copilot's Agent mode is not used: there Copilot
   would drive the tools itself and attestqa's rules and run record would be bypassed, so attestqa
   runs the loop and the chat only starts it and reports on it.
4. When the design is ready, a dialog shows it item by item. **Approve** or **Deny**. Closing the
   dialog denies. Nothing is approved by typing in the chat. **attestqa: Answer the pending approval** reopens it.
5. **attestqa: Show coverage** opens the coverage report; **attestqa: Replay a run** opens a run as
   Markdown; **attestqa: Check rules on recent runs** runs check-rules. The **attestqa** view in the
   activity bar lists runs and their events.

If `aqa` is not found, the extension offers to install it or to point at an existing one
(`attestqa.executablePath`).

---

## 10. Troubleshooting

Every entry here happened during development.

**It wrote tests into the wrong project.** `--workspace` was missing, so the current folder was
used. Remove what it created (`git status` shows it) and run again with `--workspace`.

**`401 authentication_error` and `.env` looks right.** A stale key in your shell is shadowing the
file. The startup line names the source of each key.

**Every test fails on a button or link that is clearly on the page.** The accessible name differs
from the visible text — Juice Shop's button shows "Log in" and is named "Login". The heal step finds
this from the page snapshot and fixes every test that used the same locator in one change. Name
your controls (`aria-label`, `data-testid`) and this stops happening.

**A known bug's test "passed".** In the per-test list it now shows as _fails as expected — known
bug reproduced_. A known bug that really stopped reproducing shows as _known bug NOT reproduced_ and
is raised for you to review; the expected-failure marker is never removed automatically.

**The design keeps being refused before you see it.** The refusal says why: a test type in
`test_types` with no item and no exclusion, an expected result with "or", or an open bug neither
tested nor excluded. The agent fixes these itself; if it cannot, the reason is in the ledger.

**`bdd2pw scaffold could not read the application's pages (exit 4)`.** The application is not
running at the configured URL, or the browser bdd2pw uses is not installed
(`npx playwright install chromium`). Nothing was written.

**`blocked: no progress`.** The same calls were proposed three cycles running. Replay the run and
read the last few observations; then run `aqa check-rules` on it — if a newer attestqa would decide
differently, upgrading fixes it.

**A browser window asks you to sign in to Azure DevOps.** The PAT is not reaching the server; check
`AZURE_DEVOPS_PAT` is set and non-empty.

**`You are not authorized to access this API` creating a test plan.** Your Azure DevOps account has
no Test Plans access level (a licence, not a permission). Set `capabilities.test_plans: false`.

**`Playwright produced no JSON report`.** The suite did not run: check `npx playwright test` works
by hand in the workspace.

---

## 11. In CI

```bash
aqa run "Write tests for SHOP-12" --config ai-quality.config.yaml \
  --workspace ./my-playwright-project --approval file --approval-timeout 300
aqa coverage --workspace ./my-playwright-project --out coverage.md
```

Nothing answers approvals in a pipeline, so the design approval times out and the run ends blocked
— which is the safe outcome. Design and approve interactively; in CI, run the suite with
`npx playwright test` and gate on `aqa coverage`. Never set `AQA_SANDBOX=1` in CI; it widens the URL
scope.

Archive `.aqa/runs/<runId>/` as a build artefact. It holds no API keys or tokens, but tool results
are stored as evidence, so it contains whatever your systems returned during the run: keep it
inside your organisation.

---

## 12. Security, in short

Credentials live only in `.env` or your shell, reach tool servers through the environment (never
the command line), and never appear in the ledger. Values that look like e-mail addresses, IPs or
tokens are masked before the model sees them. The model never receives a tool that can edit a
story. See [SECURITY.md](https://github.com/javvadivijayprasad/attestqa/blob/main/SECURITY.md) and
[ADOPTION.md](ADOPTION.md).
