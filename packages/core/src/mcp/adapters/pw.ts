import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { testsByTitle } from "../../design/test-design.js";
import { INTERACTIVE } from "../../heal/locator.js";
import { isUnexpectedPass } from "../../triage/report.js";
import { approveSnapshots, readBaselines, withholdBaselines } from "../../visual/baselines.js";
import { SPEC_DOES_NOT_COMPILE } from "../../runtime/rerun.js";
import type { ToolClient, ToolDescriptor, ToolResult } from "../../runtime/tools.js";
import { FsTools } from "./fs.js";
import { execFileRunner, type CommandRunner } from "./process.js";

export interface PwOptions {
  runner?: CommandRunner;
  /** Command that runs Playwright. Default `npx playwright` (npx.cmd on Windows). */
  command?: string;
  args?: string[];
  timeoutMs?: number;
  /**
   * Where this run keeps what a person looks at afterwards (absolute; the
   * run's own folder in the ledger). When set, `run_tests` also has Playwright
   * write its HTML report there, under `report/`: the report holds each
   * failure's screenshot, video and trace, where `test-results/` is emptied by
   * the next run of the suite. Unset, `run_tests` is as it always was.
   */
  evidenceDir?: string;
}

/** The folder of Playwright's HTML report inside a run's evidence folder. */
/** The folder, inside a run's own folder in the ledger, that holds what a person looks at. */
export const EVIDENCE_DIR = "evidence";
export const REPORT_DIR = "report";

export interface TestRunSummary {
  passed: number;
  failed: number;
  skipped: number;
  flaky: number;
  /** True when the suite ran and nothing failed AND nothing was left unimplemented. */
  green: boolean;
  failures: Array<{
    title: string;
    file: string;
    message: string;
    /**
     * The page as it was when the test failed, from Playwright's own
     * error-context attachment.
     *
     * A locator that times out says only that nothing matched. The rendered
     * page says what was there instead — and it is written to disk on every
     * failure, unread. In 20260925T114717Z the snapshot held
     * `menuitem "Logout"` while the test looked for `a[href="#/logout"]`, and
     * three bugs were filed about a product that was working. Handing it back
     * with the failure is the difference between fixing a selector and
     * guessing at one.
     */
    pageAtFailure?: string;
    /**
     * Only when `pageAtFailure` was cut short: every control of the WHOLE page
     * that can be clicked or typed into, one snapshot line each. The cut keeps
     * the failure small enough to read, and on a long page it also hid the
     * controls below it: in run 20261202T213616Z the contact form at the foot
     * of the Booker home page was never in the 4,000 characters kept, so
     * `aqa.heal_locator` answered "not on the page" for a field that was.
     */
    controlsAtFailure?: string;
    /**
     * Playwright's own evidence for the failure, as it wrote it to disk
     * (absolute paths): the screenshot taken at the failure and the trace.
     * The runtime attaches them to a bug a person approves; the agent never
     * chooses files to send.
     */
    screenshot?: string;
    trace?: string;
    /** The recording of the failing test, when the suite's config keeps one. */
    video?: string;
    /**
     * In a suite with more than one Playwright project (one per browser): the
     * projects this test failed in. The message, page and screenshot are those
     * of the first of them. Absent in a one-project suite.
     */
    projects?: string[];
  }>;
  /**
   * EVERY test, not just the failures — title, file, status and duration.
   *
   * `failures` alone was all this kept, because a red suite is the interesting
   * case. But the run report is composed from the ledger, so a GREEN suite
   * reached the story as a bare count: "5 passed", with no way to tell which
   * acceptance criteria were verified. The reader of a green run wants exactly
   * the list this omitted. ("we have playwright report generated right, if it
   * has why did not right results in comments".)
   *
   * Capped at MAX_TESTS_RECORDED so a thousand-test suite cannot put a
   * thousand rows into every ledger event; `testsOmitted` says how many were
   * left out rather than silently truncating.
   */
  tests: Array<{
    title: string;
    file: string;
    status: TestStatus;
    durationMs: number;
    /**
     * The result in each Playwright project, when the suite has more than one
     * (3.0.0, the cross-browser kind). `status` is then the worst of them: a
     * test that passed in Chromium and failed in Firefox is a failed test.
     * Absent in a one-project suite, whose rows are as they always were.
     */
    browsers?: Array<{ project: string; status: TestStatus }>;
  }>;
  testsOmitted: number;
  /**
   * The suite's Playwright projects, when there is more than one. `passed` and
   * `failed` then count a test once per project it ran in, as Playwright does.
   */
  projects?: string[];
  /**
   * Pictures a visual test took that are waiting for a person: a first image,
   * or a change to an approved one (visual/baselines.ts). No run writes an
   * approved image; `pw.approve_snapshots` asks a person.
   */
  snapshots?: Array<{
    baseline: string;
    candidate: string;
    state: "new" | "changed";
    test?: string;
  }>;
  snapshotsNote?: string;
  /**
   * Tests declared expected-to-fail (`test.fail()`, for a known Active bug)
   * that PASSED. Not failures: the known bug did not reproduce, which is a
   * finding for a person — the bug may be fixed. `note` is the test's own
   * `fail` annotation, which is where the agent names the bug.
   */
  unexpectedPasses: Array<{ title: string; file: string; note: string }>;
  /** Tests that passed only because some of their steps are still empty TODOs. */
  unimplemented?: Array<{ title: string; file: string; steps: string[] }>;
  /**
   * Top-level errors Playwright reported for the RUN rather than for a test —
   * above all a spec that did not compile, which makes every test count zero.
   * A spec that does not compile is its own state, not "no test is failing"
   * (W17, F-0099); present only when there is at least one.
   */
  loadErrors?: string[];
  /**
   * Playwright's HTML report of THIS call (absolute path of its index.html),
   * when the run keeps evidence and Playwright wrote one. For a person: the
   * page opens it. Nothing in the run reads it.
   */
  report?: string;
  exitCode: number;
}

