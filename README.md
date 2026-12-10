# attestqa

Governed, open-source end-to-end testing for any website. A model your company already pays for writes and runs ordinary Playwright tests in a folder you own, and attestqa refuses — in code, not in a prompt — to make a failing test pass by weakening it. Every step is written to a ledger you can audit.

Status: **v3.1.5** (10 Dec 2026) — the engine and CLI are on npm as `attestqa`, the extension is on
the VS Code Marketplace as `attestqa-vscode`, and the Bedrock and company sign-in plug-ins are on npm
under `@attestqa/`. What is published where is in [VERSIONS.md](packages/core/docs/VERSIONS.md). The
design set was approved on 10 October 2026 and is the frozen baseline in `Docs/baseline/`
(`Docs/baseline/00_Signoff.pdf`).

## Start here

- **[Watch the demo](https://www.youtube.com/watch?v=9fXSTbAw9Sg&t=5s)** — a story in Jira becomes approved test cases, Playwright
  tests, results in three browsers and a filed bug, in a project that was not attestqa's own.
- **[User guide](packages/core/docs/USAGE.md)** — install, set up a project, run a story from Jira or
  Azure DevOps, approve the design, read coverage and the ledger, use it from VS Code.
- **[Roadmap](ROADMAP.md)** — what ships each month, and the later stages (API, web version,
  security, ETL).
- **Try it:** `npm install -g attestqa`, then `aqa init` in your Playwright project (section 3 of the user guide).
- **[Dependencies](DEPENDENCIES.md)** — what attestqa needs: Node, packages, the services it talks to, and the evaluation apps.

| Folder | Holds |
|---|---|
| `packages/core` | The governed runtime and the `aqa` CLI, published on npm as `attestqa` (history imported from agentic-qa) |
| `packages/vscode` | The VS Code extension, `attestqa-vscode` on the Marketplace — a thin client of the `aqa` CLI |
| `packages/provider-bedrock`, `packages/auth-azure`, `packages/auth-aws` | The plug-ins a config can name: Amazon Bedrock as a provider, and keyless sign-in with Microsoft Entra ID or AWS SSO. On npm as `@attestqa/provider-bedrock`, `@attestqa/auth-azure` and `@attestqa/auth-aws`, versioned independently of the engine |
| `packages/embedder-bedrock` | An embedder plug-in: text to vectors with Amazon Titan on Bedrock. Built ahead of the engine version that loads it (none does yet, v3.0.0 included); not on npm yet |
| `packages/*` | Other shared packages (`@attestqa/ui`, `@attestqa/client`) as they arrive |
| `Winapp/` | The Windows desktop app (planned: a signed wrapper around the local web page, `aqa serve`, of v3.0.0) |
| `WebApplication/` | The web version, `@attestqa/server` (from v5.0.0) |
| `TestRunApplication/` | One plain Playwright project per site under test, plus `targets.yaml` |
| `Docs/` | The signed design baseline (frozen, in `Docs/baseline/`) and cross-package handoffs; see `Docs/README.md` |
| `research/` | Findings, decisions, hypotheses, run manifest and weekly journal |

Releases: one version line across the tag, npm and the extension (ADR-005). A new major for each kind of testing — 2.x and 3.x web, 4.x API, 5.x web version, 6.x security, 7.x ETL — a new minor for each feature release, a patch for fixes. See [ROADMAP.md](ROADMAP.md) and [VERSIONS.md](packages/core/docs/VERSIONS.md). Licence: MIT.
