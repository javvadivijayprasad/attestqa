# Versions

The runtime, the extension and the archive ship from this repository on one version line
(ADR-005); the `@attestqa/*` plug-ins ship from it too and are versioned independently.
This file is the single place that says what is released where, because the
answer has been wrong twice already — once when `aqa --version` printed a
hardcoded `0.1.0-dev.0` that a substring assertion had been happily matching,
and once when a git tag was moved to a commit npm had never seen.

Check this table against reality before every release, with the commands below.

## Current

| Artefact | Name | Version | Published | Source |
| --- | --- | --- | --- | --- |
| Runtime | `attestqa` | **3.2.0** (on npm 11 Dec 2026) | npm | `packages/core/package.json` |
| Extension | `attestqa-vscode` | **3.2.0** (on the Marketplace 11 Dec 2026) | VS Code Marketplace | `packages/vscode/package.json` |
| Plug-ins | `@attestqa/provider-bedrock`, `@attestqa/auth-aws`, `@attestqa/auth-azure` | **0.1.0** each (on npm 10 Nov 2026, unchanged by 2.3.0, 2.4.0, 2.5.0, 2.6.0, 3.0.0, 3.1.0, 3.1.1, 3.1.2, 3.1.3, 3.1.4, 3.1.5 and 3.2.0); versioned independently | npm | `packages/<plug-in>/package.json` |
| Embedder plug-in | `@attestqa/embedder-bedrock` | **0.1.0**, **not published**: built on 4 Dec 2026. No engine version loads an embedder yet, 3.2.0 included; it is published with the first one that does | npm (first publish by hand) | `packages/embedder-bedrock/package.json` |
| Archive | `attestqa` | every release; cite the concept DOI (see `CITATION.cff`) | Zenodo (GitHub release integration) | `CITATION.cff` |

3.0.0 is what was planned as 2.7.0 to 2.11.0, in one release (decided 5 Dec 2026, ADR-009). There
was no 2.7.0 to 2.11.0.

3.1.0 (8 Dec 2026) is what the first user test of 3.0.0 asked for and exposed: the web page laid
out around what a person does (set up, documents, plain-words approvals, evidence), a bug filed
under its story on both trackers, and the fixes from four days of end-to-end runs on Azure DevOps
and Jira. It was built on the branch `release/3.0.1`; nine of its changes were features, so it
took the minor number (ADR-005).

3.1.1 and 3.1.2 (both 9 Dec 2026) are the fixes from the full test of 3.1.0 in a Playwright
project that was not attestqa's own. 3.1.1 is four fixes to the Set up screen: the refusal of a
save is said at its field, there is one Save button, a refused key says why, and the Documents
screen links to Set up. 3.1.2 is seven fixes from the runs of the same day: a test file that
does not compile is not run again unchanged, an edit that would leave half a comment line as
code is refused, the tests a stopped run left can be repaired by the next run, a bug's test
case gets one message when confirmation tests are not in scope, a run that stopped says what to
do next, the result shown is the whole suite's, and Set up shows and saves values on a project
that is already set up.

3.1.3 (9 Dec 2026) is two fixes to what the reports say a run used, found while costing the
runs of that test. Token totals count each model turn once: a turn that proposed several tool
calls was counted once per call. And the cache share and the cost follow the provider's own
count: OpenAI-format providers report the tokens read from cache inside the input, Claude
beside it, and every provider was read the Claude way. No run behaves differently; the token
limit of a run was always counted correctly. It was released from the branch `release/3.1.3`,
which holds all of 3.1.2.

3.1.4 (10 Dec 2026) changes no code. It puts a new README on the npm page, which only changes
when a version is published: how to use attestqa step by step through the local page
(`npx aqa serve`), and a link to the demo video.

3.1.5 (10 Dec 2026) is what the first paid runs of the 3.0.0 parts found, and one change to a
limit. A run's token budget now counts the whole prompt of each turn on every provider (input,
tokens read from and written to cache, and output); before, a Claude run's cached tokens were
not counted, so a Claude run reaches the same limit sooner than on 3.1.4. An approved image
counts as a change to the suite; tests a stopped run left can be repaired when the next run
only executes them; the responsive and visual kinds are not left out of a design; a run the
provider's safety check ended says what to do; and `aqa eval` knows the list prices of gpt-5.5
and gpt-4o.