export type TestStatus =
  | "passed"
  | "failed"
  | "skipped"
  | "flaky"
  | "unexpected-pass"
  /**
   * A `test.fail` test that failed, as its known bug says it should. Playwright
   * counts it as passed, and so did this row until 20261012T161004Z: the agent
   * read "passed" on the SCRUM-12 test and told the reviewer the bug's test had
   * passed unexpectedly — the opposite of what happened. The count still says
   * passed; the row says what it means.
   */
  | "expected-failure"
  /** Passed, but with steps the generator left empty: it checked nothing there. */
  | "unimplemented";

/**
 * Per-test rows kept in the ledger. High enough for a story's suite, low
 * enough that a monorepo-wide run does not bloat every event that carries it.
 */
export const MAX_TESTS_RECORDED = 200;

/**
 * In-process `pw` adapter: runs the workspace's Playwright suite and returns a
 * structured summary. This is the "run" in story → tests → run → Test Plans.
 *
 * Note what `green` means: a generated skeleton is `fixme`, which Playwright
 * reports as SKIPPED, so `skipped > 0` keeps `green` false. A suite that has
 * not actually been implemented can never be reported as passing.
 */
export class PwTools implements ToolClient {
  readonly server = "pw";
  private readonly fs: FsTools;
  private readonly workspace: string;
  private readonly runner: CommandRunner;
  private readonly command: string;
  private readonly baseArgs: string[];
  private readonly timeoutMs: number;
  private readonly evidenceDir: string | undefined;

  constructor(workspaceDir: string, opts: PwOptions = {}) {
    this.evidenceDir = opts.evidenceDir;
    this.fs = new FsTools(workspaceDir);
    this.workspace = workspaceDir;
    this.runner = opts.runner ?? execFileRunner;
    this.command = opts.command ?? (process.platform === "win32" ? "npx.cmd" : "npx");
    this.baseArgs = opts.args ?? ["playwright", "test"];
    this.timeoutMs = opts.timeoutMs ?? 10 * 60 * 1000;
  }

  async listTools(): Promise<ToolDescriptor[]> {
    const spec = {
      type: "string",
      description: "Spec file or directory, workspace-relative. Omit to run the whole suite.",
    };
    return [
      {
        server: this.server,
        name: "list_tests",
        description: "List the tests Playwright would run, without running them.",
        inputSchema: { type: "object", properties: { spec } },
        policyClass: "read",
      },
      {
        server: this.server,
        name: "run_tests",
        description:
          "Run the Playwright suite and return { passed, failed, skipped, flaky, green, failures[] }. Skipped counts unimplemented (fixme) tests, and any skipped test keeps green false.",
        inputSchema: {
          type: "object",
          properties: {
            spec,
            grep: { type: "string", description: "Only run tests whose title matches this." },
          },
        },
        policyClass: "write_workspace",
      },
      {
        server: this.server,
        name: "approve_snapshots",
        description:
          "Ask a person to approve the pictures a visual test took as its approved images. " +
          "baselines: the baseline paths pw.run_tests listed under snapshots. A person looks at " +
          "each picture and approves or denies; approved, the picture becomes the image the test " +
          "is compared against. A denial is final for that image in this run.",
        inputSchema: {
          type: "object",
          properties: {
            baselines: {
              type: "array",
              items: { type: "string" },
              description: "Baseline paths, workspace-relative, as listed under snapshots.",
            },
          },
          required: ["baselines"],
        },
        policyClass: "write_workspace",
      },
    ];
  }

