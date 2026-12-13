# Roadmap

attestqa ships on the **15th of every month**. A release ships with whatever is finished and tested;
unfinished work moves to the next month and the release notes say so. The full plan, with hours and
risks, is the frozen `Docs/baseline/05_Implementation_Plan.pdf`.

**Version numbers.** One line, everywhere: the product release (GitHub tag, release notes), the
engine on npm (`attestqa`) and the VS Code extension (`attestqa-vscode`) carry the same number. A new
major for each kind of testing, a new minor for each feature release, a patch for fixes. The 2.x line
is web testing (the engine became 2.0.0 when the ledger format changed); API testing opens 3.x, the
web version 4.x, security 5.x, ETL 6.x. Decided 3 Nov 2026 (ADR-005); the earlier scheme with a
separate product number is withdrawn.

---

## 2.x — web testing

From a user story in **Jira or Azure DevOps** to governed Playwright tests.

- Reads the story, epic, sibling stories, sub-tasks, comments and open bugs.
- Proposes a **test design** (functional, security, accessibility, confirmation) that a person
  approves before any test is written.
- Writes Playwright tests with bdd2pw into your own project, one feature file per epic, every
  scenario tagged to its story and design item; adds new stories beside existing ones without
  touching them.
- Runs the suite, triages failures, and repairs broken locators from the page as it was when the
  test failed — with pw-self-heal as an independent second opinion. Nothing is applied that the
  rules have not checked.
- Refuses, in code, any change that would make a failing test pass by weakening it.
- Writes every step to a ledger; `aqa replay` renders it, `aqa coverage` shows each story's design,
  tests and results, `aqa check-rules` re-judges past runs against today's rules.
- Any model your company already uses: Anthropic, OpenAI, Azure OpenAI, a local model, or your own
  gateway.
- **VS Code extension**: run a story, approve the design in the editor, see coverage and runs.

### Shipped

- **2.0.0 / 2.0.1** (22 Oct 2026) — the engine, the CLI and the VS Code extension.
- **2.0.2 / 2.0.3** (3 Nov 2026) — the fixes found by the October evaluation of 2.0.1 (108 runs).
- **2.1.0** (5 Nov 2026) — organization-scoped Anthropic keys (`ANTHROPIC_WORKSPACE_ID`), a
  configurable per-call output cap (`agent.budgets.max_output_tokens`), the synthdata generator
  wired into the data-isolation story behind `SYNTHDATA_CMD`, and the rest of the October
  evaluation's fixes. See `packages/core/CHANGELOG.md`.
- **2.2.0** (10 Nov 2026) — company sign-in + Bedrock: keyless sign-in with Microsoft Entra ID or
  AWS SSO, and Amazon Bedrock as a provider. Each is a plug-in the config names, installed only by
  the projects that need it (`@attestqa/auth-azure`, `@attestqa/auth-aws`,
  `@attestqa/provider-bedrock`).
- **2.3.0** (15 Nov 2026) — generated test data: for a form field whose limits the story states,
  the boundary and invalid values come from a generator (`synthdata.examples`) and are written as
  one Scenario Outline with an Examples table; `aqa seed` generates seed data for the application
  from its schema (loading it stays a project step). Both are off until `SYNTHDATA_CLI` is set.
  With it, the fixes found by end-to-end runs on the three test applications.
- **2.4.0** (20 Nov 2026) — project documents: the agent searches the project's own documents
  (`aqa index`, `docs.search`) for a value the story does not state and cites the passage; the
  citation is checked in code and shown at approval. With it, `aqa eval` and its one-page report
  (`--html`), which compare runs with the search off and on against a gold file. Off until
  `agent.knowledge.paths` is set and `docs` is in `--servers`; the search needs no model or key.
- **2.5.0** (1 Dec 2026) — tracker seam: the rules that judge a proposed bug, the end-of-run
  settlement and the approval prompt read one tracker-neutral description of the bug, with no
  change in what is refused (proven by replaying the recorded runs). A Jira run is told what to
  fix in Jira's words, and the defect profile can be built from Jira
  (`--skill defect-profile --tracker jira`). Smaller than first planned: an audit showed the bug
  rules already applied to both trackers.
- **2.6.0** (3 Dec 2026) — approved locator repairs: with `agent.approve_repairs` set to
  `on-disagreement` or `always`, a locator repair waits for a person, who sees the failed locator,
  what each of the two rankers picked and their scores, the other tests failing on it, and the old
  and new text. A denial leaves the test failing and reported. Off by default. With it, two fixes
  found by testing it: the healer ranks the controls of the whole page, and a locator inside an
  assertion line can be repaired while a design is being completed.
