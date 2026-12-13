# ADR-010 — The Domain SME: a knowledge base of the application under test, from 3.3.0

Date: 2026-12-13 · Status: proposed; the direction was agreed by the maintainer on 12 and 13 Dec
2026, the details below are for the maintainer to confirm before any code

## Context

Since 2.4.0 a run can search the project's documents (ADR-008): files are cut into passages, a
keyword search finds five of them when a story names a rule without its value, and a value taken
from a passage must quote it. 3.1.0 added the Documents screen. That is a lookup made in the
middle of one story. It reads Markdown, text and Word files only, and it answers no question a
person types.

On 12 Dec 2026 the maintainer changed the plan for 3.3.0. The aim is a **Domain SME**: the tool
learns the application before any story arrives, the way a new tester reads the specifications
and the old tests before writing a test of their own. A person can ask it questions ("What is the
logic behind creating car insurance?", "Give me the steps to create a new user"), and the test
design step asks it too, so the proposed test cases fit the application and not only the story.

Two research reports were written for this decision and are its sources (see the end): one on
which kind of retrieval fits, one on how old test cases and an existing test repository can be
used.

## Decision

### 1. The roadmap changes

3.3.0 to 3.6.0 become the Domain SME, in four releases. Choosing the script file and performance
smoke, which were 3.3.0 and 3.4.0, move behind it.

| Release | What it adds | What a person can do after it |
| --- | --- | --- |
| 3.3.0 | PDF and API documents (OpenAPI) beside Markdown, text and Word. Every passage marked specified or observed (§3). The Domain SME tab: ask a question, get an answer in which each sentence quotes a passage. "Not covered" when the documents do not say. A record of every question. A whole section returned when the hit is part of a numbered procedure. A gold set of questions and its measurement. | Ask the documents a question and trust where the answer came from. |
| 3.4.0 | Confluence Cloud pages. Old test cases from Azure DevOps Test Plans and spreadsheets. The existing test repository read into a catalogue (§7). Search by meaning beside search by words (§5). | Ask about flows nobody wrote down, and see the pages, locators and steps the project already has. |
| 3.5.0 | The design step asks the knowledge base a fixed list of tester questions for each acceptance criterion (§6). The script step is given the part of the catalogue its test needs, and code checks what it wrote (§8). A locator is tried on the live page before it is trusted. Screen pictures. | Approve a design that shows which passages each test case rests on, and what the documents did not answer. |
| 3.6.0 | What the tool sees when it walks the running application, as observed knowledge. | Compare what the documents say with what the application does. |

Two changes against the order the reports proposed. Returning a whole section moves into 3.3.0,
because "give me the steps" is one of the two questions the maintainer named and it needs no
search by meaning. The repository catalogue of 3.4.0 must work without search by meaning, so a
site that sends nothing to an embedding service still gets it.

### 2. Sources

| Source | From | Read how | Class |
| --- | --- | --- | --- |
| Specification files: Markdown, text, Word | today | as now | specified |
| PDF | 3.3.0 | text layer only, page number on every passage; a page with no text is listed as not read | specified |
| API documents (OpenAPI) | 3.3.0 | one record for each operation and each named schema; found by operation as well as by words | specified |
| Confluence Cloud pages | 3.4.0 | by space or page tree, page id and version kept | specified |
| Old test cases | 3.4.0 | Azure DevOps Test Plans, and spreadsheets; one record a case with its steps, its age and its last result | observed |
| The existing test repository | 3.4.0 | by a parser, no model (§7) | observed |
| Screen designs and pictures | 3.5.0 | found by file name and the text around them; the picture goes to the model when it is used | observed |
| The running application | 3.6.0 | what the tool's own browser records | observed |

**The application's source code is not a source.** The maintainer took it out on 12 Dec 2026.

### 3. Principles

The six principles of ADR-008 §3 stand: the model is given documents only in a recorded step, the
model writes to no store, agent output is never indexed, the feature is off unless configured,
keyword search is in the core with no model and no key, and the story wins. Four are added.

7. **The documents are the evidence. Nobody approves a fact.** The knowledge base holds passages
   and catalogue entries, each with its file and place. It holds no list of facts a model
   extracted, so there is nothing for a person to approve and nothing a model wrote that could
   later be cited as if a document said it. Decided by the maintainer on 12 Dec 2026.
8. **Specified or observed.** A passage from a specification, a Confluence page or an API document
   says what the application should do. An old test case, a script, a picture or the running
   application shows what it did when someone looked. Every passage carries one of the two words
   and every screen shows it.
9. **An expected result comes from the story, then from a specified passage, never from an
   observed one.** An old test can hold a bug as its expected result. Observed knowledge tells
   the tool how to reach a state, which screens exist and what is already tested.
10. **A sentence without a quote is not shown.** An answer is a list of sentences, each with the
    passage it rests on and the words copied from it. Code checks that the words are in that
    passage. A sentence that fails is dropped, and an answer with no sentence left is "not
    covered".

### 4. Which kind of retrieval

Plain passage retrieval. The methods that build a graph or a tree of summaries (GraphRAG,
LightRAG, RAPTOR) store text a model wrote and return it as evidence, which principle 7 rules
out; on a few thousand passages they also lose to plain retrieval on questions of fact and cost
more to build.

- Passages are cut where the document's own structure cuts them: headings, table, numbered
  procedure, operation, test case. The heading path is put in front of the passage text by code.
- A hit inside a numbered procedure or a table brings its whole section.
- Fifteen to twenty passages go to the model for an answer, not five. The five-passage limit of
  `docs.search` inside a run stays until 3.5.0.
- Not built unless the gold set (§10) shows a need: a reranking model, a loop in which the model
  searches again, a model-written summary in front of each passage.

### 5. Search by meaning (3.4.0)

As ADR-008 §9 set out: an embedder is a plug-in, the vectors are in one flat file, the comparison
is exact, and the two rankings are joined by reciprocal rank. No vector database.

- **Default embedder: OpenAI `text-embedding-3-small`**, for a project whose runs already use an
  OpenAI key. The passages then go to the company that already receives the run's prompts. About
  one to three cents to index a project of 2,000 to 5,000 passages at the list price of 9 Dec 2026.
- `@attestqa/embedder-bedrock` (Titan v2) stays for sites that use AWS only, and is published
  with 3.4.0.
- A local embedder, which sends nothing anywhere, is the next plug-in after that.
- With no embedder the tab and the runs use keyword search, as in 3.3.0.

### 6. The two users of the knowledge base

**The Domain SME tab.** It takes the place of the Documents screen and holds what that screen
held. A question is searched by code, the passages found go to the model in one call, and the
answer comes back as sentences with quotes (principle 10). The tab has no tools to give the
model, so a passage that holds instructions can at worst produce a sentence, and that sentence
still needs a quote. Before the model is called, the tool answers "not covered" by itself when no
passage scores above a floor set from the gold set. Each question is written to a record with the
passages given, the answer, what the checks dropped, the tokens and the cost. A question uses the
project's model key from `.env`, and the page says so before the first one is asked.

**The design step (3.5.0).** For each acceptance criterion the tool asks a fixed list: the rules
and limits on the fields involved; what must be true first and how to get there; valid, invalid
and boundary values; other features that share the data or the screen; roles and permissions;
tests that already cover the area. The answers, with their passages and their "not covered"
results, go into the design prompt. At the approval each test case shows the passages it rests
on and their class, a mark when it rests on none, and the questions the documents did not answer.
The list is fixed so that the cost of a story can be stated before it runs.

### 7. The test repository is read by a parser

A test repository is code, so it can be read exactly, with a file and line for every entry and no
model call. The catalogue holds: pages; elements with their locator, a quality tier (role and
label first, generated CSS and XPath last) and whether the locator could be read in full; the
methods of page objects; reusable steps; the ordered actions of each test; the shape of test data
without its values; and which flows have a test.

- **Reaching it.** A folder on this computer first: no new credential, and the tool runs reading
  git commands only. It never runs the repository's code. GitHub and Azure DevOps Repos by a
  separate read-only token come after; the tracker token is not widened.
- **Keeping it current.** One git comparison a sync; only changed files are read again.
- **Secrets.** Test repositories hold passwords and saved sign-ins. Files are named by an allow
  list, scanned on this computer, and a secret is replaced before anything is indexed or sent.
- **Age.** A test shows when it last changed and, where a result file or the tracker gives it,
  when it last passed. A locator from the catalogue is a hint until it has been tried on the live
  page (3.5.0).

### 8. What the script step gets (3.5.0)

One test at a time: the pages, methods, steps and locators that test touches, and one or two
passing tests as examples of the project's style. After the model writes, code checks that every
helper, step, fixture and import it used exists, and marks a new step or locator that nearly
matches an existing one. The engine already refuses a repair that loses an assertion; that rule is
not loosened.

### 9. Old test cases

One record a case: title, preconditions, steps, expected results, the story it links to, its age
and last result. Azure DevOps Test Plans and spreadsheets in 3.4.0, because the token and the
export format are already known. Xray, Zephyr and TestRail follow when their interfaces have been
confirmed on the vendors' own pages; the report could not confirm two of the three.

### 10. Measuring it

A gold file of about fifty questions for one test application, ten to fifteen of them with no
answer in the documents. Measured for each release: whether the right passage is among those
found, the share of sentences whose quote is verified, and whether "not covered" is said when it
should be and only then. 3.5.0 adds a paired comparison: the same stories designed with the
knowledge base and without it. No published study has made that comparison, so attestqa's own
numbers are the only ones it will have.

### 11. Cost

Reading, cutting, the keyword index, the catalogue and every check call no model. A typed
question is one or two model calls over about twenty passages. A story in 3.5.0 adds the fixed
questions for each criterion. Neither is quoted in dollars here: the figure is taken from the
price list on the day and given to the maintainer before any paid run.

## Alternatives considered

- **A list of extracted facts that a person approves.** Offered and not taken (principle 7): it
  adds a review nobody has time for and a store of model-written text.
- **GraphRAG, LightRAG, RAPTOR.** §4.
- **Reading the test repository with a model.** Costs money for every file, gives no line
  numbers that can be trusted, and can invent a method that is not there. A parser does neither.
- **The whole document set in one prompt.** Works for a small project and costs many times a
  retrieval answer for each question. Not built; it may come back as an option.
- **The application's source code as a source.** Taken out by the maintainer.

## Consequences

- Every new setting is optional. A project that names no source runs as it does on 3.2.0. The
  names of the settings are fixed in each release's own plan, not here.
- The passage format gains a class and, for some sources, a page or a version. The index is
  rebuilt by `aqa index` once after the upgrade; a citation in an old ledger still reads.
- The Documents screen becomes the Sources part of the Domain SME tab.
- The web page makes a model call outside a run for the first time. It is recorded, it has a
  cost limit, and it can be turned off.
- 3.3.0 is an engine change only where `docs.search` meets the new passage fields; the fix
  protocol of ENGINE_MAP §10 applies there and ENGINE_MAP is updated in the same change. The tab
  and the question record are outside the pipeline, as `aqa index` and `aqa eval` are.
- Guided exploration, the last row of the old plan, is now 3.6.0 in part. Requirements review is
  served in part by the unanswered questions of 3.5.0.

## Not decided here

- The numbers for choosing the script file and for performance smoke. They follow 3.6.0 unless
  the maintainer puts one between.
- Dates. None is set.
- Whether the embedder of 3.4.0 is moved forward into 3.3.0.
- Xray, Zephyr and TestRail; a reranking model; the local embedder's release.
- Microsoft's own page gives two end dates for Azure DevOps global access tokens, 1 Dec 2026 and
  27 Jan 2027. Which kind of token an attestqa Azure DevOps project uses has to be checked
  before 3.4.0 reads Test Plans with it.

## Decisions taken with the maintainer on 12 and 13 Dec 2026

1. 3.3.0 is the Domain SME, not the choice of script file.
2. The sources are specifications, Confluence pages on Atlassian Cloud, API documents, screen
   designs and pictures, old test cases and the existing test repository.
3. The application's source code is not a source.
4. Facts are not approved; the documents are the evidence.
5. The tab answers typed questions.
6. The design step uses the knowledge base.
7. "Ok, design" on 13 Dec 2026, after both reports: this record and a prototype of the tab, for
   approval before code.

## Sources

- `reports/Domain SME RAG for test design.md` (12 Dec 2026): the kinds of retrieval, the
  embedders, the evidence on retrieval for test design, cutting and quote checking. Each figure
  is marked there as read on the source's page or taken from a summary.
- `reports/Domain SME test repo knowledge.md` (13 Dec 2026): reading a test repository and old
  test cases, reaching and syncing them, and the evidence on reusing tests.
- The prototype of the tab: `research/decisions/ADR-010-prototype-domain-sme-tab.html`, with
  invented example data.
