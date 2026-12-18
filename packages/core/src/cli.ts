import { CANDIDATES_DIR } from "./visual/baselines.js";
import { replayRules } from "./replay/rules.js";
import { StageTracker } from "./runtime/stages.js";
import {
  readSourceFiles,
  renderCoverage,
  storyCoverage,
  type Ledger as RunLedger,
} from "./report/coverage.js";
import {
  EDIT_REGRESSION_RATIONALE,
  NO_SIGNATURE_CONFIDENCE,
  TEST_CODE_RATIONALE,
} from "./triage/patterns.js";
import { CONFIG_FILE, modelRoute, runInit, scopeEntry } from "./setup/init.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { readLedgerFile, LEDGER_FILE } from "./ledger/ledger.js";
import { readRuns } from "./design/fingerprint.js";
import { renderMarkdown } from "./ledger/replay.js";
import {
  ConfigError,
  knowledgeConfig,
  loadAgentConfig,
  loadDotEnv,
  parseConfigText,
  readRuntimeEnv,
  type RuntimeEnv,
} from "./config.js";
import { resolveModelPlugins } from "./runtime/plugins.js";
import type { TokenSource } from "./runtime/token.js";
import { Ledger, newRunId, APPROVALS_DIR } from "./ledger/ledger.js";
import { runLoop } from "./runtime/loop.js";
import { describeProject, projectVersion } from "./runtime/project-version.js";
import { buildModel, describeModel, credentialVarFor } from "./runtime/provider.js";
import { TerminalApprover, FileApprover } from "./runtime/approvers.js";
import { storyToTestsSkill } from "./skills/story-to-tests.js";
import { defectProfileSkill } from "./skills/defect-profile.js";
import { parseWorkItemRef } from "./verify/story-to-tests.js";
import { EXIT_CODES, type AgentConfig, type AnyRunEvent } from "./types.js";
import type { ModelClient } from "./runtime/model.js";
import { CompositeTools, McpToolClient, type ServerSpec } from "./mcp/client.js";
import { buildReport, renderReportMarkdown } from "./mcp/discover.js";
import { DEFAULT_MANIFEST } from "./mcp/manifest.js";
import { azureDevOpsServer, playwrightServer } from "./mcp/servers.js";
import { FsTools } from "./mcp/adapters/fs.js";
import { Bdd2PwTools } from "./mcp/adapters/bdd2pw.js";
import { EVIDENCE_DIR, PwTools } from "./mcp/adapters/pw.js";
import { AdoBugEvidence } from "./mcp/adapters/ado-evidence.js";
import { JiraTools } from "./mcp/adapters/jira.js";
import { normId, TRACKERS, type Tracker } from "./design/ids.js";
import { TcgTools } from "./mcp/adapters/tcg.js";
import { SynthdataTools } from "./mcp/adapters/synthdata.js";
import { DocsTools } from "./mcp/adapters/docs.js";
import { MemoryTools } from "./mcp/adapters/memory.js";
import { generateSeed, renderSeed } from "./seed/seed.js";
import { buildIndex, readIndex, renderIndex } from "./knowledge/build.js";
import { ask as askDocuments, type AskOptions } from "./sme/answer.js";
import { readQuestions } from "./sme/record.js";
import { renderAnswer, renderQuestions } from "./sme/render.js";
import { FACT_KINDS } from "./memory/facts.js";
import { readFacts, rebuildMemory, renderList, renderRebuild, renderWhy } from "./memory/store.js";
import { barsMissed, evaluate, readRun, renderEval, runFolders } from "./report/eval.js";
import { GoldError, parseGold } from "./report/eval-gold.js";
import { renderEvalHtml } from "./report/eval-html.js";
import { DEFAULT_PRICES, parsePrices, PriceError } from "./report/eval-prices.js";
import { HealTools } from "./mcp/adapters/heal.js";
import { SummaryTools } from "./mcp/adapters/summary.js";
import { TestDesignTools } from "./mcp/adapters/test-design.js";
import { TEST_TYPES, type TestType } from "./design/test-design.js";
import { startServer } from "./serve/server.js";
import { spawn } from "node:child_process";
import { DefectProfileTools } from "./mcp/adapters/defect-profile.js";
import { ScopedGate, matchesAny } from "./governance/policy.js";
import { mask, scrub } from "./governance/scrub.js";
import type { ToolClient } from "./runtime/tools.js";

/**
 * The published version, read from `package.json` rather than written here.
 *
 * A hand-maintained copy drifts the moment someone runs `npm version`: the tarball
 * says one thing and `aqa --version` says another, which makes a bug report from a
 * user impossible to place against a commit. `package.json` sits one level above
 * both `dist/cli.js` and `src/cli.ts`, so the same path resolves from a build, from
 * a global install, and from `tsx`.
 */
/** The bdd2pw this package depends on: its CLI path and version, or undefined. */
export function ownBdd2pw(): { cli: string; version: string } | undefined {
  try {
    const require = createRequire(import.meta.url);
    const pkgPath = require.resolve("@vijaypjavvadi/bdd2pw/package.json");
    const pkg = require(pkgPath) as { version?: unknown; bin?: unknown };
    const bin =
      typeof pkg.bin === "string"
        ? pkg.bin
        : typeof pkg.bin === "object" && pkg.bin !== null
          ? (pkg.bin as Record<string, unknown>)["bdd2pw"]
          : undefined;
    if (typeof bin !== "string") return undefined;
    const cli = join(dirname(pkgPath), bin);
    if (!existsSync(cli)) return undefined;
    return { cli, version: typeof pkg.version === "string" ? pkg.version : "?" };
  } catch {
    return undefined;
  }
}