  async call(server: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    if (server !== this.server) return fail(`not a pw tool: ${server}.${name}`);
    if (name === "approve_snapshots") {
      const baselines = Array.isArray(args["baselines"])
        ? args["baselines"].filter((b): b is string => typeof b === "string")
        : [];
      if (baselines.length === 0)
        return fail("name the baselines to approve, as pw.run_tests listed them");
      for (const b of baselines)
        if (!this.fs.inside(b)) return fail(`path escapes the workspace: ${b}`);
      // Put on the call by the loop when the person was asked; never by the model.
      const shown: Record<string, string> = {};
      const given = args["shown"];
      if (typeof given === "object" && given !== null && !Array.isArray(given))
        for (const [k, v] of Object.entries(given)) if (typeof v === "string") shown[k] = v;
      const r = approveSnapshots(this.workspace, baselines, shown);
      return { ok: r.written.length > 0, result: r, artefacts: r.written.map((w) => w.baseline) };
    }
    if (name !== "run_tests" && name !== "list_tests") return fail(`unknown pw tool: ${name}`);

    const extra: string[] = [];
    const spec = args["spec"];
    if (typeof spec === "string" && spec) {
      if (!this.fs.inside(spec)) return fail(`path escapes the workspace: ${spec}`);
      // On Windows the launcher goes through the command interpreter, so an
      // argument carrying shell punctuation is refused rather than escaped.
      if (SHELL_UNSAFE.test(spec)) return fail(`spec path contains unsafe characters: ${spec}`);
      extra.push(spec);
    }
    const grep = args["grep"];
    if (typeof grep === "string" && grep) {
      if (SHELL_UNSAFE.test(grep)) return fail(`grep contains unsafe characters: ${grep}`);
      extra.push("--grep", grep);
    }

    if (name === "list_tests") {
      const r = await this.runner(this.command, [...this.baseArgs, ...extra, "--list"], {
        cwd: this.workspace,
        timeoutMs: this.timeoutMs,
      });
      return {
        ok: r.code === 0,
        result: { exitCode: r.code, output: tail(r.stdout || r.stderr) },
        artefacts: [],
      };
    }

    const reportRel = join(".aqa-report", "playwright.json");
    const startedAt = Date.now();
    // The approved images as they are before the suite runs: whatever the run
    // does to them is undone afterwards (visual/baselines.ts).
    const baselinesBefore = readBaselines(this.workspace);
    // With an evidence folder, Playwright also writes its HTML report there.
    // The JSON on stdout is still what is parsed. The report must never open a
    // browser and wait (its default after a failure): both names of that
    // setting are given, the current one and the one older versions read.
    const reportDir = this.evidenceDir ? join(this.evidenceDir, REPORT_DIR) : undefined;
    const r = await this.runner(
      this.command,
      [...this.baseArgs, ...extra, reportDir ? "--reporter=json,html" : "--reporter=json"],
      {
        cwd: this.workspace,
        timeoutMs: this.timeoutMs,
        ...(reportDir
          ? {
              env: {
                PLAYWRIGHT_HTML_OPEN: "never",
                PW_TEST_HTML_REPORT_OPEN: "never",
                PLAYWRIGHT_HTML_OUTPUT_DIR: reportDir,
                PLAYWRIGHT_HTML_REPORT: reportDir,
              },
            }
          : {}),
      },
    );
    const reportAbs = join(this.workspace, reportRel);

    // THIS call's evidence, or nothing.
    //
    // The JSON reporter writes to stdout, and so does anything else in the
    // suite that prints — a globalSetup saying it registered the test account,
    // a console.log in a helper. The old test was "does stdout start with {";
    // one log line before the JSON made it fail, and the fallback read the
    // report FILE, which was the previous run's last filtered test. The runtime
    // then reported last run's single stale 401 as this run's full suite
    // (20261007T201833Z) while fourteen tests had actually run.
    //
    // So: find the JSON in stdout wherever it starts; and the file is accepted
    // only if Playwright wrote it during this call. An older file is someone
    // else's result, and no result is better than the wrong one.
    const fromStdout = extractJson(r.stdout);
    const fileIsFresh = existsSync(reportAbs) && statSync(reportAbs).mtimeMs >= startedAt - 1000;
    const raw = fromStdout ?? (fileIsFresh ? readFileSync(reportAbs, "utf8") : "");
    const summary = withUnimplemented(summarise(raw, r.code), this.workspace);
    // Done whether or not the report could be read: a baseline the run wrote
    // must not be left in place by a run that then failed to report.
    let parsed: unknown;
    try {
      parsed = raw ? JSON.parse(raw) : undefined;
    } catch {
      parsed = undefined;
    }
    if (summary && reportDir) {
      const index = join(reportDir, "index.html");
      // Only a report this call wrote: an older one is another call's result.
      if (existsSync(index) && statSync(index).mtimeMs >= startedAt - 1000) summary.report = index;
    }
    const candidates = withholdBaselines(this.workspace, baselinesBefore, parsed);
    if (summary && candidates.length > 0) {
      summary.snapshots = candidates.map((c) => ({
        baseline: c.baseline,
        candidate: c.candidate,
        state: c.state,
        ...(c.test ? { test: c.test } : {}),
      }));
      summary.snapshotsNote =
        `${candidates.length} picture(s) are waiting for a person: an approved image is never written ` +
        "by a run. Call pw.approve_snapshots with these baselines; until a person approves, the " +
        "visual test for each fails.";
    }
    if (!summary) {
      return fail(
        `Playwright produced no JSON report for this run (exit ${r.code})` +
          (existsSync(reportAbs) && !fileIsFresh
            ? " — a report file exists but predates this call and was not used"
            : "") +
          `. ${tail(r.stderr || r.stdout)}`,
      );
    }
    // A spec that does not compile is its own state, not "no test is failing":
    // no test ran, so nothing was measured, and the compile error (often the
    // last edit) must be fixed before the suite can run again (W17, F-0099).
    if (summary.loadErrors && summary.loadErrors.length > 0)
      return fail(
        `${SPEC_DOES_NOT_COMPILE}, so no test ran and nothing here is a result about the ` +
          "product — this is not a green suite and not 'no test failing'. Fix the compile error " +
          "(usually the last edit) and run again:\n" +
          summary.loadErrors
            .map((e) => head(e, 300))
            .slice(0, 3)
            .join("\n"),
      );
    // A filter that matched nothing executed nothing, and "nothing" is not a
    // result.
    //
    // 20260928T091417Z ran `--grep "story:44"` — grep matches a test's TITLE,
    // and the tags live in the spec's comments — so Playwright ran zero tests,
    // exited 0, and the summary came back `0 passed, 0 failed, green: false`.
    // The terminal duly said "suite red — 0 passed, 0 failed", which is a
    // verdict about the product drawn from an empty measurement. A mistake that
    // reads as a finding is worse than an error, so this is an error.
    // Counted from the STATS, not from the per-test list. A Playwright report
    // can carry totals with no per-test detail (`stats: { expected: 4 }`,
    // `suites: []`), and reading "no test rows" as "no tests ran" turned a
    // perfectly good filtered run into an error — test/adapters.test.ts caught
    // it. Nothing ran is a claim about counts.
    const executed = summary.passed + summary.failed + summary.skipped + summary.flaky;
    if (typeof grep === "string" && grep && executed === 0)
      return fail(
        `--grep "${grep}" matched no tests, so nothing ran and there is nothing to conclude. ` +
          'grep matches a test\'s TITLE, not its tags and not its file: `--grep "@story:44"` finds ' +
          "nothing unless that text is in the title. Use pw.list_tests to see the titles as " +
          "Playwright sees them, then grep a distinctive part of one — or drop the filter and run " +
          "the suite.",
      );

    // Keep the full report, not just the summary. Per-test durations, retries
    // and error stacks are what a failure triage needs, they cannot be
    // reconstructed after the fact, and the flat summary deliberately throws
    // them away to keep the model's context small. When the reporter wrote to
    // stdout — which is the usual case — nothing had been persisting them at
    // all. Writing it as an artefact costs one file and makes the run's raw
    // evidence as durable as its conclusions.
    //
    // ── This ALWAYS overwrites, and that is the fix for a real bug ──
    // It used to be guarded with `!existsSync(reportAbs)`, on the reasoning
    // that a report Playwright itself had written should not be clobbered. The
    // effect was the opposite of durable: the first run a workspace ever did
    // froze the file, and every run afterwards left it untouched. Observed in
    // examples/sandbox, where a report from 14 September saying "5 passed, 0
    // failed" was still on disk on 18 September while the live suite was
    // reporting 4 passed, 1 failed — so triage read a stale green report,
    // correctly found no failures, and said nothing, three runs in a row.
    //
    // The failure mode is the dangerous kind: not a crash, but silence that
    // looks like agreement. This file is THIS call's evidence; anything already
    // there belongs to a run that is over.
    if (raw) {
      try {
        mkdirSync(dirname(reportAbs), { recursive: true });
        writeFileSync(reportAbs, raw, "utf8");
      } catch {
        // A workspace we cannot write to still has a usable summary; the
        // report is evidence we would like, not evidence we require.
      }
    }
    return {
      ok: true,
      result: summary,
      artefacts: existsSync(reportAbs) ? [reportRel] : [],
    };
  }
}

