---
"attestqa": minor
---

`aqa eval` measures the questions asked of the documents. The gold file takes a third list, `ask`: each question with what is expected of it (`answered`, `not_covered` or `disagree`), the passages that answer it, the values a right answer holds, words it may not hold and, for a procedure, its number of steps. With no model call it reports how often a right passage is among those taken and how many unanswerable questions are refused outright. When the questions have been asked, it reads their answers from the record and reports the share of sentences the check kept, "not covered" said rightly and wrongly, and answers without a gold value. Four bars of their own are marked met, missed or not measured, and a missed one gives exit 3 as the others do. `eval.json` gains `ask` and `gold.ask`; a gold file without the list gives the report it gave.
