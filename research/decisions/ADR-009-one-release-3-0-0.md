# ADR-009 — One release, 3.0.0, for what was planned as 2.7.0 to 2.11.0

Date: 2026-12-05 · Status: decided by the maintainer; this record is for the maintainer to confirm

## Context

The plan of 12 Nov 2026 (ADR-008 and its appendix) had one feature per monthly minor: 2.7.0
retrospective memory, 2.8.0 the local web UI and two kinds of test, 2.9.0 budget reservation and
settings in the UI, 2.10.0 the agent split, 2.11.0 the visual check. API testing was 3.0.0, and
ADR-007 tied each major to a stage: 2.x web, 3.x API, 4.x web version, 5.x security, 6.x ETL.

By 5 Dec 2026 the work for all five was on the release branch, nineteen days after 2.6.0 shipped.

## Decision

Taken by the maintainer on 5 Dec 2026:

1. **2.7.0 to 2.11.0 ship as one release, numbered 3.0.0.**
2. **API testing and everything after it move to 4.0.0 and later.**
3. **attestqa stays a separate tool.** It is not merged with another product.

## What follows from it

- The stage numbers in ADR-007 move up by one from API testing on: 3.x is still web testing, 4.x
  API, 5.x the web version, 6.x security, 7.x ETL. The rule that a major is a new stage or a
  change to the contract surface no longer describes 3.0.0, which is neither a new stage nor a
  break: every new config key, event field and tool in it is optional, and a project that sets
  none of them runs as it did on 2.6.0. One tool result does change shape: `pw.run_tests` on a
  suite with several Playwright projects now returns one row per test with its result per browser,
  where it returned one unlabelled row per project.
- The release needs one changeset of kind `major`; the others stay `minor`.
- The release branch started as `release/2.7.0` and is renamed `release/3.0.0` (ADR-006).
- `ROADMAP.md` and `VERSIONS.md` carry the new numbers. ADR-008 and its appendix are dated records
  and keep their text, with a note pointing here.
- Labels in the code and the living documents that said a feature arrived "in 2.7.0" or "in 2.9.0"
  now say 3.0.0, because no version with those numbers was released.

## Not decided here

- **Where performance smoke and guided exploration go.** They were 2.12.0 and 2.13.0. The decision
  named 2.7.0 to 2.11.0 and "API and later". `ROADMAP.md` proposes 3.1.0 and 3.2.0.
- **Dates.** The dates of the 12 Nov plan belonged to the old numbers. None is set here.
- **Vector search in the engine.** The embedder plug-in is built; no engine version loads it, and
  3.0.0 does not. The 12 Nov plan had the loading in 2.7.0. It needs its own place in the plan.

## What 3.0.0 has not had

A paid run of the three new kinds of test, the visual check or the agent split, and the planned
evaluation of memory off against on. Each is tested without a model: unit tests, replays of the
recorded runs, and the real CLI and Playwright driven by a scripted model.

## Shipped

**7 Dec 2026.** Tag `v3.0.0` on commit `a91e842`; npm, the Marketplace and the GitHub release carry
3.0.0; Zenodo DOI 10.5281/zenodo.24937540. Before the tag, the package was packed from the release
branch and installed into an empty folder: `aqa --version`, `aqa init`, and `aqa serve` over the
recorded runs, every screen opened in Chromium with no script error and no request leaving the
machine. No paid run was made, so the section above still stands. The copy of `CITATION.cff` inside
the 3.0.0 npm package says 2.6.0: the release steps named only the root file, and the copy was
committed after the tag. `RELEASING.md` now names both.
