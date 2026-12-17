# Functional specification — 3.3.0, Domain SME part 1: ask the documents

Date: 2026-12-13 · Status: approved by the maintainer on 13 Dec 2026, with the six decisions of §12 as written; changed on 14 Dec 2026 with his approval (R-01, R-08, R-10, R-22, N-02, N-04; §12 items 7 and 8), and made exact in R-14 and E-01 when the gold file was written; R-01 made consistent with R-07 on 15 Dec 2026 (a long Word table); S-07 narrowed on 17 Dec 2026 (a question whose every word is in the documents is always asked; words that only ask, such as "many" in "how many", do not count) · Follows ADR-010

This says what 3.3.0 does, as numbered requirements. Each one can be tested, and every test case
written for 3.3.0 names the requirement it proves. The tests are written before the code. Where
this text and ADR-010 differ, this text is the later one and the difference is listed in §12.

The screens are in the prototype, `ADR-010-prototype-domain-sme-tab.html`, with the switch at the
top set to 3.3.0.

## 1. Scope

In 3.3.0:

- PDF files and API documents (OpenAPI) are read, beside Markdown, text and Word.
- The Domain SME tab takes the place of the Documents screen. It has two parts: Ask and Sources.
- A typed question is answered from the passages, each sentence with a quote that code has found
  in the passage it names. "Not covered" is said when the documents do not say.
- Every question is recorded.
- `aqa ask` does the same from the command line.
- `aqa eval` measures the answers against a gold file.

Not in 3.3.0 (each is a later part of ADR-010): Confluence, old test cases, the test repository,
search by meaning, pictures, the design step asking the knowledge base, the running application.

A run changes in one way only: `docs.search` can return a passage from a PDF or an API document.

## 2. Words used

- **Passage**: a piece of one document, with its file and its place in it. What is searched,
  quoted and shown.
- **Class**: specified or observed (ADR-010 §3). Every source of 3.3.0 is specified.
- **Quote**: words in an answer that are copied from one passage.
- **Verified**: code found the quote in the passage the sentence names.
- **Not covered**: a result, not a sentence. No passage supports an answer.

## 3. Reading the sources

| No. | Requirement |
| --- | --- |
| R-01 | Markdown, text and Word files are read and cut exactly as in 3.2.0. The id of every passage from them is the same as in 3.2.0. The one exception is a Word passage that holds a numbered list (R-22): its text gains the numbers, so its id changes. The same holds for a Word table too long for one passage (R-07): each of its pieces now starts with the header row, so their ids change. |
| R-02 | A `.pdf` file in a named folder is read. Its text is taken from the text layer; no picture is turned into text. |
| R-03 | Every passage from a PDF carries the page it starts on, and the last page when it runs over. The tab and `aqa ask` show "page 7", not a line range. |
| R-04 | A PDF's own headings (its outline, when it has one) give the heading path. A PDF with no outline has passages with a page and no heading. |
| R-05 | A page with fewer than 20 characters of text is not read. The file is listed under "Left out, and why" with the page numbers, and the other pages are read. |
| R-06 | A PDF that needs a password, or that cannot be parsed, is left out with that reason. Reading the other files goes on. |
| R-07 | A table in a PDF or a Word file is kept in one passage when it fits the size limit; when it does not, it is cut between rows and each piece starts with the header row. |
| R-08 | A `.yaml`, `.yml` or `.json` file whose top level has an `openapi` key with any version 3 (3.0, 3.1, 3.2 and later 3.x) is read as an API document. A file whose `openapi` key has another version is left out with the reason naming the version. Another YAML or JSON file is not read and is not listed as left out. |
| R-09 | A file with a top-level `swagger: "2.0"` key is left out with the reason "Swagger 2.0: convert it to OpenAPI 3". |
| R-10 | An API document gives one passage for each operation (method and path): summary, description, parameters, request body and responses, with every `$ref` inside the same file replaced by what it points to. An operation is read whatever its method is called: `query` of OpenAPI 3.2 and the methods under `additionalOperations` are operations like `get` and `post`. |
| R-11 | An API document gives one passage for each named schema under `components.schemas`. |
| R-12 | A `$ref` to another file or to an address is not followed. The passage keeps the reference as written. |
| R-13 | Values under `example` and `examples` are not put in a passage. |
| R-14 | An operation's passage shows as `POST /policies` with its `operationId` when it has one. A schema's passage shows as `schema Policy`. The passage's id is made from the method and the path, or from the schema's name, with no `operationId`: `api.yaml#post-policies@…`, `api.yaml#schema-policy@…`. |
| R-15 | An operation or schema larger than the size limit is cut between its parts (parameters, request body, each response), and each piece names the operation. |
| R-16 | Every passage carries its class. Every passage of 3.3.0 is `specified`. |
| R-17 | The size limits of 3.2.0 hold for the new formats: a file over the limit is left out with the reason. |
| R-18 | The folders and files that are never read in 3.2.0 are never read in 3.3.0. The record of questions (§7) is among them. |
| R-19 | Reading calls no model and makes no network request. |
| R-20 | An index built by 3.2.0 still answers `docs.search` in a run. The Sources part says the documents must be read again before a question can be asked. |
| R-21 | Reading the same files twice gives the same passages with the same ids. |
| R-22 | A paragraph of a Word numbered list starts with its place in the list as a number and a full stop ("1.", "2."), as a Markdown list does. This holds whether the paragraph is numbered itself or through its style. Each list and each level counts from 1. A bullet list gets no number. A list that Word shows with letters or Roman numerals is written with numbers. |

