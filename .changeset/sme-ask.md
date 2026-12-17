---
"attestqa": minor
---

`aqa ask "<question>"` answers a question from the project's own documents. The passages found are sent to the project's model in one call with no tools, and a sentence is shown only when its quote is in the passage it names and every number, code and quoted wording in it is in that quote. Each is printed with its file, heading, and lines or page; a sentence that fails the check is listed apart with the reason. When the documents do not say, the answer is "not covered"; when they say different things, both are shown. Every question is recorded in `<ledger>/sme/questions.jsonl`, which `aqa ask --list` prints and no run reads.