function packageVersion(): string {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require("../package.json") as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export const VERSION = packageVersion();

/** The git commit the CLI was built from (tsup.config.ts); "unknown" when not stamped. */
declare const __AQA_COMMIT__: string | undefined;
export const COMMIT = typeof __AQA_COMMIT__ === "string" ? __AQA_COMMIT__ : "unknown";

/** In-process adapters, by `--servers` name. */
export const LOCAL_SERVERS = ["fs", "bdd2pw", "pw", "tcg", "synthdata", "jira", "docs", "memory"];
/**
 * `tcg` and `synthdata` are site-specific (they need TCG_URL, and SYNTHDATA_CMD
 * or SYNTHDATA_CLI), so they are opt-in rather than on by default.
 */
export const DEFAULT_SERVERS = "ado,playwright,fs,bdd2pw,pw";
/** The same set for a Jira story: Jira in place of Azure DevOps. */
export const JIRA_SERVERS = "jira,playwright,fs,bdd2pw,pw";

const USAGE = `aqa — agentic QA runtime

Usage:
  aqa init [--tracker jira|ado] [--scope <KEY | id-range>] [--url <app url>]
           [--model anthropic|claude-gateway|azure-openai|gateway|copilot|openai] [--model-endpoint <url>]
           [--model-name <name>] [--dir .] [--force]
      Set up a Playwright project for attestqa: writes ai-quality.config.yaml (no secrets),
      a .env with empty credential lines to fill in (never overwritten), and .gitignore
      lines for .env and .aqa/. Asks for anything not given when run in a terminal.
      --scope: a Jira project key (SHOP) or an Azure DevOps id or range (100-199).
      --model: claude-gateway uses the same ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN as
      Claude Code; azure-openai and gateway also need --model-endpoint and --model-name.

  aqa replay <path> [--out <file>]
      Render a ledger to Markdown (no network, no tools). <path> is a run dir, a ledger
      root (uses the latest run), or an events.jsonl file.

  aqa check-rules <run-dir>... --config <ai-quality.config.yaml> [--workspace .]
      Replay each run's proposals through TODAY's rules, offline (no model, no tools,
      no network). Prints every decision that would now differ from the one the run
      got, and whether the run's end point leaves any way to write a missing design
      item's test. Exit 0 when no run ends in a rule deadlock, 2 when one does.

  aqa coverage --workspace <playwright-project> [--ledger .aqa] [--story <id>] [--out <file>] [--json]
      Per story: what the last approved test design asked for, which scenario and test
      implement each item, and the last recorded result — read offline from the run
      ledgers and the feature/spec files (no model, no tracker, no browser). Exit 0
      when every design item has a test that passes or reproduces its known bug, 3
      when anything is missing, failing or not run.

  aqa seed --schema <schema.sql> [--out seed-data] [--rows 50] [--seed 42]
           [--profile functional|edge|volume] [--format csv,sql,postgres,mysql,sqlite]
           [--workspace .] [--env .env] [--force]
      Generate seed data for the application from its schema (CREATE TABLE statements):
      rows for every table, foreign keys kept, written into a folder in the workspace
      with a seed.json that records what was made. Runs the synthdata CLI named in
      SYNTHDATA_CLI (for example "npx synthdata") in its auto mode: no model is called
      and the same seed gives the same rows. It only writes files — loading them into
      the application or a database is a step of your project. --format: csv (default,
      one file per table), sql (INSERTs only), postgres and mysql (tables and rows),
      sqlite (a database file). A folder aqa seed did not write is left alone unless
      --force is given.

  aqa index --config <ai-quality.config.yaml> [--workspace .] [--ledger .aqa]
      Build the search index of the project's own documents: the folders and files named
      in agent.knowledge.paths (Markdown, plain text, Word .docx, PDF and OpenAPI 3 documents),
      cut into passages at their headings and written to <ledger>/knowledge/. No model is called and nothing leaves
      the machine. Run it again after the documents change — the index is never rebuilt
      by itself, so what a run was told always has a record. Run reports, failure
      snapshots, credential files and node_modules are never indexed.

  aqa ask "<question>" --config <ai-quality.config.yaml> [--workspace .] [--ledger .aqa]
          [--env .env] [--json]
  aqa ask --list [--ledger .aqa] [--json]
      Answer a question from the project's own documents, as aqa index read them. The
      passages found are sent with the question to the project's model, in one call with
      no tools (two when the first reply cannot be read). A sentence is shown only when
      its quote is in the passage it names, with that passage under it. The key is read
      from the .env file only. Every question is added to <ledger>/sme/questions.jsonl;
      --list prints them, newest first, and --json prints the recorded line.
      Exit codes: 0 answered (also when the documents disagree), 3 not covered,
      1 error, 2 wrong setting or wrong use.

  aqa memory rebuild [--ledger .aqa]
  aqa memory list [--kind <kind>] [--ledger .aqa]
  aqa memory why <key> [--ledger .aqa]
      What earlier runs observed, rebuilt from their ledgers and from nothing else:
      a test whose result changed with nothing changed in between (flaky-test), the
      tests each story had when the suite was last green (story-tests), a locator
      repair after which the test passed (repair-worked), and a repair a person
      denied (repair-denied). rebuild writes <ledger>/memory/facts.jsonl; the same
      ledgers always give the same file. list prints each fact with its key; why
      prints one fact, what confirmed it and the ledger events it was learned from.
      No model is called. No run reads these facts yet.

  aqa eval [<runs>...] --gold <gold.json> [--on <runs>] [--off <runs>] [--ledger .aqa]
           [--prices <prices.json>] [--out eval.json] [--html eval.html] [--skip-retrieval]
      Score recorded runs, and the document search, against a gold file — offline: no
      model, no tracker, no browser. The gold file's questions are put to the search index
      in <ledger>/knowledge (hit rate at 5, mean reciprocal rank); its stories are scored
      from the ledgers of the runs given (completion, value correctness, citations,
      invented values, cost). Its questions to ask (the list "ask") are scored from the
      search and from the answers in <ledger>/sme/questions.jsonl, as aqa ask recorded
      them; nothing is asked here. <runs> is a run folder, a ledger root, or a folder of runs.
      A run counts as search "on" when it searched the documents; --on and --off name the
      two arms outright (comma-separated paths). --html also writes the result as one
      self-contained page (nothing is fetched). Writes eval.json and prints a summary with
      the agreed bars. Exit 0 when no measured bar is missed, 3 when one is.

  aqa discover [--servers ado,playwright,fs,bdd2pw,pw] [--out docs/tools-observed.md] [--workspace .]
      Spawn the MCP servers, list their tools, and write the observed names + schemas.
      Reads .env for credentials. Makes NO tool calls — listTools() only.

  aqa run "<request>" --config <ai-quality.config.yaml> [--ledger .aqa]
          [--approval terminal|file] [--approval-timeout <seconds>]
          [--skill story-to-tests|defect-profile] [--work-item <id>] [--dry-run]
          [--tracker ado|jira] [--servers ...] [--add-servers ...] [--kinds ...]
          [--workspace .] [--env .env] [--fresh]
      Run the agent loop. For story-to-tests (the default) the work item comes from
      the request ("AB#1") unless --work-item says otherwise, and must be in
      agent.scope.work_items. defect-profile takes no work item: it reads the
      project's closed bugs and writes .aqa-profile/defects.json in the workspace,
      which story-to-tests then reads to aim its test design. For Jira bugs pass
      --tracker jira; the project is --project <KEY>, or the one Jira project in
      agent.scope.work_items. At most 100 Jira bugs are read.
      --tracker: where the story lives. Default: from the work item — a Jira key
      (SHOP-12) means Jira and needs JIRA_BASE_URL with JIRA_EMAIL + JIRA_API_TOKEN
      (Cloud) or JIRA_PAT (Data Center) in .env; a number means Azure DevOps.
      --dry-run: load config, connect servers, list tools with their gate class,
      make no model or tool calls, exit 0.
      --servers: add "memory" to the list to offer the read-only memory.recall tool,
      which answers from the ledgers of earlier runs (off unless named).
      --add-servers: names added to the default list (or to --servers), for example
      "docs,memory", without having to repeat the list.
      --kinds: the kinds of test for this one run, in place of agent.test_types — for
      example "functional,accessibility". A different set is a different design: the
      story is designed and approved again.
      --fresh (evaluation only): design and author the story from scratch — earlier
      runs and existing coverage are ignored. The run stops at once if the story's
      scenarios are still in the feature file; move them aside first.
      --approval file: each batch is written to <ledger>/runs/<id>/approvals/<approvalId>.json
      with decision:null; set "decision" to "approved" or "denied" (and optionally "by")
      to answer. Silence past --approval-timeout (default 1800s) counts as denied.
      Exit codes: 0 done, 1 error, 2 blocked, 3 refused, 4 budget.

  aqa serve --config <ai-quality.config.yaml> [--workspace .] [--ledger .aqa] [--env .env]
            [--port 4317] [--no-open]
      Open the project in a web page on this machine: start a run, answer its approvals,
      and read the runs, coverage, evaluation and memory. The page is served on 127.0.0.1
      only and is another reader of the run ledgers: it holds nothing of its own. A run
      started there is an ordinary aqa run with --approval file. Settings saved there are
      written to the config file after the change is shown; keys and passwords stay in
      .env and are never read or shown. --port: fails if that port is in use (without
      it, the next free port from 4317 is taken); 0 lets the system pick. Ctrl+C stops
      it, and stops the runs started from the page.

  aqa --version | -v      aqa --help | -h
`;

export interface CliIo {
  out: (s: string) => void;
  err: (s: string) => void;
}

export async function main(argv: string[], io: CliIo = stdio()): Promise<number> {
  const [cmd, ...rest] = argv;
  try {
    if (!cmd || cmd === "--help" || cmd === "-h") return (io.out(USAGE), 0);
    if (cmd === "--version" || cmd === "-v")
      return (io.out(`${VERSION}${COMMIT !== "unknown" ? ` (${COMMIT})` : ""}\n`), 0);
    if (cmd === "init") return await init(rest, io);
    if (cmd === "replay") return replay(rest, io);
    if (cmd === "discover") return await discover(rest, io);
    if (cmd === "check-rules") return await checkRules(rest, io);
    if (cmd === "coverage") return coverage(rest, io);
    if (cmd === "seed") return await seed(rest, io);
    if (cmd === "index") return await index(rest, io);
    if (cmd === "ask") return await ask(rest, io);
    if (cmd === "eval") return await evalCommand(rest, io);
    if (cmd === "memory") return memory(rest, io);
    if (cmd === "run") return await run(rest, io);
    if (cmd === "serve") return await serve(rest, io);
    io.err(`Unknown command: ${cmd}\n\n${USAGE}`);
    return 1;
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(`aqa: config error: ${e.message}\n`);
      return 1;
    }
    io.err(`aqa: ${(e as Error).message}\n`);
    return 1;
  }
}

function stdio(): CliIo {
  return {
    out: (s) => {
      process.stdout.write(s);
    },
    err: (s) => {
      process.stderr.write(s);
    },
  };
}

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

/** Asks one question on the terminal; undefined when there is no terminal to ask. */
export type Ask = (question: string) => Promise<string | undefined>;