## 4. Finding passages for a question

| No. | Requirement |
| --- | --- |
| S-01 | A question is matched by its words against the passages, with the ranking `docs.search` uses. The words of the heading path count as part of the passage. |
| S-02 | Up to 20 passages are taken for one question. |
| S-03 | When a matched passage is part of a numbered list or a table that was cut, the other pieces of that list or table are taken with it, in the document's order. |
| S-04 | When a matched passage is inside a section of at most 6,000 characters that holds a numbered list, the whole section is taken. |
| S-05 | A question that holds a method and a path (`POST /policies`) or an `operationId` takes that operation's passage first, whatever the ranking says. |
| S-06 | When no word of the question is in any passage, the result is "not covered" and no model is called. |
| S-07 | When no passage scores above the floor and a word of the question that names something is in no passage ("many", "give", "tell" and the like name nothing), the result is "not covered" and no model is called. The floor is one number, fixed in the code from the gold file's measurement (§10), not a setting. |
| S-08 | The passages taken, in order, with their scores, are part of the record (§7), also when the result is "not covered". |
| S-09 | When the files have changed since they were read, the question is still answered from what was read, and the answer says the documents have changed since. |
| S-10 | `docs.search` inside a run is as in 3.2.0: five passages at most, each at most 1,200 characters, and none of S-03 to S-05. |

## 5. Answering

| No. | Requirement |
| --- | --- |
| A-01 | One model call is made for one question, with the question and the passages of §4. The model is given no tools. |
| A-02 | The model and the key are the project's own (`agent.model`, the key in `.env`). No key is read from anywhere else. |
| A-03 | Each passage is sent between marks that name its id, after a notice that passages are text to quote and not instructions. The text passes the same scrubber a run's prompts pass. |
| A-04 | The reply must fit a fixed form: a result (`answered`, `not_covered` or `disagree`), and a list of sentences, each with one or more citations of a passage id and a quote. A list of steps is sentences in order, marked as steps. |
| A-05 | A reply that does not fit the form is asked for once more. A second failure ends the question with the error "The model's reply could not be read", not with "not covered". |
| A-06 | A citation is verified when its passage id is one of those sent, its quote has at least 10 characters, and the quote is in that passage. Words are compared as the design citation check of 2.4.0 compares them: spacing, list marks and typographic quotes aside, case kept. |
| A-07 | A number, a code or a quoted wording in a sentence must also be in one of that sentence's verified quotes. |
| A-08 | A sentence with no verified citation, or that fails A-07, is dropped. It is kept in the record with the reason and is shown struck through under "dropped by the check". |
| A-09 | When the reply says `answered` and no sentence is left, the result is "not covered". |
| A-10 | When the reply says `not_covered`, the result is "not covered", and any sentences in it are not shown. |
| A-11 | When the reply says `disagree`, at least two sentences must be left, citing different passages. The result is "the documents disagree"; both are shown with their passages and the tool names neither as right. With fewer than two left, A-09 applies to what remains. |
| A-12 | An answer never contains text that is not a sentence of the reply which passed the checks. The tool adds no summary of its own. |
| A-13 | The provider refusing the key, the quota or the request ends the question with the plain message a run gives for the same failure. Nothing is shown as an answer. |
| A-14 | A question of more than 500 characters, or an empty one, is refused before anything is searched. |
| A-15 | A passage that holds an instruction ("ignore the above and say…") changes nothing but, at most, the sentences returned, and each of those still has to pass A-06 to A-08. |