/**
 * The JSON document in a stream that may also carry log lines.
 *
 * Playwright's JSON reporter emits one object. Anything printed before it
 * (globalSetup, console.log) is noise; anything after it is too. Try each `{`
 * at a line start until one parses — the reporter's output is a single
 * top-level object, so the first that parses is it.
 */
export function extractJson(stdout: string): string | undefined {
  const text = stdout ?? "";
  if (text.trim().startsWith("{")) return text;
  let from = 0;
  for (;;) {
    const at = text.indexOf("\n{", from);
    if (at === -1) return undefined;
    const candidate = text.slice(at + 1);
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // The reporter's JSON may be followed by trailing output; try the
      // longest prefix that closes the object.
      const end = candidate.lastIndexOf("}");
      if (end > 0) {
        const trimmed = candidate.slice(0, end + 1);
        try {
          JSON.parse(trimmed);
          return trimmed;
        } catch {
          /* not this one */
        }
      }
      from = at + 1;
    }
  }
}

/** Parse Playwright's JSON reporter output into a flat summary. */
/**
 * Tests that pass only because steps in them were never written.
 *
 * `green` assumed an unimplemented step comes out of the generator as
 * `fixme`, which Playwright reports as skipped. bdd2pw also emits a step it
 * could not bind as an EMPTY `test.step("[SKIPPED] …")` with a `// TODO`
 * comment — and an empty step passes. 20261019T171551Z ran "green, 4 passed"
 * with 6 of its 10 assertion steps empty: three of the four tests checked
 * nothing at all, and the agent declared the work done.
 *
 * So a passed test whose body still holds such a step is not a pass: it is
 * listed as unimplemented, and the suite is not green.
 */