async function terminalAsk(question: string): Promise<string | undefined> {
  if (!process.stdin.isTTY) return undefined;
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

export async function init(args: string[], io: CliIo, ask: Ask = terminalAsk): Promise<number> {
  const need = async (name: string, question: string): Promise<string> => {
    const given = flag(args, name) ?? (await ask(question));
    if (!given)
      throw new Error(`init needs ${name} (there is no terminal to ask on; see aqa --help)`);
    return given;
  };
  const trackerRaw = (
    await need("--tracker", "Where are your stories — jira or ado? ")
  ).toLowerCase();
  const tracker: Tracker | undefined =
    trackerRaw === "jira"
      ? "jira"
      : ["ado", "azure", "azure-devops", "azuredevops"].includes(trackerRaw)
        ? "ado"
        : undefined;
  if (!tracker)
    return (io.err(`aqa init: --tracker must be jira or ado, not "${trackerRaw}"\n`), 1);
  const scope = await need(
    "--scope",
    tracker === "jira"
      ? "Jira project key the agent may work in (e.g. SHOP): "
      : "Azure DevOps work item id or range the agent may work in (e.g. 100-199): ",
  );
  const url = await need(
    "--url",
    "Where does the application under test run (e.g. http://localhost:3000)? ",
  );
  const route = modelRoute(
    await need(
      "--model",
      "Which model does your company use?\n" +
        "  1  Claude with an Anthropic API key\n" +
        "  2  Claude through your company's gateway (the same settings as Claude Code)\n" +
        "  3  Azure OpenAI\n" +
        "  4  Another OpenAI-compatible company gateway\n" +
        "  5  GitHub Copilot (stories then run from VS Code, through the attestqa extension)\n" +
        "  6  OpenAI with an API key\n" +
        "1-6: ",
    ),
  );
  let modelEndpoint = flag(args, "--model-endpoint");
  let modelName = flag(args, "--model-name");
  if (
    route === "claude-gateway" &&
    modelEndpoint === undefined &&
    !process.env["ANTHROPIC_BASE_URL"]
  )
    modelEndpoint =
      (await ask(
        "Your gateway address (Claude Code's ANTHROPIC_BASE_URL; Enter to fill in later): ",
      )) || undefined;
  if (route === "azure-openai" || route === "gateway") {
    modelEndpoint ??= await need(
      "--model-endpoint",
      route === "azure-openai"
        ? "Azure OpenAI resource URL (e.g. https://<resource>.openai.azure.com): "
        : "Gateway base URL (OpenAI-compatible, e.g. https://llm-gateway.acme.internal/v1): ",
    );
    modelName ??= await need(
      "--model-name",
      route === "azure-openai" ? "Deployment name: " : "Model name the gateway exposes: ",
    );
  }
  if (route === "openai") modelName ??= await need("--model-name", "Model name (e.g. gpt-5.5): ");
  const dir = resolve(flag(args, "--dir") ?? ".");

  const r = runInit({
    dir,
    tracker,
    scope,
    url,
    model: route,
    ...(modelEndpoint ? { modelEndpoint } : {}),
    ...(modelName ? { modelName } : {}),
    force: args.includes("--force"),
    env: process.env,
  });
  for (const f of r.written) io.out(`aqa init: wrote ${f}\n`);
  for (const n of r.notes) io.out(`aqa init: ${n}\n`);
  const example =
    tracker === "jira" ? `${scopeEntry(tracker, scope).replace("*", "1")}` : scope.split("-")[0];
  io.out(
    `\nNext:\n` +
      `  1. Fill in .env (keys and a test account).\n` +
      `  2. Check the setup, spending nothing:\n` +
      `     aqa run "Write tests for ${example}" --config ${CONFIG_FILE} --dry-run\n` +
      `  3. Then the same without --dry-run. You approve the test design, the run and any bug.\n`,
  );
  return 0;
}

// ---------------------------------------------------------------------------
// replay
// ---------------------------------------------------------------------------

function replay(args: string[], io: CliIo): number {
  const target = positional(args)[0];
  if (!target) return (io.err("aqa replay: missing <path>\n"), 1);
  const out = flag(args, "--out");
  const file = resolveLedgerFile(resolve(target));
  if (!file) return (io.err(`aqa replay: no ${LEDGER_FILE} found under ${target}\n`), 1);
  const events = readLedgerFile(file);
  const md = renderMarkdown(events);
  if (out && out !== "-") {
    if (out !== "/dev/null" && out !== "NUL") writeFileSync(out, md, "utf8");
    io.err(`aqa replay: ${events.length} events from ${file}\n`);
  } else io.out(md);
  return 0;
}

/** Accept a run dir, a ledger root (`<root>/runs/*`), or the jsonl file itself. */
export function resolveLedgerFile(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  if (statSync(path).isFile()) return path;
  const direct = join(path, LEDGER_FILE);
  if (existsSync(direct)) return direct;
  const runs = join(path, "runs");
  if (existsSync(runs) && statSync(runs).isDirectory()) {
    const latest = readdirSync(runs)
      .filter((d) => existsSync(join(runs, d, LEDGER_FILE)))
      .sort()
      .pop();
    if (latest) return join(runs, latest, LEDGER_FILE);
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// discover / run --dry-run
// ---------------------------------------------------------------------------

export interface ToolingDeps {
  /** Override for tests: build the tool client instead of spawning servers. */
  buildTools?: (
    specs: ServerSpec[],
    workspace: string,
  ) => Promise<{ tools: ToolClient; close: () => Promise<void> }>;
  /** Override for tests: supply the model instead of calling Anthropic. */
  buildModel?: (env: RuntimeEnv, config: AgentConfig) => ModelClient;
}

async function buildTooling(
  args: string[],
  io: CliIo,
  deps: ToolingDeps,
  scopeUrls: string[] = [],
  /**
   * bdd2pw's LLM fallback, from the config. Reaches the generator only paired
   * with AI_GOVERNANCE_URL — see below.
   */
  llmFallback?: AgentConfig["llm_fallback"],
  /** Servers when --servers is not given: DEFAULT_SERVERS, or JIRA_SERVERS for a Jira story. */
  defaultServers: string = DEFAULT_SERVERS,
  /**
   * `agent.knowledge` from the config. `docs` is offered only when --servers
   * names it AND this is set: the same two-key pattern as synthdata, so a
   * project that has not asked for document search never gets the tool.
   */
  knowledge?: AgentConfig["knowledge"],
  /** The run being started, so `memory.recall` reads the runs before it and not itself. */
  currentRunId?: string,
  /** `agent.bug_as`: how a Jira bug is tied to its story. */
  bugAs?: AgentConfig["bug_as"],
): Promise<{
  specs: ServerSpec[];
  tools: ToolClient;
  close: () => Promise<void>;
  workspace: string;
}> {
  loadDotEnv(flag(args, "--env") ?? ".env");
  const env = readRuntimeEnv(process.env, { requireAnthropic: false });
  const workspace = resolve(flag(args, "--workspace") ?? ".");
  const wanted = [
    ...new Set(
      `${flag(args, "--servers") ?? defaultServers},${flag(args, "--add-servers") ?? ""}`
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];

  const specs: ServerSpec[] = [];
  for (const w of wanted) {
    if (w === "ado") {
      if (!env.azureDevOps)
        throw new ConfigError(
          "--servers includes ado but AZURE_DEVOPS_ORG_URL/PAT/PROJECT are not set",
        );
      specs.push(azureDevOpsServer(env));
    } else if (w === "playwright")
      specs.push(
        playwrightServer({
          allowedOrigins: scopeUrls,
          // Screenshots and snapshots go beside the ledger, not into the
          // directory the command happened to be started from.
          outputDir: resolve(flag(args, "--ledger") ?? ".aqa", "playwright"),
          // AQA_BROWSER picks another installed browser (msedge, firefox, …);
          // the default is the Chrome most teams already run.
          ...(process.env["AQA_BROWSER"] ? { browser: process.env["AQA_BROWSER"] } : {}),
        }),
      );
    else if (w === "tcg" && !env.tcgUrl)
      throw new ConfigError("--servers includes tcg but TCG_URL is not set");
    else if (w === "synthdata" && !env.synthdataCmd && !env.synthdataCli)
      throw new ConfigError(
        "--servers includes synthdata but neither SYNTHDATA_CMD nor SYNTHDATA_CLI is set",
      );
    else if (w === "docs" && !knowledge)
      throw new ConfigError(
        "--servers includes docs but agent.knowledge.paths is not set in the config",
      );
    else if (w === "jira" && !env.jira)
      throw new ConfigError(
        "--servers includes jira but JIRA_BASE_URL and its credential (JIRA_EMAIL + JIRA_API_TOKEN, or JIRA_PAT) are not set",
      );
    else if (!LOCAL_SERVERS.includes(w))
      throw new ConfigError(
        `unknown server "${w}" (known: ado, playwright, ${LOCAL_SERVERS.join(", ")})`,
      );
  }
  if (env.azureDevOps && wanted.includes("ado"))
    io.err(
      `aqa: Azure DevOps org ${env.azureDevOps.org}, project ${env.azureDevOps.project}, PAT ${mask(
        env.azureDevOps.pat,
      )}\n`,
    );
  if (env.jira && wanted.includes("jira"))
    io.err(
      `aqa: Jira ${env.jira.baseUrl} (REST v${env.jira.apiVersion ?? 3}), ${
        env.jira.auth.kind === "basic"
          ? `${env.jira.auth.email}, API token ${mask(env.jira.auth.token)}`
          : `PAT ${mask(env.jira.auth.token)}`
      }\n`,
    );

  const built = deps.buildTools
    ? await deps.buildTools(specs, workspace)
    : await (async () => {
        const mcp = new McpToolClient(specs, DEFAULT_MANIFEST);
        const clients: ToolClient[] = specs.length > 0 ? [mcp] : [];
        if (wanted.includes("fs"))
          clients.push(
            new FsTools(workspace, {
              records: [
                resolve(flag(args, "--ledger") ?? ".aqa"),
                // The pictures waiting for a person, and the index of them.
                resolve(workspace, CANDIDATES_DIR),
              ],
            }),
          );
        if (wanted.includes("bdd2pw")) {
          // The pair, or neither. bdd2pw will not send a prompt without the
          // sidecar, and this runtime will not ask it to: a provider set
          // without AI_GOVERNANCE_URL is a configuration mistake, not a
          // licence to skip governance, and `--llm-skip-governance` is
          // unconstructible anywhere in this codebase.
          const governed = llmFallback !== undefined && env.governanceUrl !== undefined;
          if (llmFallback && !env.governanceUrl)
            io.err(
              "aqa: agent.llm_fallback is set but AI_GOVERNANCE_URL is not — bdd2pw will run " +
                "rules-only and unbound steps will land as TODO\n",
            );
          // The bdd2pw attestqa depends on, run directly with this Node —
          // not `npx bdd2pw`, which resolves from the WORKSPACE and so could
          // start a global or stale copy, or none, depending on where the
          // tests live. A fix shipped in bdd2pw then reaches every run.
          const own = ownBdd2pw();
          if (own) io.err(`aqa: bdd2pw ${own.version} (attestqa's own dependency)\n`);
          else io.err("aqa: bdd2pw not found in attestqa's dependencies — falling back to npx\n");
          clients.push(
            new Bdd2PwTools(workspace, {
              ...(own ? { command: process.execPath, args: [own.cli] } : {}),
              ...(governed && llmFallback && env.governanceUrl
                ? { llm: llmFallback, governanceUrl: env.governanceUrl }
                : {}),
            }),
          );
          if (governed)
            io.err(`aqa: bdd2pw LLM fallback ${llmFallback}, governed by the sidecar\n`);
        }
        if (wanted.includes("pw"))
          clients.push(
            new PwTools(
              workspace,
              // A run keeps Playwright's report in its own folder, for the page to open.
              currentRunId
                ? {
                    evidenceDir: resolve(
                      flag(args, "--ledger") ?? ".aqa",
                      "runs",
                      currentRunId,
                      EVIDENCE_DIR,
                    ),
                  }
                : {},
            ),
          );
        if (wanted.includes("jira") && env.jira)
          clients.push(
            new JiraTools(env.jira, { evidenceRoot: workspace, ...(bugAs ? { bugAs } : {}) }),
          );
        if (wanted.includes("tcg") && env.tcgUrl) clients.push(new TcgTools(env.tcgUrl));
        if (wanted.includes("synthdata") && (env.synthdataCmd || env.synthdataCli))
          clients.push(
            new SynthdataTools(
              env.synthdataCmd ?? "",
              workspace,
              env.synthdataCli ? { examplesCli: env.synthdataCli } : {},
            ),
          );
        if (wanted.includes("docs") && knowledge)
          clients.push(new DocsTools(workspace, resolve(flag(args, "--ledger") ?? ".aqa")));
        // What earlier runs observed (3.0.0). Off unless --servers names it.
        if (wanted.includes("memory"))
          clients.push(new MemoryTools(resolve(flag(args, "--ledger") ?? ".aqa"), currentRunId));
        const all = new CompositeTools(clients);
        // A bug filed in Azure DevOps is given the failing test's screenshot,
        // video and trace (the Microsoft server has no call that attaches).
        const tools =
          env.azureDevOps && wanted.includes("ado") && wanted.includes("pw")
            ? new AdoBugEvidence(all, env.azureDevOps, workspace)
            : all;
        return { tools, close: () => mcp.close() };
      })();
  return { specs, ...built, workspace };
}

export async function discover(args: string[], io: CliIo, deps: ToolingDeps = {}): Promise<number> {
  const out = flag(args, "--out") ?? "docs/tools-observed.md";
  const { specs, tools, close } = await buildTooling(args, io, deps);
  try {
    io.err(`aqa discover: connecting to ${specs.length} MCP server(s)…\n`);
    const list = await tools.listTools();
    const report = buildReport(
      [
        ...specs,
        ...LOCAL_SERVERS.filter((n) => list.some((t) => t.server === n)).map((name) => ({
          name,
          command: "(in-process)",
          args: [],
        })),
      ],
      list,
      DEFAULT_MANIFEST,
    );
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, renderReportMarkdown(report), "utf8");
    writeFileSync(out.replace(/\.md$/, "") + ".json", JSON.stringify(report, null, 2), "utf8");
    const unclassified = report.tools.filter((t) => !t.classified).length;
    io.out(
      `aqa discover: ${report.tools.length} tools from ${report.servers.length} server(s); ${unclassified} unclassified → ${out}\n`,
    );
    for (const t of report.tools) io.out(`  ${t.classified ? " " : "!"} ${t.qualified}\n`);
    return 0;
  } finally {
    await close();
  }
}

export async function run(args: string[], io: CliIo, deps: ToolingDeps = {}): Promise<number> {
  const request = positional(args)[0];
  if (!request) return (io.err(`aqa run: missing "<request>"\n`), 1);
  const configPath = flag(args, "--config");
  if (!configPath) return (io.err("aqa run: --config <ai-quality.config.yaml> is required\n"), 1);

  // Load the model plug-ins the config names BEFORE validating it: a plug-in
  // provider (for example bedrock) must be registered before agent.model.provider
  // is checked, and a sign-in auth mode needs its package to build a TokenSource.
  // Env is loaded here so the sign-in can read its non-secret settings; a real
  // run signs in now, a dry run does not (it builds no model).
  const dryRun = args.includes("--dry-run");
  const envFile = flag(args, "--env") ?? ".env";
  const loaded = loadDotEnv(envFile);
  const env = readRuntimeEnv(process.env, { requireAnthropic: false });
  let tokenSource: TokenSource | undefined;
  try {
    const raw = await parseConfigText(
      readFileSync(resolve(configPath), "utf8"),
      extname(configPath),
    );
    ({ tokenSource } = await resolveModelPlugins(raw, env, {
      signIn: !dryRun,
      warn: (m) => io.err(`aqa: ${scrub(m).text}\n`),
    }));
  } catch (err) {
    if (err instanceof ConfigError) return (io.err(`aqa run: ${err.message}\n`), 2);
    throw err;
  }

  const config = await loadAgentConfig(configPath);
  // The kinds of test for this one run. Set on the config itself, so the run's
  // config hash and the story's fingerprint say what the run was really given.
  const kinds = flag(args, "--kinds");
  if (kinds !== undefined) {
    const list = kinds
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    const known: readonly string[] = TEST_TYPES;
    const unknown = list.filter((k) => !known.includes(k));
    if (list.length === 0 || unknown.length > 0) {
      io.err(
        `aqa run: --kinds ${unknown.length > 0 ? `has unknown kind(s) ${unknown.join(", ")}` : "names no kind"} (known: ${TEST_TYPES.join(", ")})\n`,
      );
      return 1;
    }
    config.test_types = list;
  }

  if (!dryRun)
    return live(request, args, config, io, deps, {
      env,
      loaded,
      envFile,
      ...(tokenSource ? { tokenSource } : {}),
    });
  // The same tracker choice the real run makes, so a dry run checks the
  // servers and tools that run would actually use.
  const picked = pickTracker(
    args,
    request,
    readRuntimeEnv(process.env, { requireAnthropic: false }),
  );
  if ("error" in picked) {
    io.err(picked.error);
    return 1;
  }
  const { tools, close } = await buildTooling(
    args,
    io,
    deps,
    config.scope.urls,
    config.llm_fallback,
    picked.tracker === "jira" ? JIRA_SERVERS : DEFAULT_SERVERS,
    config.knowledge,
  );
  try {
    const list = await tools.listTools();
    const gate = new ScopedGate(config.policy, config.scope, {
      sandbox: process.env["AQA_SANDBOX"] === "1",
    });
    io.out(`aqa run --dry-run: "${request}"\n`);
    io.out(`  tracker: ${picked.tracker === "jira" ? "Jira" : "Azure DevOps"}\n`);
    io.out(
      `  config: model ${describeModel(
        config.model,
        undefined,
        readRuntimeEnv(process.env, { requireAnthropic: false }),
      )}, budgets ${config.budgets.steps} steps / ${config.budgets.tokens} tokens\n`,
    );
    io.out(
      `  scope: work_items ${config.scope.work_items.join(",") || "(none)"}; repos ${
        config.scope.repos.join(",") || "(none)"
      }; test_plans ${config.scope.test_plans.join(",") || "(none)"}; urls ${
        config.scope.urls.join(",") || "(none)"
      }\n`,
    );
    io.out(`  ${list.length} tools visible to the gate (class → table decision):\n`);
    for (const t of list) {
      const qname = `${t.server}.${t.name}`;
      io.out(`    ${qname}: ${t.policyClass} → ${config.policy[t.policyClass]}\n`);
      const actions = Object.entries(t.actions ?? {});
      for (const [action, a] of actions) {
        const verdict = gate.judge(
          { toolName: qname, args: { [t.actionArg ?? "action"]: action } },
          t,
        );
        io.out(
          `        ${t.actionArg}=${action}: ${a.policyClass} → ${
            config.policy[a.policyClass]
          }${scopeHint(verdict)}\n`,
        );
      }
      if (actions.length === 0) {
        const hint = scopeHint(gate.judge({ toolName: qname, args: {} }, t));
        if (hint) io.out(`       ${hint}\n`);
      }
    }
    io.out("  no model or tool calls were made.\n");
    return 0;
  } finally {
    await close();
  }
}

// ---------------------------------------------------------------------------

/**
 * A real run: model, tools, gate, approver, ledger, loop. Everything the dry
 * run describes, actually done (PLAN §1 A7).
 */
async function live(
  request: string,
  args: string[],
  config: AgentConfig,
  io: CliIo,
  deps: ToolingDeps,
  preloaded: { env: RuntimeEnv; loaded: string[]; envFile: string; tokenSource?: TokenSource },
): Promise<number> {
  // The .env was loaded once in run() — before the model plug-ins resolved —
  // and passed in here. Reloading it would see the keys already in process.env
  // and report "0 loaded … from the shell", mislabelling where the key came
  // from. The caller read it, so this uses what it was handed.
  const { env, loaded, envFile, tokenSource } = preloaded;

  // Say where the credential came from — for the provider the config names,
  // not for Anthropic by assumption. A stale key already in the shell wins
  // over the file (standard dotenv precedence) and silently shadows it, which
  // otherwise surfaces only as an unexplained 401 (20261007T163224Z). A company
  // sign-in supplies a token instead of a key, so there is no env var to report.
  const credVar = credentialVarFor(config.model, Boolean(tokenSource), env);
  const credValue = credVar ? (process.env[credVar] ?? "") : "";
  const keySource = tokenSource
    ? `sign-in: ${tokenSource.describe()}`
    : !credVar
      ? "no credential needed"
      : loaded.includes(credVar)
        ? `${credVar} ${mask(credValue)} from ${envFile}`
        : credValue
          ? `${credVar} ${mask(credValue)} from the shell environment (NOT ${envFile})`
          : `${credVar} is not set anywhere`;
  io.err(
    `aqa: env ${resolve(envFile)} — ${loaded.length} key(s) loaded; model ${describeModel(
      config.model,
      tokenSource,
      env,
    )}; ${keySource}\n`,
  );

  const approvalMode = flag(args, "--approval") ?? "terminal";
  if (approvalMode !== "file" && approvalMode !== "terminal") {
    io.err(`aqa run: --approval must be "terminal" or "file"\n`);
    return 1;
  }

  const skillName = flag(args, "--skill") ?? "story-to-tests";
  if (skillName !== "story-to-tests" && skillName !== "defect-profile") {
    io.err(`aqa run: --skill must be "story-to-tests" or "defect-profile"\n`);
    return 1;
  }

  // defect-profile queries a project's bug history, so the project name is not
  // optional for it. Checked here, before a token is spent, rather than left to
  // fail somewhere inside the run.
  const picked = pickTracker(args, request, env);
  if ("error" in picked) {
    io.err(picked.error);
    return 1;
  }
  const { tracker, explicitRef, jiraRef } = picked;
  const adoProject = env.azureDevOps?.project;
  // Whose bugs a profile run reads. Azure DevOps names its project in the
  // environment. Jira has no such setting, so the key is --project, or the one
  // Jira project that agent.scope.work_items allows ("SHOP-*").
  let profileProject = adoProject;
  if (skillName === "defect-profile" && tracker === "jira") {
    const named = jiraProfileProject(flag(args, "--project"), config.scope.work_items);
    if ("error" in named) {
      io.err(named.error);
      return 1;
    }
    profileProject = named.project;
  } else if (skillName === "defect-profile" && !adoProject) {
    io.err(
      "aqa run: --skill defect-profile needs AZURE_DEVOPS_ORG_URL and AZURE_DEVOPS_PROJECT " +
        "in the environment or .env. For a Jira project, pass --tracker jira.\n",
    );
    return 1;
  }

  // Only story-to-tests is scoped to ONE story. defect-profile reads whatever
  // bugs the query returns, and each of those reads is scope-checked by the
  // gate at the point of the call — so requiring a single work item up front
  // would be a check about the wrong thing.
  let workItem = "";
  if (skillName === "story-to-tests") {
    // Refuse before spending a token if the request names a work item the
    // config does not allow.
    const raw = explicitRef ?? (tracker === "jira" ? jiraRef : parseWorkItemRef(request));
    // A Jira key is case-insensitive in Jira; it is carried upper-case so the
    // scope list, the @story tag and the ledger all spell it one way.
    const ref = raw !== undefined && tracker === "jira" ? String(normId(raw) ?? raw) : raw;
    if (!ref) {
      io.err(
        'aqa run: no work item in the request. Write it as "AB#1" or as a Jira key like SHOP-12, or pass --work-item <id>.\n',
      );
      return 1;
    }
    if (tracker === "jira" && typeof normId(ref) !== "string") {
      io.err(`aqa run: ${ref} is not a Jira issue key (expected something like SHOP-12).\n`);
      return 1;
    }
    if (!matchesAny(ref, config.scope.work_items, env.sandbox)) {
      io.err(
        `aqa run: work item ${ref} is not in agent.scope.work_items (${
          config.scope.work_items.join(", ") || "empty"
        }).\n`,
      );
      return EXIT_CODES.refused;
    }
    workItem = ref;
  }

  const ledger = new Ledger(flag(args, "--ledger") ?? ".aqa", newRunId());
  // How long `--approval file` waits before treating silence as "no". The
  // default suits a person who stepped away; a joint smoke or a CI run wants
  // seconds, not half an hour, so it is a flag rather than a constant.
  const approvalTimeout = flag(args, "--approval-timeout");
  let timeoutMs: number | undefined;
  if (approvalTimeout !== undefined) {
    const seconds = Number(approvalTimeout);
    if (!Number.isFinite(seconds) || seconds <= 0) {
      io.err("aqa run: --approval-timeout must be a positive number of seconds\n");
      return 1;
    }
    timeoutMs = Math.round(seconds * 1000);
  }
  const approver =
    approvalMode === "file"
      ? new FileApprover({
          dir: join(ledger.dir, APPROVALS_DIR),
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        })
      : new TerminalApprover();

  const {
    tools: mcpTools,
    close,
    workspace,
  } = await buildTooling(
    args,
    io,
    deps,
    config.scope.urls,
    config.llm_fallback,
    tracker === "jira" ? JIRA_SERVERS : DEFAULT_SERVERS,
    config.knowledge,
    ledger.runId,
    config.bug_as,
  );
  try {
    const planName = config.scope.test_plans[0];
    // An account without the Test Plans access level cannot create a plan or a
    // suite; requiring suite membership there fails every run for a reason the
    // agent has no way to act on, so the check becomes a recorded limitation.
    const canCreatePlans = config.capabilities.test_plans;
    // Stage 2 — the ISTQB test types a design must cover. Validated by the
    // config loader; empty means no design stage.
    const testTypes = (config.test_types ?? []) as TestType[];
    // Whether the examples generator is really among this run's tools: a rule
    // that sends a design back for not calling it must not ask for a tool the
    // run does not have.
    const examplesOffered = (await mcpTools.listTools()).some(
      (t) => t.server === "synthdata" && t.name === "examples",
    );
    // The same for document search: the skill text about it is only in the
    // prompt of a run that has the tool, so a run without it reads as before.
    const docsOffered = (await mcpTools.listTools()).some(
      (t) => t.server === "docs" && t.name === "search",
    );
    const memoryOffered = (await mcpTools.listTools()).some(
      (t) => t.server === "memory" && t.name === "recall",
    );
    const skill =
      skillName === "defect-profile"
        ? defectProfileSkill({
            project: profileProject ?? "",
            ...(tracker === "jira" ? { tracker } : {}),
          })
        : storyToTestsSkill({
            workItem,
            ...(tracker === "jira" ? { tracker } : {}),
            ...(adoProject ? { project: adoProject } : {}),
            ...(canCreatePlans && planName ? { testPlan: planName } : {}),
            ...(canCreatePlans ? {} : { requireSuiteMembership: false }),
            ...(testTypes.length > 0 ? { testTypes } : {}),
            ...(config.design_scenarios === true ? { designScenarios: true } : {}),
            ...(config.own_scenarios === true ? { ownScenarios: true } : {}),
            // Stage 0: the framework already in this workspace decides where
            // the scenarios, the spec and the page objects go.
            workspaceDir: workspace,
            // Earlier runs, so an unchanged story keeps its approved design
            // and the run only executes (design/fingerprint.ts).
            previousRuns: () => readRuns(resolve(flag(args, "--ledger") ?? ".aqa")),
            // Evaluation only: ignore earlier runs and existing coverage.
            ...(args.includes("--fresh") ? { fresh: true } : {}),
            ...(examplesOffered ? { examplesOffered: true } : {}),
            ...(docsOffered ? { docsOffered: true } : {}),
            ...(memoryOffered ? { memoryOffered: true } : {}),
            ...(config.agents === "split" ? { agents: "split" as const } : {}),
            // The document index as it is now, for a design carried from an
            // earlier run that cites a passage of it.
            knowledgePassages: () => {
              const index = readIndex(resolve(flag(args, "--ledger") ?? ".aqa"));
              return index.ok ? new Set(index.passages.map((p) => p.id)) : undefined;
            },
            // Failure triage runs in-process by default and sends nothing
            // anywhere. Setting DEFECT_ANALYSIS_URL opts into the service; the
            // value comes from the environment and nowhere else, so that no
            // work item, spec or tool result can nominate an endpoint.
            ...(process.env["DEFECT_ANALYSIS_URL"]
              ? { defectAnalysisUrl: process.env["DEFECT_ANALYSIS_URL"] }
              : {}),
          });
    // The run's own report, counted from the ledger rather than written by the
    // model. Composed here because it needs the ledger, which buildTooling does
    // not and should not know about.
    // The profile reader is available to BOTH skills: one writes the profile,
    // the other reads it to aim its test design. It only ever reads a file.
    const profileTools = new DefectProfileTools(workspace);
    const tools = new CompositeTools([
      mcpTools,
      profileTools,
      new TestDesignTools(ledger, testTypes, workspace, config.design_scenarios === true),
      new HealTools(ledger),
      new SummaryTools(ledger, {
        workItem,
        ...(canCreatePlans || tracker === "jira"
          ? {}
          : {
              limitations: [
                "test suite membership — this Azure DevOps account has no Test Plans access level, " +
                  "so the cases are linked to the story but no suite contains them",
              ],
            }),
      }),
    ]);

    const model =
      deps.buildModel?.(env, config) ??
      buildModel({
        config: config.model,
        env,
        promptVersion: config.prompt_version,
        ...(env.model ? { modelOverride: env.model } : {}),
        ...(config.budgets.maxOutputTokens
          ? { maxOutputTokens: config.budgets.maxOutputTokens }
          : {}),
        ...(tokenSource ? { tokenSource } : {}),
        warn: (m) => io.err(`aqa: ${scrub(m).text}\n`),
      });

    // A model of its own for an agent (`agent.models`): the same provider and
    // credential, another model name.
    const models: Record<string, ReturnType<typeof buildModel>> = {};
    if (!deps.buildModel)
      for (const [agent, name] of Object.entries(config.models ?? {}))
        models[agent] = buildModel({
          config: config.model,
          env,
          promptVersion: config.prompt_version,
          modelOverride: name,
          ...(config.budgets.maxOutputTokens
            ? { maxOutputTokens: config.budgets.maxOutputTokens }
            : {}),
          ...(tokenSource ? { tokenSource } : {}),
          warn: (m) => io.err(`aqa: ${scrub(m).text}\n`),
        });

    io.err(`aqa run ${ledger.runId}: "${request}"\n`);
    io.err(
      `aqa: skill ${skill.name}, ${
        workItem
          ? `${tracker === "jira" ? "Jira issue" : "work item"} ${workItem}`
          : `project ${profileProject ?? "?"}`
      }, model ${model.model}, approval ${approvalMode}\n`,
    );
    if (skillName === "defect-profile")
      io.err(
        `aqa: bug reads are scope-checked per ${tracker === "jira" ? "issue" : "work item"} — ids outside agent.scope.work_items ` +
          "are refused and recorded as out of scope, not classified\n",
      );
    if (skillName === "story-to-tests" && tracker === "jira")
      io.err(
        "aqa: Jira keeps no test cases — the feature file's @story tags are the record; " +
          "the run's QA report is posted to the story's QA sub-task\n",
      );
    else if (skillName === "story-to-tests" && !canCreatePlans)
      io.err(
        "aqa: capabilities.test_plans is false — cases will be created and linked, " +
          "but no plan or suite (this account has no Test Plans access level)\n",
      );
    io.err(`aqa: ledger ${ledger.dir}\n`);
    const project = projectVersion(workspace, {
      exclude: [resolve(flag(args, "--ledger") ?? ".aqa")],
    });
    if (project) io.err(`aqa: project at ${describeProject(project)}\n`);

    // A live line per interesting event.
    //
    // The run used to print its approvals and its final status and nothing
    // else, so a suite that executed and passed looked exactly like a suite
    // that never started — for minutes at a time. Everything here is already
    // in the ledger; this only stops the operator having to read it afterwards
    // to find out what happened while they were watching.
    const blockedSeen = new Set<string>();
    const stages = new StageTracker();
    ledger.onAppend = (e) =>
      io.err(liveLine(e) + blockedOriginLine(e, blockedSeen) + stages.line(e));

    const result = await runLoop({
      requestText: request,
      versions: {
        attestqa: VERSION,
        commit: COMMIT,
        ...(ownBdd2pw()?.version ? { bdd2pw: ownBdd2pw()?.version as string } : {}),
      },
      ...(project ? { project } : {}),
      model,
      ...(Object.keys(models).length > 0 ? { models } : {}),
      tools,
      gate: new ScopedGate(config.policy, config.scope, { sandbox: env.sandbox }),
      approver,
      skill,
      ledger,
      config,
      workspaceDir: workspace,
    });

    // The agent's own closing words. Shown here, and only here: they are its
    // account of its work, not a counted result, so they are not posted.
    io.out(
      result.status === "done"
        ? `\ndone — agent's note (its own words, not posted to the story):\n${result.summary}\n`
        : `\n${result.status}: ${result.summary}\n`,
    );
    io.out(`  ${result.events} events in ${ledger.dir}\n`);
    io.out(`  replay: aqa replay ${ledger.dir}\n`);
    return result.exitCode;
  } finally {
    await close();
  }
}

/** Show, in the dry run, which argument a tool still needs before it can pass the gate. */
function scopeHint(v: { decision: string; reason: string }): string {
  return v.decision === "refuse" && /required for scope checks/.test(v.reason)
    ? ` — ${v.reason}`
    : "";
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}

function positional(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("--")) {
      if (a !== "--dry-run" && a !== "--fresh" && a !== "--no-open") i++; // skip the value of a --flag value pair
      continue;
    }
    out.push(a);
  }
  return out;
}

/**
 * `aqa serve`: the project in a web page on this machine (src/serve/server.ts).
 * Returns when the process is told to stop.
 */
export async function serve(
  args: string[],
  io: CliIo,
  hooks: { stopped?: Promise<void>; started?: (url: string) => void } = {},
): Promise<number> {
  // With no config yet the page opens on its set-up screen, which writes one:
  // `aqa serve` in an empty folder is how a project starts.
  const workspaceDir = resolve(flag(args, "--workspace") ?? ".");
  const configPath = flag(args, "--config") ?? join(workspaceDir, CONFIG_FILE);
  if (!existsSync(workspaceDir)) return (io.err(`aqa serve: no folder at ${workspaceDir}\n`), 1);
  if (!existsSync(resolve(configPath)))
    io.err(`aqa serve: no config at ${resolve(configPath)} yet; the page opens on Set up\n`);
  const given = flag(args, "--port");
  const port = given === undefined ? 4317 : Number(given);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    return (io.err("aqa serve: --port must be a port number, or 0 for any free one\n"), 1);
  const envFile = flag(args, "--env");
  let serving;
  try {
    serving = await startServer({
      ctx: {
        configFile: resolve(configPath),
        workspace: workspaceDir,
        ledgerRoot: resolve(flag(args, "--ledger") ?? ".aqa"),
        liveLine,
      },
      version: VERSION,
      port,
      searchPorts: given === undefined,
      ...(envFile ? { envFile: resolve(envFile) } : {}),
      // The same node, the same flags and the same CLI file that is running now.
      cli: { command: process.execPath, args: [...process.execArgv, process.argv[1] ?? ""] },
    });
  } catch (e) {
    return (io.err(`aqa serve: ${(e as Error).message}\n`), 1);
  }
  io.out(`aqa serve: ${serving.url}\n`);
  io.err("aqa serve: this machine only (127.0.0.1). Ctrl+C stops it.\n");
  hooks.started?.(serving.url);
  if (!args.includes("--no-open")) openInBrowser(serving.url);
  await (hooks.stopped ??
    new Promise<void>((done) => {
      process.once("SIGINT", () => done());
      process.once("SIGTERM", () => done());
    }));
  await serving.close();
  return 0;
}

/** Best effort: a machine with no browser to open still has the address printed. */
function openInBrowser(url: string): void {
  try {
    const [command, commandArgs] =
      process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : process.platform === "darwin"
          ? ["open", [url]]
          : ["xdg-open", [url]];
    const child = spawn(command as string, commandArgs as string[], {
      stdio: "ignore",
      detached: true,
      windowsHide: true,
    });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    /* the address is on the terminal */
  }
}

/**
 * One short line for an event worth watching, or "" for the rest.
 *
 * Deliberately narrow. A line per tool call would bury the two things an
 * operator is actually waiting for — did the suite run, and what did triage
 * make of it — under thirty reads of the same file.
 */
/**
 * The agent's browser only reaches the origins in scope.urls (the Playwright
 * server runs with --allowed-origins). An application whose page calls an API
 * on another origin then renders without its data, and the agent goes on to
 * design tests against an empty page — Toolshop's UI on :4200 calls its API on
 * :8091 (run 20261017T163249Z). Said once per origin, to the person, because
 * the fix is in the config, not in anything the agent can do.
 */
export function blockedOriginLine(e: AnyRunEvent, seen: Set<string>): string {
  if (e.kind !== "observation") return "";
  const text = JSON.stringify((e.payload as { result?: unknown }).result ?? "");
  if (!text.includes("ERR_BLOCKED_BY_CLIENT")) return "";
  let out = "";
  for (const m of text.matchAll(
    /ERR_BLOCKED_BY_CLIENT[^@]{0,80}@ (https?:\/\/[^/\s:'"\\]+(?::\d+)?)/g,
  )) {
    const origin = m[1] as string;
    if (seen.has(origin)) continue;
    seen.add(origin);
    out +=
      `aqa: the agent's browser refused requests to ${origin} — it is not in scope.urls, so the page ` +
      `may be missing its data; if it belongs to the application, add it to scope.urls\n`;
  }
  return out;
}

export function liveLine(e: AnyRunEvent): string {
  const p = e.payload as unknown as Record<string, unknown>;
  switch (e.kind) {
    // A call the RUNTIME decided on, not the model. Ordinary calls stay silent —
    // thirty reads of one file is not news — but this one is: it is the
    // difference between a step that cost an inference and a step that did not,
    // and without the line an operator cannot tell them apart on screen.
    case "call": {
      if (p["origin"] !== "runtime") return "";
      const why = String(p["why"] ?? "").trim();
      const what = `${String(p["server"] ?? "")}.${String(p["toolName"] ?? "")}`;
      const name = what === "pw.run_tests" ? "running the suite" : `calling ${what}`;
      return `aqa: ${name} itself — ${why || "the conditions for it are met"} (no model turn)\n`;
    }
    case "observation": {
      const r = p["result"];
      if (typeof r !== "object" || r === null) return "";
      const rec = r as Record<string, unknown>;
      if (rec["kind"] === "preflight") {
        // Stage 1: what the runtime read before the model's first turn.
        const s = (rec["summary"] ?? {}) as Record<string, number>;
        const n = (k: string) => s[k] ?? 0;
        // A refusal is reported as a refusal. "0 tasks" and "tasks refused by
        // scope" are different facts with different fixes, and the first
        // version of this line printed the second as the first.
        const epic = n("epicRead") ? "read" : n("epicRefused") ? "REFUSED (scope)" : "none";
        const tasks = n("tasksRefused")
          ? `${n("tasksRefused")} task(s) REFUSED (scope)`
          : `${n("tasksRead")} task(s)`;
        const bugs = n("openBugsRefused")
          ? `${n("openBugsRefused")} open bug(s) found but REFUSED (scope)`
          : `${n("openBugsRead")} open bug(s) (${n("openBugsExcluded")} agent-filed left out)`;
        const fw =
          s["frameworkFound"] === undefined
            ? ""
            : s["frameworkFound"]
              ? `aqa: framework — ${n("existingSpecs")} existing spec(s) in this project's layout\n`
              : "aqa: framework — NONE FOUND; point --workspace at a Playwright project (npm init playwright@latest creates one)\n";
        return (
          fw +
          `aqa: context — story ${n("storyRead") ? "read" : "NOT READ"}, ` +
          `${n("existingTestCases")} existing test case(s), epic ${epic}, ` +
          `${n("siblingsRead")} sibling stor${n("siblingsRead") === 1 ? "y" : "ies"}, ${tasks}, ` +
          `${n("commentsRead")} comment(s) (${n(
            "commentsExcluded",
          )} run reports left out), ${bugs}\n`
        );
      }
      if (rec["recorded"] === true && typeof rec["items"] === "number") {
        const already = Array.isArray(rec["alreadyTested"])
          ? (rec["alreadyTested"] as string[]).length
          : 0;
        const fresh = Array.isArray(rec["newItems"])
          ? (rec["newItems"] as string[]).length
          : undefined;
        const changedN = Array.isArray(rec["changedItems"])
          ? (rec["changedItems"] as string[]).length
          : 0;
        if (already > 0 || changedN > 0)
          return (
            `aqa: test design approved — ${rec["items"]} item(s): ${already} already tested, ` +
            (changedN > 0 ? `${changedN} changed (their tests are updated first), ` : "") +
            `${fresh ?? 0} new${
              fresh === 0 && changedN === 0 ? " — running the tests that exist" : ""
            }\n`
          );
        return `aqa: test design approved — ${rec["items"]} item(s); tests are written from it\n`;
      }
      if (!("passed" in rec) || !("failed" in rec)) return "";
      const green = rec["green"] === true;
      const known = (Array.isArray(rec["tests"]) ? rec["tests"] : []).filter(
        (t) => (t as Record<string, unknown> | null)?.["status"] === "expected-failure",
      ).length;
      return (
        `aqa: suite ${green ? "green" : "red"} — ${num(rec["passed"])} passed, ` +
        `${num(rec["failed"])} failed, ${num(rec["skipped"])} skipped` +
        (known > 0 ? ` (${known} of the passed: known bug reproduced, failing as expected)` : "") +
        (Array.isArray(rec["unimplemented"]) && rec["unimplemented"].length > 0
          ? `, ${rec["unimplemented"].length} not implemented (steps still TODO — they ran but checked nothing)`
          : "") +
        "\n"
      );
    }
    case "route": {
      const label: Record<string, string> = {
        P0: "STOP",
        A: "author the tests",
        A2: "complete what is missing",
        B: "execute the tests that exist",
      };
      const path = String(p["path"] ?? "?");
      const denied = Array.isArray(p["denied"]) ? (p["denied"] as string[]).length : 0;
      return (
        `aqa: route ${path} — ${label[path] ?? "?"}: ${String(p["reason"] ?? "")}` +
        (denied > 0 ? ` (${denied} authoring tool(s) not offered)` : "") +
        "\n"
      );
    }
    case "agent": {
      const role = String(p["role"] ?? "");
      const tools = Array.isArray(p["tools"]) ? (p["tools"] as string[]).length : 0;
      if (typeof p["stoodDown"] === "string")
        return `aqa: the repair step has nothing to change for "${p["stoodDown"]}"\n`;
      return role === "default"
        ? "aqa: back to the full toolset\n"
        : `aqa: ${role} agent takes over — ${String(
            p["because"] ?? "",
          )}; it may use ${tools} tool(s), nothing else\n`;
    }
    case "triage": {
      const runLevel = p["runLevel"];
      if (typeof runLevel === "string") {
        return runLevel === "environmental"
          ? "aqa: nothing in this run measured the product — it failed before the tests reached it (application down, a test fixture missing, or a setup step such as a pop-up in the way)\n"
          : `aqa: nothing in this run measured the product — the test runner itself failed (${runLevel})\n`;
      }
      const verdicts = Array.isArray(p["verdicts"]) ? p["verdicts"] : [];
      if (verdicts.length === 0)
        // No failing test is not the same as green: tests with empty TODO
        // steps pass without checking anything, and the suite line above
        // already said whether the run is green (20261022T102919Z printed
        // "suite red — … 2 not implemented" and then "suite is green").
        return "aqa: no test is failing now — nothing is held for you\n";
      const by = new Map<string, number>();
      const frozen = new Set(
        (Array.isArray(p["quarantined"]) ? (p["quarantined"] as string[]) : []).map(
          (t) => t.split("\u203a").pop()?.trim() ?? t,
        ),
      );
      for (const v of verdicts) {
        const r = v as Record<string, unknown>;
        let c = String(r["category"] ?? "?");
        const rationale = String(r["rationale"] ?? "");
        // Held for a person only when quarantined (a proven test, a confident
        // verdict — triage/quarantine.ts). A new test that has never passed
        // stays the agent's to check, whatever the classifier guessed.
        if (
          c === "real-defect" &&
          !frozen.has(
            String(r["test"] ?? "")
              .split("\u203a")
              .pop()
              ?.trim() ?? "",
          ) &&
          Number(r["confidence"] ?? 1) > NO_SIGNATURE_CONFIDENCE
        )
          c = "unproven";
        // Say what the classifier actually knows. A real-defect at the
        // no-pattern confidence is a default, not a judgement, and a "flake"
        // that is invalid test code is the test's fault.
        if (
          rationale.startsWith(TEST_CODE_RATIONALE) ||
          rationale.startsWith(EDIT_REGRESSION_RATIONALE)
        )
          c = "test-defect";
        else if (c === "real-defect" && Number(r["confidence"] ?? 1) <= NO_SIGNATURE_CONFIDENCE)
          c = "unrecognised";
        by.set(c, (by.get(c) ?? 0) + 1);
      }
      // In words, not in the classifier's vocabulary. "4 flake" told an
      // operator nothing about what happens next, and "real-defect" reads as a
      // verdict on the product when it means "this one goes to a person".
      const say: Record<string, (n: number) => string> = {
        "real-defect": (n) => `${n} look${n === 1 ? "s" : ""} like a product defect — held for you`,
        flake: (n) => `${n} may be flaky — re-running to find out`,
        "test-defect": (n) =>
          `${n} look${n === 1 ? "s" : ""} like the test's fault — the agent fixes ${
            n === 1 ? "it" : "them"
          }`,
        environmental: (n) => `${n} never reached the product (setup or environment failed)`,
        unproven: (n) =>
          `${n} new test${n === 1 ? "" : "s"} failing that ${
            n === 1 ? "has" : "have"
          } never passed — ` + "the agent checks the test first; not yet a defect",
        unrecognised: (n) =>
          `${n} matched no known failure pattern — held for you as possible defect${
            n === 1 ? "" : "s"
          }, at low confidence (0.1)`,
      };
      const parts = [...by]
        .map(([c, n]) => (say[c] ? (say[c] as (x: number) => string)(n) : `${n} ${c}`))
        .join("; ");
      return `aqa: ${verdicts.length} failure(s) triaged — ${parts}\n`;
    }
    case "policy": {
      // Only the bug-handling decisions: every other policy line would bury
      // the ones an operator is waiting for.
      const reason = String(p["reason"] ?? "");
      if (reason.startsWith("deferred until execution finishes")) {
        const title = /"([^"]+)"/.exec(reason)?.[1] ?? "bug";
        return `aqa: bug proposal held until the run finishes — ${title}\n`;
      }
      if (reason.startsWith("dropped at end of run")) {
        return `aqa: bug proposal ${reason.replace(/^dropped at end of run — /, "dropped — ")}\n`;
      }
      // Stage 2: a design the runtime sent back, with what was wrong — the
      // reviewer is only asked once these are gone.
      if (p["toolName"] === "aqa.test_design" && p["decision"] === "refuse") {
        const problems = reason.split("\n- ").slice(1);
        return (
          `aqa: the design was sent back to the agent — ${problems.length || 1} thing(s) to fix\n` +
          problems.map((x) => `       - ${x}\n`).join("")
        );
      }
      if (reason.includes("no test design has been approved yet")) {
        return "aqa: the suite may not run until a test design is approved\n";
      }
      return "";
    }
    case "verify": {
      const gaps = Array.isArray(p["gaps"]) ? p["gaps"] : [];
      if (p["done"] === true) return "aqa: checks passed — the run did what this story needed\n";
      // The gap codes are for the ledger; a person reading a terminal wants the
      // first sentence of the reason.
      const first = gaps
        .slice(0, 3)
        .map((g) => {
          const r = g as Record<string, unknown>;
          const message = String(r["message"] ?? "");
          // A sentence that ends in a colon introduces its list; the list is the point.
          const sentence = message.split(/(?<=\.)\s/)[0] ?? message;
          return `       - ${sentence.slice(0, 240)}`;
        })
        .join("\n");
      const more = gaps.length > 3 ? `\n       … and ${gaps.length - 3} more` : "";
      return `aqa: ${gaps.length} thing(s) still unfinished\n${first}${more}\n`;
    }
    default:
      return "";
  }
}

function num(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

/**
 * The first Jira issue key in a request, upper-case only: free text is full of
 * lower-case word-dash-number shapes ("utf-8", "covid-19") that are not keys.
 */
export function parseJiraKey(text: string): string | undefined {
  return /\b([A-Z][A-Z0-9_]+-\d+)\b/.exec(text)?.[1];
}

/**
 * Which tracker a run's story lives in: --tracker, else the work item's own
 * shape (SHOP-12 is Jira, 44 is Azure DevOps). Jira is never guessed from a key
 * in the request text unless Jira is configured. Shared by the real run and the
 * dry run, so the two can never disagree about which servers to connect.
 */
export function pickTracker(
  args: string[],
  request: string,
  env: RuntimeEnv,
):
  | { tracker: Tracker; explicitRef: string | undefined; jiraRef: string | undefined }
  | { error: string } {
  const trackerFlag = flag(args, "--tracker");
  if (trackerFlag !== undefined && !(TRACKERS as readonly string[]).includes(trackerFlag))
    return { error: `aqa run: --tracker must be one of ${TRACKERS.join(", ")}\n` };
  const explicitRef = flag(args, "--work-item");
  const jiraRef = env.jira ? parseJiraKey(request) : undefined;
  const tracker: Tracker =
    (trackerFlag as Tracker | undefined) ??
    (explicitRef !== undefined
      ? typeof normId(explicitRef) === "string"
        ? "jira"
        : "ado"
      : !parseWorkItemRef(request) && jiraRef
        ? "jira"
        : "ado");
  if (tracker === "jira" && !env.jira)
    return {
      error:
        "aqa run: this is a Jira story, but JIRA_BASE_URL and its credential are not set " +
        "(JIRA_EMAIL + JIRA_API_TOKEN for Cloud, or JIRA_PAT for Data Center) in the environment or .env.\n",
    };
  return { tracker, explicitRef, jiraRef };
}

/**
 * The Jira project a defect-profile run reads: the one named, or the only one
 * the scope allows. Two projects in scope and none named is refused rather than
 * guessed — a profile of the wrong product aims every later test design wrong.
 */
export function jiraProfileProject(
  named: string | undefined,
  scope: readonly string[],
): { project: string } | { error: string } {
  const key = /^[A-Z][A-Z0-9_]+$/;
  if (named !== undefined) {
    const project = named.trim().toUpperCase();
    return key.test(project)
      ? { project }
      : { error: `aqa run: --project "${named}" is not a Jira project key (e.g. SHOP).\n` };
  }
  const inScope = [
    ...new Set(
      scope
        .map((s) => /^([A-Za-z][A-Za-z0-9_]+)-(?:\*|\d+)$/.exec(s.trim())?.[1]?.toUpperCase())
        .filter((p): p is string => p !== undefined),
    ),
  ];
  if (inScope.length === 1 && inScope[0] !== undefined) return { project: inScope[0] };
  return {
    error:
      inScope.length === 0
        ? "aqa run: --skill defect-profile with --tracker jira needs the Jira project: pass " +
          '--project <KEY>, or allow it in agent.scope.work_items (e.g. "SHOP-*").\n'
        : `aqa run: agent.scope.work_items allows ${inScope.length} Jira projects (${inScope.join(
            ", ",
          )}); say which one to profile with --project <KEY>.\n`,
  };
}

/**
 * `aqa seed`: application seed data from the project's schema. See USAGE and
 * seed/seed.ts. Offline apart from the generator itself: no model, no tracker,
 * no ledger, and nothing is loaded anywhere.
 */
export async function seed(
  args: string[],
  io: CliIo,
  runner?: Parameters<typeof generateSeed>[0]["runner"],
): Promise<number> {
  const schema = flag(args, "--schema");
  if (!schema) {
    io.err("aqa seed: --schema <schema.sql> is required\n");
    return 1;
  }
  loadDotEnv(flag(args, "--env") ?? ".env");
  const whole = (name: string): number | undefined | null => {
    const v = flag(args, name);
    if (v === undefined) return undefined;
    return /^\d+$/.test(v) ? Number(v) : null;
  };
  const rows = whole("--rows");
  const seedValue = whole("--seed");
  if (rows === null || seedValue === null) {
    io.err(`aqa seed: ${rows === null ? "--rows" : "--seed"} must be a whole number\n`);
    return 1;
  }
  const formats = (flag(args, "--format") ?? "csv")
    .split(",")
    .map((f) => f.trim().toLowerCase())
    .filter(Boolean);
  const out = flag(args, "--out");
  const profile = flag(args, "--profile");
  const result = await generateSeed({
    cli: process.env["SYNTHDATA_CLI"] ?? "",
    workspace: flag(args, "--workspace") ?? ".",
    schema,
    formats,
    force: args.includes("--force"),
    ...(out !== undefined ? { out } : {}),
    ...(profile !== undefined ? { profile } : {}),
    ...(rows !== undefined ? { rows } : {}),
    ...(seedValue !== undefined ? { seed: seedValue } : {}),
    ...(runner ? { runner } : {}),
  });
  if (!result.ok) {
    io.err(`aqa seed: ${result.message}\n`);
    return 1;
  }
  io.out(renderSeed(result, formats));
  return 0;
}

/**
 * `aqa index`: the search index of the project's documents. See USAGE and
 * knowledge/build.ts. Offline: no model, no tracker, no browser — and it reads
 * one key of the config, so a provider plug-in need not be installed to run it.
 */
export async function index(args: string[], io: CliIo): Promise<number> {
  const file = flag(args, "--config");
  if (!file) {
    io.err("aqa index: --config <ai-quality.config.yaml> is required\n");
    return 1;
  }
  const path = resolve(file);
  if (!existsSync(path)) {
    io.err(`aqa index: config file not found: ${path}\n`);
    return 1;
  }
  const raw = (await parseConfigText(readFileSync(path, "utf8"), extname(path))) as {
    agent?: { knowledge?: unknown };
  } | null;
  const knowledge = knowledgeConfig(raw?.agent?.knowledge, `${path}: agent.knowledge`);
  const result = await buildIndex({
    workspace: flag(args, "--workspace") ?? ".",
    ledgerRoot: flag(args, "--ledger") ?? ".aqa",
    paths: knowledge?.paths ?? [],
    version: packageVersion(),
  });
  if (!result.ok) {
    io.err(`aqa index: ${result.message}\n`);
    return 1;
  }
  io.out(renderIndex(result));
  return 0;
}

const ASK_VALUE_FLAGS = ["--config", "--workspace", "--ledger", "--env"];
const ASK_SWITCHES = ["--json", "--list"];

/**
 * `aqa ask`: a question answered from the project's documents. See USAGE and
 * sme/answer.ts. `deps.model` is for tests; the product uses the project's model.
 */
export async function ask(
  args: string[],
  io: CliIo,
  deps: Pick<AskOptions, "model"> = {},
): Promise<number> {
  const wrong = (message: string): number => {
    io.err(`aqa ask: ${message}\n`);
    return 2;
  };
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (ASK_VALUE_FLAGS.includes(a)) {
      if (args[++i] === undefined) return wrong(`${a} needs a value`);
    } else if (a.startsWith("--") && !ASK_SWITCHES.includes(a)) {
      return wrong(`unknown option ${a}`);
    } else if (!a.startsWith("--")) words.push(a);
  }
  const json = args.includes("--json");
  const ledgerRoot = resolve(flag(args, "--ledger") ?? ".aqa");
  if (args.includes("--list")) {
    const asked = readQuestions(ledgerRoot);
    io.out(
      json
        ? asked
            .reverse()
            .map((r) => `${JSON.stringify(r)}\n`)
            .join("")
        : renderQuestions(asked),
    );
    return 0;
  }
  if (words.length === 0)
    return wrong('give a question: aqa ask "<question>" --config <ai-quality.config.yaml>');
  const file = flag(args, "--config");
  if (!file) return wrong("--config <ai-quality.config.yaml> is required");
  const configFile = resolve(file);
  if (!existsSync(configFile)) return wrong(`config file not found: ${configFile}`);
  const env = flag(args, "--env");
  const outcome = await askDocuments({
    workspace: resolve(flag(args, "--workspace") ?? "."),
    ledgerRoot,
    configFile,
    question: words.join(" "),
    version: packageVersion(),
    ...(env ? { envFile: resolve(env) } : {}),
    ...(deps.model ? { model: deps.model } : {}),
  });
  if (!outcome.ok) return wrong(outcome.message);
  const { record } = outcome;
  if (json) io.out(`${JSON.stringify(record)}\n`);
  if (record.result === "error") {
    io.err(`aqa ask: ${record.error ?? "the question could not be answered"}\n`);
    return 1;
  }
  if (!json) io.out(renderAnswer(record));
  return record.result === "not_covered" ? 3 : 0;
}

/**
 * `aqa memory`: the facts earlier runs support, rebuilt from their ledgers. See
 * USAGE and memory/facts.ts. Offline: it reads ledgers and writes one folder.
 */
export function memory(args: string[], io: CliIo): number {
  const [action, ...rest] = args;
  const ledgerRoot = resolve(flag(rest, "--ledger") ?? ".aqa");
  if (action === "rebuild") {
    if (!existsSync(join(ledgerRoot, "runs"))) {
      io.err(`aqa memory: no runs under ${ledgerRoot}\n`);
      return 1;
    }
    io.out(renderRebuild(rebuildMemory({ ledgerRoot, version: packageVersion() })));
    return 0;
  }
  if (action === "list" || action === "why") {
    const read = readFacts(ledgerRoot);
    if (!read.ok) {
      io.err(`aqa memory: ${read.message}\n`);
      return 1;
    }
    if (action === "list") {
      const kind = flag(rest, "--kind");
      if (kind !== undefined && !(FACT_KINDS as readonly string[]).includes(kind)) {
        io.err(`aqa memory: --kind is one of ${FACT_KINDS.join(", ")}\n`);
        return 1;
      }
      io.out(renderList(read.facts, kind));
      return 0;
    }
    const key = positional(rest)[0];
    if (!key) {
      io.err("aqa memory why: give the key of a fact; aqa memory list prints them\n");
      return 1;
    }
    const fact = read.facts.find((f) => f.key === key);
    if (!fact) {
      io.err(`aqa memory: no fact with the key ${key}; aqa memory list prints them\n`);
      return 1;
    }
    io.out(renderWhy(fact, ledgerRoot));
    return 0;
  }
  io.err("aqa memory: use rebuild, list or why\n");
  return 1;
}

/** Flags of `aqa eval` that take a value, so what follows one is not read as a run folder. */
const EVAL_VALUE_FLAGS = ["--gold", "--on", "--off", "--ledger", "--prices", "--out", "--html"];

/**
 * `aqa eval`: recorded runs and a gold file in, `eval.json` out. See USAGE and
 * report/eval.ts. Offline: it reads ledgers, the document index and two files.
 */
export async function evalCommand(args: string[], io: CliIo): Promise<number> {
  const goldFile = flag(args, "--gold");
  if (!goldFile) {
    io.err("aqa eval: --gold <gold.json> is required\n");
    return 1;
  }
  const read = async (file: string, what: string): Promise<unknown> => {
    const path = resolve(file);
    if (!existsSync(path)) throw new ConfigError(`${what} not found: ${path}`);
    return parseConfigText(readFileSync(path, "utf8"), extname(path));
  };
  try {
    const gold = parseGold(await read(goldFile, "gold file"), goldFile);
    const pricesFile = flag(args, "--prices");
    const prices = pricesFile
      ? parsePrices(await read(pricesFile, "price table"), pricesFile)
      : DEFAULT_PRICES;

    const positional: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i] as string;
      if (EVAL_VALUE_FLAGS.includes(a)) i++;
      else if (!a.startsWith("--")) positional.push(a);
    }
    const paths = (name: string): string[] =>
      (flag(args, name) ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    const groups: Array<{ arm?: "on" | "off"; path: string }> = [
      ...positional.map((path) => ({ path })),
      ...paths("--on").map((path) => ({ arm: "on" as const, path })),
      ...paths("--off").map((path) => ({ arm: "off" as const, path })),
    ];
    const runs = [];
    for (const g of groups) {
      const folders = runFolders(g.path);
      if (folders.length === 0)
        throw new ConfigError(
          `no run found at ${resolve(g.path)} (a run folder holds events.jsonl)`,
        );
      for (const f of folders) runs.push({ ...readRun(f), ...(g.arm ? { arm: g.arm } : {}) });
    }

    const skip = args.includes("--skip-retrieval");
    let keywords;
    let asked;
    if (gold.retrieval.length + gold.ask.length > 0 && !skip) {
      const ledger = flag(args, "--ledger") ?? ".aqa";
      const index = readIndex(ledger);
      if (!index.ok)
        throw new ConfigError(
          `${index.message}. The gold file has ${gold.retrieval.length} retrieval question(s) and ` +
            `${gold.ask.length} question(s) to ask; ` +
            "name the ledger that holds the index with --ledger, or pass --skip-retrieval",
        );
      if (gold.retrieval.length > 0) keywords = index.keywords;
      // The answers are read from the record `aqa ask` and the page write; nothing is asked here.
      if (gold.ask.length > 0) asked = { index, record: readQuestions(ledger) };
    }
    if (runs.length === 0 && !keywords && !asked)
      throw new ConfigError(
        "nothing to score: give run folders, or a gold file with retrieval questions or questions to ask",
      );

    const result = evaluate({
      gold,
      goldFile,
      prices,
      runs,
      ...(keywords ? { index: keywords } : {}),
      ...(asked ? { ask: asked } : {}),
    });
    const out = resolve(flag(args, "--out") ?? "eval.json");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(result, null, 2) + "\n", "utf8");
    const html = flag(args, "--html");
    if (html) {
      // The same result as a page: one file, nothing fetched (report/eval-html.ts).
      const page = resolve(html);
      mkdirSync(dirname(page), { recursive: true });
      writeFileSync(page, renderEvalHtml(result), "utf8");
    }
    io.out(renderEval(result, out) + (html ? `Page: ${resolve(html)}` + "\n" : ""));
    return barsMissed(result).length > 0 ? 3 : 0;
  } catch (e) {
    if (e instanceof GoldError || e instanceof PriceError || e instanceof ConfigError) {
      io.err(`aqa eval: ${e.message}\n`);
      return 1;
    }
    throw e;
  }
}