3.2.0 (11 Dec 2026) adds your own scenarios at the design approval. With `own_scenarios: true`
in the configuration, the approval page lets a person add scenarios in Given / When / Then
beside the cases the model proposed; they are checked by the same rules, approved with the
design, written as tests, and marked as added by the reviewer in the coverage and the tracker
record. It is off by default, so a project that does not set it behaves as on 3.1.5. Also in
it: a corrected design approved after another one was in force counts as changed, so its
tests are rewritten. The next version is 3.3.0 (ADR-006: its branch is cut from `main`, which
holds 3.2.0 once its release branch is merged); the forward plan is in
[ROADMAP.md](../../../ROADMAP.md).

One version line (ADR-005, 3 Nov 2026): the product release tag, the runtime and the extension carry the
same number. They are not technically coupled — the extension reads ledgers the runtime writes — but two
numbers that drift apart make "which version are you on?" a two-part question for no benefit.

The Zenodo archive is created automatically for every GitHub release (the integration is on), so every
release is citable. `CITATION.cff` carries the *concept* DOI, which always resolves to the latest
version, so only `version` and `date-released` change per release (`packages/core/CITATION.cff` is
the copy that ships in the npm package and must say the same). A paper that needs a fixed version
cites that version's own DOI from its Zenodo page (2.0.1: 10.5281/zenodo.23897787, cited by the
SoftwareX article; 2.0.2: 10.5281/zenodo.23932981; 2.1.0: 10.5281/zenodo.23979481; 2.2.0: 10.5281/zenodo.24116301;
2.3.0: 10.5281/zenodo.24249907; 2.4.0: 10.5281/zenodo.24406328;
2.5.0: 10.5281/zenodo.24727815; 2.6.0: 10.5281/zenodo.24776784;
3.0.0: 10.5281/zenodo.24937540; 3.1.0: 10.5281/zenodo.24987403;
3.1.1: 10.5281/zenodo.25016920; 3.1.2: 10.5281/zenodo.25023195;
3.1.3: 10.5281/zenodo.25026961; 3.1.4: 10.5281/zenodo.25028333;
3.1.5: 10.5281/zenodo.25072760;
3.2.0: 10.5281/zenodo.25108220).

## What 2.0.x means here

SemVer, with the contract stated in CHANGELOG.md: the CLI flags, exit codes,
environment variables, config schema, ledger event shapes, approval file mode
and artefact paths. A change to any of those is a major bump.

2.0.0 was a commitment to that contract, not a claim that the software is
finished. It says the ledger event shapes are worth depending on — which they
now are, because the VS Code extension and the platform both read them, and
because Paper I's figures are counted from them. Breaking them silently would
invalidate analysis already done.

Note what this makes expensive: `EVENT_KINDS` is part of the contract, so adding
`triage` in 2.0.0 was the right moment to do it. The next event kind is a major
bump or it is nothing.

## Checking what is actually published

```bash
# npm — what the registry has, and what this working tree claims
npm view attestqa version
node -p "require('./package.json').version"

# the built CLI — catches a stale dist/, which has bitten before
node dist/cli.js --version

# VS Code Marketplace
npx vsce show vijaypjavvadi.attestqa-vscode
node -p "require('./packages/vscode/package.json').version"

# tags — a tag must point at the commit that was published, not at today's HEAD
git tag -l 'v*' --sort=-v:refname | head -5
git rev-parse v2.0.2
git log --oneline -1 v2.0.2
```

## Release order

The release runbook is [RELEASING.md](RELEASING.md): one tag, one token-free workflow
(`npm run preflight` → `changeset version` → commit → tag `vX.Y.Z` → CI publishes npm, the VS Code
Marketplace and the GitHub release, which Zenodo archives). This file is only the version-of-record;
it does not restate the steps. After a release, update the table at the top of this file and put the
new Zenodo DOI into `CITATION.cff`.

## Windows note

`cd` alone does not change drive on Windows. From an `E:` prompt,
`mkdir C:\tmp\x && cd C:\tmp\x` leaves the shell on `E:` and the next command
runs in the project — which is how `npm init -y` once overwrote this project's
`package.json`. Use `cd /d`.