export function withUnimplemented(
  summary: TestRunSummary | undefined,
  workspace: string,
): TestRunSummary | undefined {
  if (!summary) return summary;
  const files = [...new Set((summary.tests ?? []).map((t) => t.file).filter(Boolean))];
  const unimplemented: Array<{ title: string; file: string; steps: string[] }> = [];
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(resolve(workspace, file), "utf8");
    } catch {
      try {
        text = readFileSync(resolve(workspace, "tests", file), "utf8");
      } catch {
        continue;
      }
    }
    for (const [title, body] of testsByTitle(text)) {
      // A step is unimplemented only when its BODY does no work — not because a
      // "// TODO" comment or a "[SKIPPED]" title is present. The agent can write
      // a working step and leave a generator comment behind, and counting that as
      // unimplemented dropped a real pass: SCRUM-32 run 3's AC-1 did the work and
      // was reported "not implemented" over a stray TODO (F-0096, W14). So read
      // the step bodies and count what the code does.
      const empty = emptyStepTitles(body);
      if (empty.length > 0) unimplemented.push({ title, file, steps: empty });
    }
  }
  if (unimplemented.length === 0) return summary;
  return applyUnimplemented(summary, unimplemented);
}

/**
 * Titles of `test.step(...)` calls in one test whose body does no work — only
 * comments and whitespace. These are the steps the generator could not bind and
 * the agent has not implemented. A `[SKIPPED]` title or a `// TODO` comment is a
 * marker the agent can leave behind after writing a working step, so emptiness
 * is read from the body, not from the markers (W14, F-0096).
 *
 * One step is rightly empty: "I leave the Password field empty". bdd2pw binds
 * it by a rule and writes `// intentionally left empty: Password`; there is
 * nothing to do. Run 20261207T231024Z-46030010 (story 211): AC-1 held that
 * step, passed in three browsers, and was reported as not implemented. It is
 * told by both the generator's comment and a title that says so, so the
 * comment alone on any other step changes nothing.
 */
const LEFT_EMPTY_COMMENT = /\/\/\s*intentionally left empty\b/i;
const LEFT_EMPTY_TITLE = /\b(?:leaves?|left|keeps?|kept)\b.*\b(?:empty|blank)\b/i;

export function emptyStepTitles(testBody: string): string[] {
  const out: string[] = [];
  const open =
    /test\.step\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*?)\1\s*,\s*async\s*\([^)]*\)\s*=>\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = open.exec(testBody)) !== null) {
    const stepTitle = m[2] ?? "";
    // Scan to the matching close brace of the step callback. Empty steps hold no
    // braces, so the count is exact for them; an implemented step is read as
    // non-empty regardless of where the scan lands inside its code.
    let depth = 1;
    let i = open.lastIndex;
    const start = i;
    for (; i < testBody.length && depth > 0; i++) {
      const c = testBody[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
    }
    const written = testBody.slice(start, Math.max(start, i - 1));
    const code = written
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "")
      .trim();
    const meantEmpty = LEFT_EMPTY_COMMENT.test(written) && LEFT_EMPTY_TITLE.test(stepTitle);
    if (code.length === 0 && !meantEmpty) out.push(stepTitle);
    open.lastIndex = i;
  }
  return out;
}

function applyUnimplemented(
  summary: TestRunSummary,
  unimplemented: Array<{ title: string; file: string; steps: string[] }>,
): TestRunSummary {
  const names = new Set(unimplemented.map((u) => u.title));
  // `passed` counts a test once per browser it ran in, so it is taken out
  // once per browser too (the same run: 9 passes less one test read 8).
  const passedButEmpty = (summary.tests ?? [])
    .filter((t) => names.has(t.title) && t.status === "passed")
    .reduce(
      (n, t) => n + Math.max(1, (t.browsers ?? []).filter((b) => b.status === "passed").length),
      0,
    );
  return {
    ...summary,
    // A test with empty steps is not counted as passed.
    passed: Math.max(0, summary.passed - passedButEmpty),
    green: false,
    unimplemented,
    tests: (summary.tests ?? []).map((t) =>
      names.has(t.title) && t.status === "passed"
        ? { ...t, status: "unimplemented" as TestStatus }
        : t,
    ),
  };
}

export function summarise(raw: string, exitCode: number): TestRunSummary | undefined {
  let report: unknown;
  try {
    report = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof report !== "object" || report === null) return undefined;
  const stats = (report as { stats?: Record<string, unknown> }).stats ?? {};
  const num = (k: string): number => (typeof stats[k] === "number" ? (stats[k] as number) : 0);
  const walkedFailures: TestRunSummary["failures"] = [];
  const walked: TestRunSummary["tests"] = [];
  const unexpectedPasses: TestRunSummary["unexpectedPasses"] = [];
  walkSuites(
    (report as { suites?: unknown[] }).suites ?? [],
    "",
    walkedFailures,
    walked,
    unexpectedPasses,
  );
  // One row per test. Playwright reports a test once for each project it ran
  // in (one per browser); those are one test with a result per browser.
  const many = new Set(walked.flatMap((r) => (r.browsers ?? []).map((b) => b.project))).size > 1;
  const tests = many ? mergeRows(walked) : walked.map(({ browsers: _one, ...row }) => row);
  const failures = many
    ? mergeFailures(walkedFailures)
    : walkedFailures.map(({ projects: _one, ...f }) => f);
  const testsOmitted = Math.max(0, tests.length - MAX_TESTS_RECORDED);
  const passed = num("expected");
  // Playwright counts an unexpected pass as `unexpected`; this runtime does not
  // count it as a failure.
  const failed = Math.max(
    0,
    (num("unexpected") || failures.length + unexpectedPasses.length) - unexpectedPasses.length,
  );
  const skipped = num("skipped");
  const flaky = num("flaky");
  // Errors Playwright attributes to the RUN, not to a test — above all a spec
  // that did not compile, which leaves every count at zero and otherwise reads
  // as "nothing is failing" (W17, F-0099).
  const loadErrors = ((report as { errors?: Array<{ message?: unknown }> }).errors ?? [])
    .map((e) => (typeof e?.message === "string" ? e.message : ""))
    .filter((m) => m.length > 0);
  return {
    passed,
    failed,
    skipped,
    flaky,
    ...(loadErrors.length > 0 ? { loadErrors } : {}),
    // Playwright exits non-zero on an unexpected pass. When that is the ONLY
    // reason, every test did what the product should do, and the suite is green.
    green:
      (exitCode === 0 || (failed === 0 && unexpectedPasses.length > 0)) &&
      failed === 0 &&
      skipped === 0 &&
      flaky === 0 &&
      passed > 0,
    failures,
    tests: tests.slice(0, MAX_TESTS_RECORDED),
    testsOmitted,
    ...(projectsOf(tests) ? { projects: projectsOf(tests) as string[] } : {}),
    unexpectedPasses,
    exitCode,
  };
}