/** `aqa check-rules`: today's rules against recorded runs. See USAGE. */
export function coverage(args: string[], io: CliIo): number {
  const workspace = flag(args, "--workspace");
  if (!workspace) {
    io.err("aqa coverage: --workspace <playwright-project> is required\n");
    return 1;
  }
  const root = resolve(workspace);
  const ledgerRoot = resolve(flag(args, "--ledger") ?? ".aqa");
  const runsDir = join(ledgerRoot, "runs");
  const ledgers: RunLedger[] = existsSync(runsDir)
    ? readdirSync(runsDir)
        .filter((d) => existsSync(join(runsDir, d, LEDGER_FILE)))
        .map((d) => ({ runId: d, events: readLedgerFile(join(runsDir, d, LEDGER_FILE)) }))
    : [];
  const story = flag(args, "--story");
  const storyId = story === undefined ? undefined : normId(story);
  const stories = storyCoverage(
    ledgers,
    readSourceFiles(root),
    storyId === undefined ? {} : { story: storyId },
  );
  const text = args.includes("--json")
    ? JSON.stringify(stories, null, 2) + "\n"
    : renderCoverage(stories);
  const out = flag(args, "--out");
  if (out) {
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(resolve(out), text, "utf8");
    io.out(`aqa coverage: wrote ${out}\n`);
  } else io.out(text);
  const complete = stories.every(
    (s) =>
      s.designRun !== undefined &&
      s.uncoveredCriteria.length === 0 &&
      s.items.every((i) => i.state === "passing" || i.state === "known bug reproduced"),
  );
  return complete ? 0 : 3;
}