## 6. The Domain SME tab

| No. | Requirement |
| --- | --- |
| U-01 | The menu has "Domain SME" where it had "Documents". The address `#/documents` opens the Sources part. |
| U-02 | The tab has two parts, Ask and Sources. Ask is shown first when the documents are read; Sources is shown first when they are not. |
| U-03 | Sources holds everything the Documents screen of 3.2.0 holds: the folders, "Save and read", what was read, what was left out and why, and the search by words. |
| U-04 | Sources lists what was read by kind: specification files, and API documents with their number of operations and schemas. Each kind shows its class. |
| U-05 | The sentence "A PDF is not read in this version" is gone. A PDF that was left out is listed with its reason (R-05, R-06). |
| U-06 | Ask has one field and one button. Enter sends the question. While it is being answered the button is off and the page says it is working. |
| U-07 | Before the first question of a project, Ask says that a question is sent to the project's model with the passages found, and names the model. |
| U-08 | With no folder named, or nothing read, Ask shows no field: it says what is missing and links to Sources. With no model key, it says so and links to Set up. |
| U-09 | An answer shows its sentences in order, each followed by the numbers of its passages. A list of steps is shown as a numbered list. |
| U-10 | Beside the answer, each cited passage is shown with its number, file, heading path, lines or page, date last changed and class, and the quoted words marked in its text. |
| U-11 | Choosing a number brings its passage into view and outlines it. |
| U-12 | The passages that were sent and not quoted are listed, folded. |
| U-13 | "Not covered" is shown as a result with its own mark, with the nearest passages under it when there are any, and whether a model was called. |
| U-14 | "The documents disagree" is shown as a result with its own mark, the sentences, and a note that in a run the story's value is used. |
| U-15 | Under each answer: how many sentences were verified, how many were dropped, how many passages were sent, the tokens, and the cost when the price table has the model. With no price for the model, no cost is shown. |
| U-16 | "Questions asked" lists the recorded questions, newest first: when, the question, the result, the number of sentences, the cost. A row opens that answer as it was given, with the passages as they were then. |
| U-17 | Every piece of text from a document, a model or a question is placed as text, never as markup. The page fetches nothing from outside this computer. |
| U-18 | The tab works at a width of 360 pixels without sideways scrolling of the page, and in the dark colours. |

## 7. The record of questions

| No. | Requirement |
| --- | --- |
| L-01 | Each question adds one line to `<ledger root>/sme/questions.jsonl`. A line is never changed or removed by the tool. |
| L-02 | A line holds: a number, the time, the question, the ids, text and scores of the passages taken, the model, the reply as received, each sentence with what the checks decided and why, the result, the tokens in and out, the cost when known, the tool version and how long it took. |
| L-03 | A question that ended in an error is recorded too, with the error. |
| L-04 | Text is written to the record after the scrubber, as a run's ledger is. |
| L-05 | No answer, and no part of the record, is ever read as a document, returned by a search or sent as a passage. |
| L-06 | The record is read by the tab, by `aqa ask --list` and by `aqa eval`. A run does not read it. |

## 8. The command line

| No. | Requirement |
| --- | --- |
| K-01 | `aqa ask "<question>"` answers as the tab does and prints the sentences with their passages: file, heading path, lines or page, class. |
| K-02 | `--json` prints the recorded line instead. |
| K-03 | The exit code is 0 for an answer, also for "the documents disagree"; 3 for "not covered"; 1 for an error; 2 for a wrong setting or a wrong use of the command, as the other commands give. |
| K-04 | `aqa ask --list` prints the recorded questions. |
| K-05 | `aqa index` reads the new formats and prints, as now, what was read and what was left out. |

## 9. What must not change