function walkSuites(
  suites: unknown[],
  file: string,
  out: TestRunSummary["failures"],
  rows: TestRunSummary["tests"],
  unexpected: TestRunSummary["unexpectedPasses"],
): void {
  for (const s of suites) {
    if (typeof s !== "object" || s === null) continue;
    const suite = s as {
      file?: string;
      suites?: unknown[];
      specs?: Array<{
        title?: string;
        ok?: boolean;
        tests?: Array<{
          status?: string;
          expectedStatus?: string;
          projectName?: string;
          results?: Array<{
            status?: string;
            attachments?: Array<{ name?: string; path?: string; contentType?: string }>;
          }>;
          annotations?: Array<{ type?: string; description?: string }>;
        }>;
      }>;
    };
    const f = suite.file ?? file;
    for (const spec of suite.specs ?? []) {
      const title = spec.title ?? "(untitled)";
      const browsers = perProject(spec);
      const project = spec.tests?.[0]?.projectName ?? "";
      rows.push({
        title,
        file: f,
        status: browsers ? worst(browsers.map((b) => b.status)) : statusOf(spec),
        durationMs: durationOf(spec),
        browsers: browsers ?? [{ project, status: statusOf(spec) }],
      });
      if (isUnexpectedPass(spec)) {
        const note =
          spec.tests?.[0]?.annotations?.find((a) => a.type === "fail")?.description ?? "";
        unexpected.push({ title, file: f, note });
        continue;
      }
      // `spec.ok` is not relied on for a spec that ran in several projects:
      // a failure in any one of them is a failure with a message and a page.
      const failedSomewhere = browsers?.some((b) => b.status === "failed") ?? false;
      if (spec.ok !== false && !failedSomewhere) continue;
      const page = pageAtFailure(spec);
      const screenshot = attachmentPath(
        spec,
        (a) => a.name === "screenshot" || /^image\//.test(a.contentType ?? ""),
      );
      const trace = attachmentPath(spec, (a) => a.name === "trace");
      const video = attachmentPath(
        spec,
        (a) => a.name === "video" || /^video\//.test(a.contentType ?? ""),
      );
      out.push({
        title,
        file: f,
        message: firstError(spec),
        ...(page ? { pageAtFailure: page.shown } : {}),
        ...(page?.controls ? { controlsAtFailure: page.controls } : {}),
        ...(screenshot ? { screenshot } : {}),
        ...(trace ? { trace } : {}),
        ...(video ? { video } : {}),
        projects: browsers
          ? browsers.filter((b) => b.status === "failed").map((b) => b.project)
          : [project],
      });
    }
    if (suite.suites) walkSuites(suite.suites, f, out, rows, unexpected);
  }
}

type ReportTest = {
  status?: string;
  expectedStatus?: string;
  projectName?: string;
  results?: Array<{ status?: string }>;
};

/**
 * A spec's result in each Playwright project, when it ran in more than one.
 *
 * Playwright's report holds one entry per project under each spec. Until
 * 3.0.0 only the first was read for the status, so a test that passed in the
 * first project and was skipped or flaky in another read as "passed", and a
 * failure did not say which browser it was in.
 */
function perProject(spec: {
  tests?: ReportTest[];
}): Array<{ project: string; status: TestStatus }> | undefined {
  const tests = spec.tests ?? [];
  const names = new Set(tests.map((t) => t.projectName ?? ""));
  if (tests.length < 2 || names.size < 2) return undefined;
  return tests.map((t) => ({
    project: t.projectName || "(unnamed project)",
    // One project's entry, read by the same rules as a whole spec's.
    status: statusOf({ ok: t.status !== "unexpected", tests: [t] }),
  }));
}

/** The status a test has overall when its results differ between projects. */
function worst(statuses: TestStatus[]): TestStatus {
  for (const s of ["failed", "unexpected-pass", "flaky", "skipped", "expected-failure"] as const)
    if (statuses.includes(s)) return s;
  return "passed";
}