export async function checkRules(args: string[], io: CliIo): Promise<number> {
  const dirs = positional(args);
  const configPath = flag(args, "--config");
  if (dirs.length === 0 || !configPath) {
    io.err("aqa check-rules: <run-dir>... and --config <ai-quality.config.yaml> are required\n");
    return 1;
  }
  // Register a plug-in provider the config may name (so validation accepts it);
  // no model is built here and nothing is signed in — this only re-judges
  // recorded ledgers against today's rules.
  try {
    const raw = await parseConfigText(
      readFileSync(resolve(configPath), "utf8"),
      extname(configPath),
    );
    await resolveModelPlugins(raw, readRuntimeEnv(process.env, { requireAnthropic: false }), {
      signIn: false,
    });
  } catch (err) {
    if (err instanceof ConfigError) return (io.err(`aqa check-rules: ${err.message}\n`), 2);
    throw err;
  }
  const config = await loadAgentConfig(configPath);
  const workspace = flag(args, "--workspace");
  let deadlocks = 0;
  for (const dir of dirs) {
    const events = readLedgerFile(join(dir, LEDGER_FILE));
    if (events.length === 0) {
      io.err(`aqa check-rules: no ledger in ${dir}\n`);
      continue;
    }
    const request = String(
      (events[0]?.payload as unknown as Record<string, unknown> | undefined)?.["text"] ?? "",
    );
    const ref = parseJiraKey(request) ?? parseWorkItemRef(request) ?? "";
    const tracker: Tracker = typeof normId(ref) === "string" ? "jira" : "ado";
    const skill = storyToTestsSkill({
      workItem: ref,
      ...(tracker === "jira" ? { tracker } : {}),
      ...((config.test_types ?? []).length > 0
        ? { testTypes: config.test_types as TestType[] }
        : {}),
      ...(config.design_scenarios === true ? { designScenarios: true } : {}),
      ...(workspace ? { workspaceDir: resolve(workspace) } : {}),
    });
    const r = replayRules(events, skill);
    io.out(
      `\n${r.runId}  "${request}"  — ${r.proposals} proposal(s), ${r.stillRefused} refused today\n`,
    );
    if (r.changed.length === 0) io.out("  every decision is the same today\n");
    for (const c of r.changed)
      io.out(
        `  #${c.eventId} ${c.toolName}: then ${c.then}, today ${c.now}${
          c.reason ? ` — ${c.reason}` : ""
        }\n`,
      );
    if (r.probe) {
      io.out(`  end point: route A2, still missing ${r.probe.missing.join(", ")}\n`);
      for (const t of r.probe.tried)
        io.out(
          `    ${t.refused ? "REFUSED" : "allowed"}  ${t.action}${
            t.refused ? ` — ${t.refused}` : ""
          }\n`,
        );
      if (r.probe.deadlock) {
        deadlocks++;
        io.out("  DEADLOCK: no way to write the missing item's test\n");
      }
    }
  }
  return deadlocks > 0 ? 2 : 0;
}

// Only run when invoked as the CLI entry (tsup banner adds the shebang). Last in the
// file on purpose: a command that starts higher up runs before the constants below it
// are set (found with `aqa ask`, 17 Dec 2026).
const isEntry =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  /(^|[\\/])(cli\.(js|ts|mjs)|aqa)$/.test(process.argv[1] ?? "");
if (isEntry) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`aqa: ${(err as Error).message}\n`);
      process.exit(1);
    },
  );
}