- **3.0.0** (7 Dec 2026) — one release for what was planned as 2.7.0 to 2.11.0: memory across
  runs, the local web page (`aqa serve`) with settings, responsive, cross-browser and visual
  tests, steps and tokens reserved for repair, and the agent split. Each is off until a project
  asks for it. What is in it and what is not is in the next section.
- **3.1.0** (8 Dec 2026) — what the first user test of 3.0.0 asked for: the web page set up and
  used without a terminal (Set up, Documents, approvals in plain words, the Playwright report),
  test cases shown as Given / When / Then, a bug filed under its story with its evidence on Azure
  DevOps and on Jira, and the fixes from the end-to-end runs on both trackers. It took the number
  this roadmap had proposed for the performance smoke, which moves one release on (below).
- **3.1.1** (9 Dec 2026) — the Set up screen as a new user met it in a Playwright project of
  their own: a refused save is said at the field it is about, one Save button that then offers
  the next step, a refused key says why, and a screen closed until set-up links to Set up.
- **3.1.2** (9 Dec 2026) — the runs of the same full test: a test file an edit broke is not run
  again unchanged, the edit that broke it is refused, the tests a stopped run left can be
  repaired by the next run, a run that stopped says what to do next (which file, what to delete,
  when to change the model, what to correct on Set up), the result shown is the whole suite's,
  and Set up shows and saves values on a project that is already set up.
- **3.1.3** (9 Dec 2026) — what the reports say a run used: token totals count each model turn
  once, and the cache share and the cost are right for OpenAI-format models.
- **3.1.4** (10 Dec 2026) — no code change: the README on npm says how to use attestqa step by
  step, and links to the demo video.
- **3.1.5** (10 Dec 2026) — the first paid runs of the 3.0.0 parts (responsive, cross-browser,
  visual, the agent split, the stopped-run repair) and what they found: an approved image counts
  as a change, so the suite runs again; tests a stopped run left can be repaired when the next
  run only executes them; the responsive and visual kinds are not left out of a design; a run the
  provider's safety check ended says what to do. With it, the token budget counts the whole
  prompt of each turn on every provider, and `aqa eval` knows the list prices of gpt-5.5 and
  gpt-4o.
- **3.2.0** (11 Dec 2026) — your own scenarios at the design approval: in the web page, a person
  adds scenarios in Given / When / Then beside the cases the model proposed; they are checked by
  the same rules, approved with the design, written as tests, and marked as added by the
  reviewer in the coverage and the tracker record. Off by default (`own_scenarios`). With it, a
  corrected design approved after another one was in force counts as changed, so its tests are
  rewritten. Shown by a paid run with gpt-5.5 on SauceDemo; the corrected-design fix is shown by
  replaying the run that found it, not yet by a paid run.

### 3.0.0, one release for five planned ones

Decided by the maintainer on 5 Dec 2026 (`research/decisions/ADR-009-one-release-3-0-0.md`): what
the plan of 12 Nov had as 2.7.0 to 2.11.0 ships as one release, **3.0.0**. API testing and the
stages after it move up one major each. Everything in the table shipped on 7 Dec 2026,
and each new setting is off by default: a project that sets none of them runs as it did on 2.6.0.

| In 3.0.0 | What it is | Planned as |
| --- | --- | --- |
| **Memory across runs** | Facts rebuilt from past run ledgers (a flaky test, which tests belong to a story, a repair that worked, a repair a person denied), shown by `aqa memory` and read by a run through one governed, read-only tool; the model cannot write a fact. | 2.7.0 |
| **Local web page** | `aqa serve` runs attestqa behind a browser on `127.0.0.1`; nothing leaves the machine. Seven screens: new run, run and approval, runs, coverage, evaluation, memory, settings. A run started there is an ordinary `aqa run`. | 2.8.0 |
| **Responsive and cross-browser tests** | Two kinds of test a project can ask for: the story's page at the widths that matter, and the same test in each browser the project runs, reported per browser. | 2.8.0 |
| **Budget reservation** | Steps and tokens kept for the repair stage, so a stage that gets stuck cannot leave a broken locator without a turn. | 2.9.0 |
| **Settings in the web page** | The kinds of test, the budget and the approvals edited in the browser, shown as a change to the config file before it is saved. Never keys or passwords. | 2.9.0 |
| **The agent split** | With `agent.agents: split`, author, implement, execute and defect agents each have their own tools and steps, as the repair agent already has; a budget and a model per agent. | 2.10.0 |
| **Visual check** | A page compared with an image a person approved. No run creates or changes an approved image by itself. | 2.11.0 |