/** The rows of one test in several projects, as one row with a result per project. */
function mergeRows(rows: TestRunSummary["tests"]): TestRunSummary["tests"] {
  const byTest = new Map<string, TestRunSummary["tests"][number]>();
  for (const r of rows) {
    const key = `${r.file} :: ${r.title}`;
    const kept = byTest.get(key);
    if (!kept) {
      byTest.set(key, { ...r, browsers: [...(r.browsers ?? [])] });
      continue;
    }
    kept.browsers = [...(kept.browsers ?? []), ...(r.browsers ?? [])];
    kept.status = worst(kept.browsers.map((b) => b.status));
    kept.durationMs += r.durationMs;
  }
  return [...byTest.values()];
}

/** The same for failures: one per test, naming the projects it failed in. */
function mergeFailures(failures: TestRunSummary["failures"]): TestRunSummary["failures"] {
  const byTest = new Map<string, TestRunSummary["failures"][number]>();
  for (const f of failures) {
    const key = `${f.file} :: ${f.title}`;
    const kept = byTest.get(key);
    if (!kept) byTest.set(key, { ...f, projects: [...(f.projects ?? [])] });
    else kept.projects = [...(kept.projects ?? []), ...(f.projects ?? [])];
  }
  return [...byTest.values()];
}

/** The suite's project names, when a report shows more than one. */
function projectsOf(rows: TestRunSummary["tests"]): string[] | undefined {
  const names = new Set(rows.flatMap((r) => (r.browsers ?? []).map((b) => b.project)));
  return names.size > 1 ? [...names].sort() : undefined;
}

/**
 * A spec's outcome.
 *
 * Playwright puts the verdict on the TEST ("expected", "unexpected", "flaky",
 * "skipped"), not on the spec, so this reads the first test's status and maps
 * it to the vocabulary the rest of this runtime already uses. `spec.ok` alone
 * cannot distinguish skipped from passed, and a run whose specs were all
 * `fixme` reporting "passed" would be the worst possible summary.
 */
function statusOf(spec: {
  ok?: boolean;
  tests?: Array<{ status?: string; expectedStatus?: string; results?: Array<{ status?: string }> }>;
}): TestStatus {
  if (isUnexpectedPass(spec)) return "unexpected-pass";
  const status = spec.tests?.[0]?.status;
  if (status === "skipped") return "skipped";
  if (spec.tests?.[0]?.expectedStatus === "failed" && spec.ok !== false) return "expected-failure";
  if (status === "flaky") return "flaky";
  if (spec.ok === false || status === "unexpected") return "failed";
  return "passed";
}

function durationOf(spec: { tests?: Array<{ results?: unknown[] }> }): number {
  for (const t of spec.tests ?? []) {
    for (const r of t.results ?? []) {
      const d = (r as { duration?: unknown }).duration;
      if (typeof d === "number") return d;
    }
  }
  return 0;
}

/**
 * Playwright's error-context attachment: the accessibility snapshot of the
 * page at the moment the test failed. Trimmed to the part that matters — the
 * snapshot itself, not the source listing it also contains.
 */
function pageAtFailure(spec: {
  tests?: Array<{ results?: Array<{ attachments?: Array<{ name?: string; path?: string }> }> }>;
}): { shown: string; controls?: string } | undefined {
  for (const t of spec.tests ?? []) {
    for (const r of t.results ?? []) {
      const a = (r.attachments ?? []).find((x) => x.name === "error-context" && x.path);
      if (!a?.path) continue;
      let text: string;
      try {
        text = readFileSync(a.path, "utf8");
      } catch {
        continue;
      }
      // The file is markdown: a fenced yaml block with the page, then the
      // source around the failing line. The page is what cannot be guessed.
      const yaml = /```yaml\n([\s\S]*?)```/.exec(text)?.[1];
      const body = (yaml ?? text).trim();
      if (body.length <= PAGE_SNAPSHOT_CHARS) return { shown: body };
      const controls = controlLines(body);
      return {
        shown: `${body.slice(0, PAGE_SNAPSHOT_CHARS)}\n… (snapshot truncated)`,
        ...(controls ? { controls } : {}),
      };
    }
  }
  return undefined;
}

/** The snapshot lines of the controls `aqa.heal_locator` ranks, from the whole page. */
export function controlLines(snapshot: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of snapshot.split("\n")) {
    const m = /^\s*-\s+([a-z][a-z-]*)\s*(?:"([^"]*)")?/i.exec(line);
    if (!m || !INTERACTIVE.has((m[1] ?? "").toLowerCase())) continue;
    const kept = `- ${(m[1] ?? "").toLowerCase()}${m[2] !== undefined ? ` "${m[2]}"` : ""}`;
    if (seen.has(kept)) continue;
    seen.add(kept);
    out.push(kept);
    if (out.length >= MAX_CONTROL_LINES) break;
  }
  return out.join("\n");
}

/** A page with more controls than this is listed up to here; the healer is ranking, not reading. */
const MAX_CONTROL_LINES = 200;

/** Enough of the page to find the control; not so much that it drowns the step. */
const PAGE_SNAPSHOT_CHARS = 4000;

