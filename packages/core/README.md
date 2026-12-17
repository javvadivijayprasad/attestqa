# attestqa

*Formerly `@vijaypjavvadi/agentic-qa` (engine 1.x). From 2.0.2 the engine, the product release and the
VS Code extension share one version number; the `aqa` command is unchanged.*

[![CI](https://github.com/javvadivijayprasad/attestqa/actions/workflows/ci.yml/badge.svg)](https://github.com/javvadivijayprasad/attestqa/actions/workflows/ci.yml)
[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.22758875.svg)](https://doi.org/10.5281/zenodo.22758875)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](package.json)

**A QA agent that has to show its work.**

A language model chooses the next action. Code decides whether that action is allowed. Code decides
whether the job is finished. Every step — what was proposed, what was permitted, what happened — is
appended to a ledger you can replay offline.

Point it at a user story in **Jira or Azure DevOps**. It reads the story, its epic, sub-tasks,
comments and open bugs, proposes a test design that **you approve**, writes Playwright tests into
your own project, runs them, triages failures and repairs broken locators — and refuses, in code,
any change that would make a failing test pass by weakening it.

```
aqa run "Write tests for SHOP-12" --config ai-quality.config.yaml --workspace ./my-playwright-project
```

```
aqa: route A2 — complete what is missing: the feature file exists but has no scenario tagged @story:SHOP-12
  approve? [y/N/v=verbose] y
aqa: test design approved — 5 item(s); tests are written from it
aqa: suite green — 5 passed, 0 failed, 0 skipped (1 of the passed: known bug reproduced, failing as expected)
aqa: checks passed — the run did what this story needed
```

Also in VS Code: install **attestqa** from the Marketplace (publisher `vijaypjavvadi`).

## See it work

[![Watch the attestqa demo on YouTube](https://img.youtube.com/vi/9fXSTbAw9Sg/hqdefault.jpg)](https://www.youtube.com/watch?v=9fXSTbAw9Sg&t=5s)

**[Watch the demo on YouTube](https://www.youtube.com/watch?v=9fXSTbAw9Sg&t=5s)**: an existing Playwright project, a story in Jira with
three acceptance criteria, and what attestqa does with it — test cases for approval, Playwright
tests, a run in three browsers, and a bug filed with its evidence.

## How to use it

You need **Node 20 or later**, a **Playwright project** for the site you test (or an empty folder:
Set up can write the Playwright config), a **story** in Jira or Azure DevOps with acceptance
criteria, a **key for an AI model** (OpenAI, Claude, Azure OpenAI, a company gateway, or Copilot
through VS Code), and a **test login** for the application.

**1. Install it in your Playwright project.**

```bash
cd my-playwright-project
npm install -D attestqa
```

**2. Start the local page.**

```bash
npx aqa serve
```

It opens in your browser at `http://127.0.0.1:4317/`. The page is on your machine only; it does
not listen on the network.

**3. Set up, the first time.** The page opens on **Set up**. Fill in three things, and press the
test button beside each to check it before you save:

- where the stories are: Jira or Azure DevOps, its address, your account and its token;
- the AI model: the provider, the model and its key;
- the application under test: its address and a test account.

**Save** writes `ai-quality.config.yaml` and a `.env` file. Keys are kept in `.env` only, which
git is told to ignore, and the page never shows a saved key again.

**4. Optional: requirement documents.** On **Documents**, name the folders that hold your
specifications (Markdown, text, Word, PDF or an OpenAPI document). A run can then look up a rule in them, such as the exact
wording of a message.

**5. Start a run.** On **New run**, type the story's number and choose **Find the story**. The
story is shown back to you, so a wrong number is seen before anything is spent. Tick the kinds of
test you want, read **What will happen**, and start.

**6. Approve.** The run stops and asks you at each step that matters:

- the **test cases**, as Given / When / Then, before any file is written;
- the **tests**, before they are run: each scenario and what its script checks;
- a **bug**, before it is filed in your tracker.

Nothing is written, run or filed until you approve it.

**7. Read the result.** The run's page shows each test in each browser. **Open the Playwright
report** opens Playwright's own report, and **Coverage** shows, for each story, its test cases, the
test for each and the last result. When a test fails because the application is wrong, attestqa
does not change the test: it proposes a bug, with the screenshot, video and trace.

**If a run stops before the end**, its page says why under **What you can do now**: which file to
look at, what to delete, when to change the model, or what to correct on Set up. Then run the
story again.

**What a run costs** depends on the model you choose; you pay your model provider, not attestqa.
See [Cost](docs/USAGE.md#7-cost) in the user guide. Each run has a token limit that is set before
it starts.

Prefer the terminal, VS Code or CI? All three are in the [user guide](docs/USAGE.md), and the
terminal route is below.

---

## Why this exists

Most teams write acceptance criteria and then, weeks later, someone turns them into automated tests
from memory. The mapping between requirement and test is maintained by hand, rots quietly, and
nobody can answer "is this story actually tested?" without opening things one at a time.

Handing that job to an AI agent creates a different problem. An agent that can write tests can also
delete a branch, rewrite a requirement, or report success it did not achieve. The interesting
question is not whether a model can write a Playwright test — it can — but whether you can let one
near your issue tracker and still be able to prove, afterwards, exactly what it did and why.

This runtime is an answer to that second question.

## Three ideas

**The model proposes; code disposes.** Every tool call is classified — read, workspace write,
branch write, record write, destructive — and a policy table you own decides: execute, ask a human,
or refuse. A tool nobody classified is refused. The safe default is no.

**The model does not grade itself.** When it believes the work is done it stops and says so. That
claim is written to the ledger and then ignored. Separate code goes back through the record and
checks that specific things were observed to happen: the story was read, a spec exists, the suite
ran green, the cases are linked to the story. Disagreement between the claim and the verdict is the
most informative thing in a failed run.

**The ledger is both the memory and the evidence.** Each cycle is rebuilt from the ledger rather
than from an open conversation with the model, which is what makes a run replayable: `aqa replay`
renders any run with no network and no tool calls, and every number in the report traces to an
event id.

## What it is built on

Tools reach the agent over the **Model Context Protocol**, from three places that are trusted
differently:

- **`@azure-devops/mcp`** (pinned 2.10.0) — work items, test cases, comments. It multiplexes many
  operations behind one tool name and an `action` argument, so it is classified _per action_: an
  action nobody classified is refused like an unknown tool.
- **`@playwright/mcp`** (pinned 0.0.80) — a live browser, for finding real selectors. It also exposes
  click, type, fill and press; those are never classified, which is how the exploration-only rule is
  enforced rather than merely stated.
- **In-process adapters** written for this runtime — `fs` (workspace-confined), `bdd2pw` (Gherkin
  → spec, through the `@vijaypjavvadi/bdd2pw` package), `pw` (runs your suite, keeps the report),
  `heal` (locator candidates from the failure snapshot, with `@vijaypjavvadi/pw-self-heal` as a
  second opinion), `test-design`, `summary` (renders the run report from the ledger), `jira`, and
  `tcg` / `synthdata` (site-specific, opt-in). Two of these are not dependencies: `synthdata` runs
  as a subprocess, `tcg` is a remote service — and enabling `tcg` sends story text to it.

Running your Playwright suite is **not** an MCP call — the Playwright server drives a browser, the
`pw` adapter runs your `playwright.config.ts`. The agent explores with the first and tests with the
second.

Five runtime dependencies: the Anthropic SDK, the MCP SDK, a YAML parser, and two of the author's own
packages, `@vijaypjavvadi/bdd2pw` (the generator) and `@vijaypjavvadi/pw-self-heal` (the locator
ranker). Everything else is Node's standard library — a runtime whose job is auditability should not
itself be a supply chain.

Wire formats and event shapes are in [TECHNICAL.md](docs/TECHNICAL.md); the engine pipeline, stage
by stage, is in [ENGINE_MAP.md](docs/ENGINE_MAP.md).

## Install

Requires Node 20+. Everything else attestqa uses (packages, services, the evaluation apps) is listed in [DEPENDENCIES.md](https://github.com/javvadivijayprasad/attestqa/blob/main/DEPENDENCIES.md).

In a project (as in "How to use it" above; run the command as `npx aqa`):

```bash
npm install -D attestqa
```

Or once for the whole machine, for the terminal route:

```bash
npm install -g attestqa
aqa --version
cd my-playwright-project
aqa init        # four questions; writes ai-quality.config.yaml and a .env to fill in
```

Or run it from a clone:

```bash
git clone https://github.com/javvadivijayprasad/attestqa
cd attestqa && npm ci && npm run build
node dist/cli.js --help
```

## From the terminal

The same work without the page. The full walk-through, for Jira and Azure DevOps, is the [user guide](docs/USAGE.md). In short:

1. **A Playwright project** for the site under test, whose `playwright.config.ts` reads
   `baseURL` from `AQA_APP_URL`. attestqa writes into it and nowhere else.
2. **`.env`** (never committed — `.env.example` lists the names): a model key
   (`ANTHROPIC_API_KEY`, or OpenAI / Azure OpenAI / gateway / local), your tracker
   (`JIRA_BASE_URL` + `JIRA_EMAIL` + `JIRA_API_TOKEN`, or `AZURE_DEVOPS_ORG_URL` +
   `AZURE_DEVOPS_PROJECT` + `AZURE_DEVOPS_PAT`), and a disposable test login
   (`AQA_APP_URL`, `AQA_APP_USER`, `AQA_APP_PASS`).
3. **`ai-quality.config.yaml`** — copy `examples/ai-quality.jira.config.yaml` or
   `examples/ai-quality.config.yaml` and set `scope.work_items` and `scope.urls`.
4. **Check** without spending anything:
   `aqa run "Write tests for SHOP-12" --config ai-quality.config.yaml --workspace ./my-playwright-project --dry-run`
5. **Run** it without `--dry-run`, approve the design when asked, then read the result:

```bash
aqa coverage --workspace ./my-playwright-project   # each story: design, tests, last result
aqa replay .aqa                                    # what happened in the latest run
aqa seed --schema db/schema.sql                    # optional: seed data for the app, from its schema
aqa index --config ai-quality.config.yaml          # optional: index your project's documents (agent.knowledge.paths)
aqa ask "What is the age limit?" --config ai-quality.config.yaml   # optional: ask those documents a question; uses your model
aqa eval --gold gold.json --ledger .aqa            # optional: score the document search, and recorded runs, against a gold file
```

## What it does today

- **Reads** a story from Jira or Azure DevOps, with its epic, sibling stories, sub-tasks, comments
  and the project's open bugs (read-only).
- **Designs** the tests — functional, security, accessibility, confirmation of known bugs — one item
  per test, and waits for a person to approve the design.
- **Writes** Playwright tests with bdd2pw: one feature file per epic, each scenario tagged
  `@story:<id>` and `@design:<Dn>`; a new story is added beside existing ones without touching them.
- **Runs and triages** the suite: environmental, flaky, a locator that matched nothing, a known bug
  reproducing as expected, or a possible defect — from evidence, with a confidence.
- **Repairs** locators from the page as it was when the test failed, with pw-self-heal ranking the
  same candidates as an independent second opinion.
- **Verifies** that the tests match the approved design, and **records** everything in a ledger:
  `aqa replay` renders a run, `aqa coverage` shows each story's design-to-result trace, and
  `aqa check-rules` re-judges past runs against today's rules.
- On Azure DevOps it links test cases to the story and posts a summary counted from the ledger; on
  Jira, where there are no test cases, the tagged scenarios are the record.

## What it will not do

Deliberate limits, not missing features:

- **It cannot operate your application.** It may navigate, snapshot, search and screenshot, to find
  real selectors. Click, type, fill and press are never classified, so they cannot be called. The
  only thing that interacts with your app is the test suite it writes.
- **It cannot edit a work item's fields.** It can create bugs (and, on Azure DevOps, test cases and
  comments), each after you approve. It cannot
  rewrite the acceptance criteria it is being verified against — an agent that can edit its own
  requirements is not auditable.
- **It cannot delete anything.** `destructive` refuses by default and destructive-looking tool names
  are raised to that class regardless of how they are declared.
- **It cannot write outside its workspace.** Every filesystem path resolves under the folder you
  point it at.
- **It does not publish test results to Azure Test Plans.** Creating a test _case_ works on a Basic
  licence; a test _plan_ or _suite_ needs the paid Test Plans access level. Set
  `capabilities.test_plans: false` and the run records what it could not check rather than failing.

## Documentation

| doc                                        | for                                                      |
| ------------------------------------------ | -------------------------------------------------------- |
| [User guide](docs/USAGE.md)                | installing, configuring, running, approving, results, VS Code |
| [Adoption](docs/ADOPTION.md)               | what a team has to change, who does it, in what order    |
| [Roadmap](https://github.com/javvadivijayprasad/attestqa/blob/main/ROADMAP.md) | what ships each month |
| [Architecture](docs/ARCHITECTURE.md)       | the design decisions, and the trade-offs behind them     |
| [Technical](docs/TECHNICAL.md)             | components, contracts, event shapes, extension points    |
| [Releasing](docs/RELEASING.md)             | cutting a version and publishing it                      |
| [Versions](docs/VERSIONS.md)               | what is published where, and what 2.0.x means            |
| [CHANGELOG](CHANGELOG.md)                  | every change, with the observed failure that prompted it |

## Status

**attestqa 3.1 (December 2026).** Jira and Azure DevOps, any
model your company uses, a local web page (`aqa serve`), the CLI and a VS Code extension. Stories run end to end against a live Jira
project and OWASP Juice Shop; the runtime, governance rules, ledger, replay, coverage and verifier
are covered by more than 750 tests, including a golden fixture that fails CI on any drift in the
event shapes. What comes next is in the
[roadmap](https://github.com/javvadivijayprasad/attestqa/blob/main/ROADMAP.md).

The event shapes, CLI flags, exit codes, config schema and approval file format are a contract —
changing any of them is a MAJOR version bump.

## Contributing

Issues and pull requests are welcome, particularly: another issue tracker behind the same skill
interface, another test framework behind the `pw` adapter, and reports of what the governance
defaults get wrong in a real team.

```bash
npm ci
npm run typecheck && npm test && npm run lint && npm run build
npm run fixture:make && git diff --exit-code   # the golden ledger must not drift
```

## Citation

If you use this in published work, cite it with the metadata in
[`CITATION.cff`](CITATION.cff) — GitHub renders a "Cite this repository" button from it, and most
reference managers import it directly.

Vijay Prasad Javvadi, Independent Researcher, Plainsboro, NJ, USA · ORCID
[0009-0004-1192-6906](https://orcid.org/0009-0004-1192-6906).

Archived on Zenodo: [10.5281/zenodo.22758875](https://doi.org/10.5281/zenodo.22758875) (all versions; each release also has its own DOI).

## License

MIT.