Planned for those releases and **not in 3.0.0**:

- **Vector search in the engine.** The embedder plug-in (`@attestqa/embedder-bedrock`) was built on
  4 Dec 2026, but no engine version loads an embedder yet. So 3.0.0 has no lookup of similar past
  failures and no combined keyword-and-vector document search; memory answers by test, locator and
  story, from the ledgers. The plug-in stays unpublished until an engine version uses it.
- **The memory evaluation**: the same stories run with memory off and on, to show whether steps,
  cost and wrong bug reports go down. It needs paid runs and has not been done.
- **A paid run of the new parts.** The kinds, the visual check and the agent split are tested by
  unit tests, by replaying recorded runs and through the real CLI and Playwright with a scripted
  model. A model designing tests of the new kinds, or working under the split, has not been run.
  (Done on 10 Dec 2026, with gpt-5.5 on SauceDemo; what the runs found is fixed in 3.1.5.)

### After 3.2.0 — still web testing

| Release | Feature | Planned as |
| --- | --- | --- |
| v3.3.0 | **Domain SME, part 1: ask the documents** — PDF and API documents (OpenAPI) are read beside Markdown, text and Word. The Domain SME tab answers a typed question from the documents: each sentence quotes the passage it rests on, the quote is checked in code, and "not covered" is said when the documents do not say. Every passage is marked specified or observed. | new (12 Dec 2026) |
| v3.4.0 | **Domain SME, part 2: more sources** — Confluence Cloud pages; old test cases from Azure DevOps Test Plans and spreadsheets; the existing test repository read by a parser into a catalogue of pages, locators, steps and flows; search by meaning beside search by words. | new (12 Dec 2026) |
| v3.5.0 | **Domain SME, part 3: design and scripts use it** — the design step asks the knowledge base a fixed list of tester questions for each acceptance criterion and shows the passages each test case rests on; the script step is given the part of the catalogue its test needs; a locator is tried on the live page before it is trusted; screen pictures. | new (12 Dec 2026) |
| v3.6.0 | **Domain SME, part 4: the running application** — what the tool sees when it walks the application joins the knowledge base as observed knowledge. This is the exploration half of what was planned as 2.13.0. | 2.13.0, in part |
| after 3.6.0 | **Choose the script file** — on the design approval screen, the tests go to a new `.spec.ts` file or an existing one. The feature file stays the epic's. Needs its own decision record first. | 3.3.0 in the plan of 10 Dec 2026 |
| after 3.6.0 | **Performance smoke** — a page must load and respond within a time stated by the story or a document. | 2.12.0 |
| after 3.6.0 | **Requirements review** — a story is reviewed for gaps before a test is designed. The questions the documents did not answer, shown from 3.5.0, are its first part. Web testing complete. | 2.13.0, in part |

The maintainer changed this order on 12 Dec 2026: 3.3.0 to 3.6.0 are the Domain SME, a knowledge
base of the application under test that a person can ask and the design step uses. The design is
`research/decisions/ADR-010-domain-sme-knowledge-base.md`, proposed on 13 Dec 2026 and not yet
confirmed in its details; no code is written. The application's source code is not read. The
numbers of the last three rows are not set. 3.2.0 shipped on 11 Dec 2026.

Migrating an existing Selenium suite is a separate standalone tool, **sel2pw**
(`npx @vijaypjavvadi/sel2pw convert`), not a subcommand of attestqa: convert with it, then run
attestqa on your next story — route B adds governed tests beside the converted ones.

The order of the features was set on 12 Nov 2026; the reasons and the design for 2.4.0 are in
`research/decisions/ADR-008-project-document-retrieval.md`.

---

## Later stages

Each is one major later than in the plan of 12 Nov. The dates of that plan were tied to the old
numbers and are not carried over; a date is set when a stage is next.

| Release | Headline | Planned as |
| --- | --- | --- |
| **v4.0.0** | **API testing** | 3.0.0 |
| v4.1.0 | API exploration; contracts from traffic | 3.1.0 |
| **v5.0.0** | **Web version of attestqa** (hosting, accounts, multi-user approvals) | 4.0.0 |
| v5.1.0 | MCP and multi-user approvals | 4.1.0 |
| **v6.0.0** | **Security testing** | 5.0.0 |
| v6.1.0 | Active scanning | 5.1.0 |
| **v7.0.0** | **ETL testing** — all four kinds of testing | 6.0.0 |

Changes to the plan are recorded as decision records in `research/decisions/`.

## Ideas and requests

Open an issue with the label `idea`. What gets built is decided by what users of the current
release run into — the troubleshooting section of the user guide is mostly made of such cases.