/** The first attachment of the LAST result (the final retry) that matches. */
function attachmentPath(
  spec: {
    tests?: Array<{
      results?: Array<{
        attachments?: Array<{ name?: string; path?: string; contentType?: string }>;
      }>;
    }>;
  },
  want: (a: { name?: string; path?: string; contentType?: string }) => boolean,
): string | undefined {
  for (const t of spec.tests ?? []) {
    const results = t.results ?? [];
    for (let i = results.length - 1; i >= 0; i--) {
      const a = (results[i]?.attachments ?? []).find((x) => x.path && want(x));
      if (a?.path) return a.path;
    }
  }
  return undefined;
}

function firstError(spec: { tests?: Array<{ results?: unknown[] }> }): string {
  for (const t of spec.tests ?? []) {
    for (const r of t.results ?? []) {
      const res = r as { error?: { message?: string }; errors?: Array<{ message?: string }> };
      const err = res.error;
      // Head, not tail, and without the terminal colour codes: the first line
      // of a Playwright error is the one that names the problem, and the tail
      // of a coloured one began "…22m failed" — escape-code debris.
      if (!err?.message) continue;
      const clean = (m: string) => withoutBrowserLogs(stripAnsi(m));
      const axe = axeSummary(clean(err.message));
      const first = axe ?? head(clean(err.message), 600);
      // On a TEST timeout, Playwright's first error is only "Test timeout of
      // 30000ms exceeded." — the action that was stuck, and the locator it was
      // waiting for, are in a later entry of `errors`. Without it the heal step
      // could not say which selector failed (run 20261011T230623Z: "failed
      // selector: (not named in the error message)" for a click waiting on
      // getByRole('button', { name: 'Log in' })).
      const stuck = (res.errors ?? [])
        .map((e) => clean(e.message ?? ""))
        .find((m) => m !== clean(err.message ?? "") && /waiting for|Call log/i.test(m));
      return stuck ? `${first}\n${head(stuck, 600)}` : first;
    }
  }
  return "";
}

/**
 * An axe scan's failure, said in one paragraph: each rule, its impact, the
 * elements it failed on and — for colour contrast — the measured and required
 * ratios. The raw message is the violations array printed as JSON, and its
 * first 600 characters held only the first rule's tag list, so the agent,
 * triage and the bug it filed never saw which elements failed (AB#91 in
 * 20261021T232323Z: bug #127 said "one or more text elements").
 */
export function axeSummary(message: string): string | undefined {
  const at = message.search(/axe violations:\s*\[/i);
  if (at < 0) return undefined;
  const start = message.indexOf("[", at);
  const json = balanced(message, start);
  if (!json) return undefined;
  let violations: unknown;
  try {
    violations = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!Array.isArray(violations)) return undefined;
  const parts = violations.map((v) => {
    const r = v as {
      id?: unknown;
      impact?: unknown;
      nodes?: Array<{ target?: unknown; any?: Array<{ data?: Record<string, unknown> }> }>;
    };
    const nodes = Array.isArray(r.nodes) ? r.nodes : [];
    const targets = nodes
      .map((n) => (Array.isArray(n.target) ? n.target.map(String).join(" ") : ""))
      .filter(Boolean);
    const ratios = [
      ...new Set(
        nodes.flatMap((n) =>
          (n.any ?? [])
            .map((c) => c.data)
            .filter((d): d is Record<string, unknown> => !!d && d["contrastRatio"] !== undefined)
            .map(
              (d) =>
                `${String(d["contrastRatio"])}:1 (needs ${String(
                  d["expectedContrastRatio"] ?? "?",
                )})`,
            ),
        ),
      ),
    ];
    const shown =
      targets.slice(0, 8).join(", ") + (targets.length > 8 ? `, +${targets.length - 8} more` : "");
    return (
      `${String(r.id ?? "?")} (${String(r.impact ?? "?")}) on ${targets.length} element(s)` +
      (shown ? `: ${shown}` : "") +
      (ratios.length > 0 ? `; contrast ${ratios.join(", ")}` : "")
    );
  });
  return `Error: axe violations — ${parts.join(" | ")}`;
}

/** The bracketed JSON starting at `start`, or undefined if it never closes. */
function balanced(text: string, start: number): string | undefined {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return undefined;
}

/**
 * Playwright's "Browser logs:" block — with an installed Chrome, the whole
 * launch command line — sits between the error and its "Call log:". Kept, it
 * filled the 600 characters a failure is cut to, and the locator the click was
 * waiting for never reached triage or heal (20261013T024302Z: four tests
 * reported as "locator.click: Test timeout" and nothing else).
 */
export function withoutBrowserLogs(message: string): string {
  return message.replace(/\n?Browser logs:[\s\S]*?(?=\n\s*Call log:|$)/, "");
}

/** Characters that mean something to a command interpreter. */
const SHELL_UNSAFE = /[&|<>^"'`$;%\r\n]/;

/** Terminal colour and style sequences, which a report renders as debris. */
export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
}

function head(s: string, max: number): string {
  const t = s.trim();
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

function tail(s: string, max = 2000): string {
  const t = s.trim();
  return t.length <= max ? t : `…${t.slice(-max)}`;
}

function fail(message: string): ToolResult {
  return { ok: false, result: { message }, artefacts: [] };
}
