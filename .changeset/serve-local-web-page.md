---
"attestqa": minor
---

`aqa serve` opens the project in a web page on this machine. From it a person starts a run for a story with the kinds of test ticked, answers the run's approvals (the request is shown with the runtime's note and each call's arguments; a denial can carry a reason), and reads the runs, one run down to a single ledger event, coverage, the evaluation and memory. A count at the top says how many approvals are waiting. The page holds nothing of its own: it reads the run ledgers, answers an approval by writing the same file `--approval file` waits on, and starts a run as an ordinary `aqa run` process. It listens on 127.0.0.1 only, answers only the page it served, and loads nothing from anywhere.
