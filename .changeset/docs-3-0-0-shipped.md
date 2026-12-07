---
"attestqa": patch
---

Record that 3.0.0 shipped. `VERSIONS.md` shows 3.0.0 as current (npm and the Marketplace, 7 Dec 2026) and records its Zenodo DOI (10.5281/zenodo.24937540); both citation files carry the same DOI; `ROADMAP.md` lists 3.0.0 as shipped; ADR-009 records what shipped and how it was checked. `RELEASING.md` now names the package's own `CITATION.cff` in the files to commit: it was left out of the 3.0.0 release commit, so the copy inside the 3.0.0 npm package still says 2.6.0.