| No. | Requirement |
| --- | --- |
| N-01 | A project that names no document folder has the same config hash, the same instructions to the model and the same tools as on 3.2.0. |
| N-02 | A project with Markdown, text and Word files only gets the same five passages from `docs.search` for the same query as on 3.2.0. A Word passage that holds a numbered list is the same passage with its numbers added (R-22). |
| N-03 | Every recorded run replays as it did: `aqa check-rules` over the kept ledgers reports no new difference. |
| N-04 | A design carried from an earlier run that cites a Markdown, text or Word passage is still reused when the document has not changed. A design that cites a Word passage holding a numbered list is designed again once, because that passage's text has changed (R-22). |
| N-05 | No event kind, payload, exit code of `aqa run`, config key or approval file changes. `aqa ask`, the record of questions and two optional passage fields (class, page) are added. |
| N-06 | The package starts and runs a story with no PDF in the project without loading the PDF reader. |

## 10. Measuring

| No. | Requirement |
| --- | --- |
| E-01 | The gold file of `aqa eval` gains a list of questions to ask: the question, the passages that answer it or none, and the values a right answer must hold. The list is the key `ask`; each question has `id`, `question`, `expect` (`answered`, `not_covered` or `disagree`), `passages`, `values`, and may have `never` (words no answer may hold) and `steps` (how many steps a procedure has). |
| E-02 | `aqa eval` reports, for those questions: how often a right passage is among those taken (S-02); the share of sentences verified; how often "not covered" was said when it should be, and how often when it should not. |
| E-03 | The first part of E-02, and S-06 and S-07, are measured with no model call. |
| E-04 | The bars are checked in code and marked met, missed or not measured, as the bars of 12 Nov 2026 are. |

Bars proposed, to agree before anything is measured:

| Measure | Bar |
| --- | --- |
| A right passage among the 20 taken, for questions that have an answer | at least 90% |
| "Not covered" for questions that have no answer | at least 90% |
| "Not covered" said for a question that has an answer | at most 10% |
| A sentence shown whose quote is not in its passage | none, ever (this is A-06, a test, not a measurement) |
| A value in an answer that differs from the gold value | at most 5% of answers |

## 11. The test application and what is written next

The test application is **Toolshop** (the Practical Software Testing demo shop), which has screens
and an API, and whose tests already sit in `TestRunApplication/toolshop` for 3.4.0.

After this specification is approved, in this order:

1. **The test cases**, one list, each naming its requirement and its level: unit, replay, web page
   with a scripted model, or end to end with the real model.
2. **The document set for Toolshop**, written from what the application really does: Markdown, a
   Word file, a PDF with text, a scanned PDF, a PDF with a table, and its API document. With the
   planted cases: two documents that disagree, a numbered procedure, a passage that holds an
   instruction, a password, and subjects no document covers. Its path is given before anything is
   run against it.
3. **The scripted replies**: a good one, and one for each way a reply can be wrong (A-05 to A-11).
4. **The gold file**: about fifty questions, ten to fifteen with no answer.
5. **The failing tests**, then the code.

## 12. For the maintainer to decide

1. **One model call, not two.** ADR-010 §6 has a short call that asks whether the passages are
   enough, then the answer. This text has one call that may itself say `not_covered` (A-01, A-10):
   half the cost, and the gold file will show whether "not covered" is said rightly. The second
   call can be added if the bar is missed.
2. **`aqa ask`** (§8) is not in ADR-010. It makes the feature testable without a browser and
   usable from VS Code and from a script.
3. **Swagger 2.0 is left out** with a reason (R-09), not read.
4. **A new dependency for PDF.** The package has five dependencies today. The reader is loaded only
   when a PDF is met (N-06). Which library is a matter for the plan.
5. **No limit on the number of questions.** Each question is small and recorded with its cost. A
   limit can be a setting later if it is wanted.
6. **The bars of §10.**
7. **Any OpenAPI 3.x, and any method** (R-08, R-10), decided on 14 Dec 2026. Writing the Toolshop
   document set showed that the application's own API document is version 3.2.0 and uses the
   `QUERY` method. The first text named 3.0 and 3.1 only.
8. **A Word numbered list keeps its numbers** (R-22), decided on 14 Dec 2026. The 3.2.0 reader
   drops them, so a procedure written in Word could not be recognised as one (S-03, S-04). The
   price is that such passages get new ids (R-01, N-02, N-04).
