---
"attestqa": patch
---

A test case for an open bug is no longer sent back with two instructions that contradict each other. When "confirmation" was not among the kinds ticked for the run, an item covering a bug was told its type was out of scope and, once changed, that its type must be confirmation; the run ended after six rounds. It now gets one message: remove the item and list the bug as excluded, with the reason.
