/**
 * What `aqa serve` shows and does, as plain functions over the files a run
 * already writes. The HTTP server (`server.ts`) only routes to these; nothing
 * here knows about a socket, so every screen's data can be tested directly.
 *
 * ── The one rule ──
 * The browser page is another reader of the ledger and another writer of the
 * approval file, exactly as the VS Code extension is. It has no state of its
 * own: closing the server loses nothing, and a decision made here is the same
 * file a decision made in the editor writes.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { userInfo } from "node:os";
import { agentConfigFromObject, parseConfigText } from "../config.js";
import { TEST_TYPES, TYPE_MEANINGS, type TestType } from "../design/test-design.js";
import { readAdded, type AddedOutcome, type AddedScenario, type Adding } from "../design/added.js";
import { addOwnScenarios } from "../skills/story-rules.js";
import { APPROVALS_DIR, LEDGER_FILE, runDir } from "../ledger/ledger.js";
import { computeStats, renderLine, type ReplayStats } from "../ledger/replay.js";
import { projectFacts, type Fact } from "../memory/facts.js";
import { confirmationInWords, summaryOf } from "../memory/store.js";
import { readSourceFiles, storyCoverage, type StoryCoverage } from "../report/coverage.js";
import { StageTracker } from "../runtime/stages.js";
import {
  plainApproval,
  progressOf,
  resultsOf,
  type PlainApproval,
  type Progress,
  type Results,
} from "./plain.js";
import { scriptsFor, storyNamed, type ScriptView } from "./scripts.js";
import type { AgentConfig, AnyRunEvent } from "../types.js";

/** A run id, an approval id: letters, digits, dot, dash, underscore. Never a path. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
export const isSafeId = (s: string): boolean => SAFE_ID.test(s) && !s.includes("..");

export interface ServeContext {
  /** Absolute paths, fixed when the server starts. */
  configFile: string;
  workspace: string;
  ledgerRoot: string;
  /** One line for an event, as the terminal prints it (`liveLine` in cli.ts). */
  liveLine?: (e: AnyRunEvent) => string;
  /**
   * Runs this page started whose process has ended. A run that was stopped, or
   * died, wrote no `end` event, and its ledger alone reads as still going.
   */
  stopped?: Set<string>;
}

/**
 * A ledger read while it may still be written: a last line that is not whole
 * yet is left out, where the strict reader would refuse the file.
 */
export function readEventsTolerant(file: string): AnyRunEvent[] {
  if (!existsSync(file)) return [];
  // A ledger is only ever appended to, so its size and time say whether it
  // has to be read again. The page asks every few seconds; a project has
  // hundreds of runs.
  const stat = statSync(file);
  const kept = READ.get(file);
  if (kept && kept.size === stat.size && kept.mtimeMs === stat.mtimeMs) return kept.events;
  const out: AnyRunEvent[] = [];
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as AnyRunEvent;
      if (e && typeof e === "object" && typeof e.kind === "string") out.push(e);
    } catch {
      /* a line still being written */
    }
  }
  READ.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, events: out });
  return out;
}

const READ = new Map<string, { size: number; mtimeMs: number; events: AnyRunEvent[] }>();

// ── Runs ──

export interface RunSummary {
  runId: string;
  status: string;
  request: string;
  startedAt: string | null;
  events: number;
  /** Approvals written for this run that nobody has answered. */
  waiting: number;
  /** The story the request names, when it names one. */
  story?: string;
  /** The step the run is in (or ended in), and one sentence on it: `progressOf`. */
  step: string;
  now: string;
  /** The last result of the suite, when it ran. */
  result?: { passed: number; failed: number; skipped: number; green: boolean };
}

const startedAt = (runId: string): string | null => {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(runId);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
};

function statusOf(events: AnyRunEvent[], stopped = false): string {
  const end = [...events].reverse().find((e) => e.kind === "end");
  if (end) return String((end.payload as { status?: unknown }).status ?? "ended");
  if (stopped) return "stopped";
  return events.length > 0 ? "running" : "empty";
}

/** What the run itself recorded as the answer to each approval, timeouts included. */
function answeredInLedger(
  events: AnyRunEvent[],
): Map<string, { decision: "approved" | "denied"; by?: string; at?: string; reason?: string }> {
  const out = new Map<
    string,
    { decision: "approved" | "denied"; by?: string; at?: string; reason?: string }
  >();
  for (const e of events) {
    if (e.kind !== "approval_resolved") continue;
    const p = e.payload as unknown as Record<string, unknown>;
    if (typeof p["approvalId"] !== "string") continue;
    out.set(p["approvalId"], {
      decision: p["decision"] === "approved" ? "approved" : "denied",
      ...(typeof p["by"] === "string" ? { by: p["by"] } : {}),
      ...(typeof p["at"] === "string" ? { at: p["at"] } : {}),
      ...(typeof p["reason"] === "string" ? { reason: p["reason"] } : {}),
    });
  }
  return out;
}

export function listRuns(ctx: ServeContext): RunSummary[] {
  const dir = join(ctx.ledgerRoot, "runs");
  if (!existsSync(dir)) return [];
  const out: RunSummary[] = [];
  for (const runId of readdirSync(dir)) {
    if (!isSafeId(runId)) continue;
    const events = readEventsTolerant(join(dir, runId, LEDGER_FILE));
    if (events.length === 0) continue;
    const request = events.find((e) => e.kind === "request");
    const text = String((request?.payload as { text?: unknown } | undefined)?.text ?? "");
    const status = statusOf(events, ctx.stopped?.has(runId));
    const open = approvalsOf(ctx, runId).filter((a) => a.decision === null);
    const story = storyNamed(text);
    // One run this code cannot read must not empty the list.
    let step = "";
    let now = "";
    let result: RunSummary["result"];
    try {
      const p = progressOf(events, status, open[0]?.plain.title);
      // The step it is in; for a run that has ended, the last step it completed.
      const at =
        p.steps.find((s) => s.state === "now") ??
        [...p.steps].reverse().find((s) => s.state === "done");
      step = at?.name ?? "";
      now = p.now;
      const r = resultsOf(events);
      if (r) result = { passed: r.passed, failed: r.failed, skipped: r.skipped, green: r.green };
    } catch {
      /* listed by its status alone */
    }
    out.push({
      runId,
      status,
      request: text,
      startedAt: startedAt(runId),
      events: events.length,
      waiting: open.length,
      ...(story ? { story } : {}),
      step,
      now,
      ...(result ? { result } : {}),
    });
  }
  return out.sort((a, b) => (a.runId < b.runId ? 1 : a.runId > b.runId ? -1 : 0));
}

export interface RunLine {
  eventId: number;
  kind: string;
  /** The event in a sentence (`renderLine`). */
  text: string;
  /** What the terminal printed for it, when it printed anything. */
  live?: string;
}

export interface RunView {
  runId: string;
  status: string;
  request: string;
  startedAt: string | null;
  stats: ReplayStats;
  /** The stage lines and the closing report, as the terminal shows them. */
  stages: string[];
  /** The run as steps, and what is happening now, in plain words. */
  progress: Progress;
  /** The last result of the suite in this run, one row per test. */
  results?: Results;
  lines: RunLine[];
  approvals: ApprovalRecord[];
  end?: Record<string, unknown>;
  project?: Record<string, unknown>;
}

export function runView(ctx: ServeContext, runId: string): RunView | undefined {
  if (!isSafeId(runId)) return undefined;
  const events = readEventsTolerant(join(runDir(ctx.ledgerRoot, runId), LEDGER_FILE));
  if (events.length === 0) return undefined;
  const tracker = new StageTracker();
  const stages: string[] = [];
  const lines: RunLine[] = [];
  for (const e of events) {
    let stage = "";
    let text: string = e.kind;
    let live = "";
    // One event this code cannot read must not hide the rest of the run.
    try {
      stage = tracker.line(e);
    } catch {
      /* shown without its stage line */
    }
    try {
      text = renderLine(e);
    } catch {
      /* shown by its kind */
    }
    try {
      live = (ctx.liveLine?.(e) ?? "").trim();
    } catch {
      /* shown without its terminal line */
    }
    for (const l of stage.split("\n")) if (l.trim()) stages.push(l);
    lines.push({ eventId: e.eventId, kind: e.kind, text, ...(live ? { live } : {}) });
  }
  const request = events.find((e) => e.kind === "request")?.payload as
    { text?: unknown; project?: unknown } | undefined;
  const end = [...events].reverse().find((e) => e.kind === "end");
  const status = statusOf(events, ctx.stopped?.has(runId));
  const approvals = approvalsOf(ctx, runId);
  const results = resultsOf(events);
  return {
    runId,
    status,
    request: String(request?.text ?? ""),
    startedAt: startedAt(runId),
    stats: computeStats(events),
    stages,
    progress: progressOf(events, status, approvals.find((a) => a.decision === null)?.plain.title),
    ...(results ? { results } : {}),
    lines,
    approvals,
    ...(end ? { end: end.payload as unknown as Record<string, unknown> } : {}),
    ...(request?.project && typeof request.project === "object"
      ? { project: request.project as Record<string, unknown> }
      : {}),
  };
}

/** One event whole, for "show me the evidence". */
export function runEvent(
  ctx: ServeContext,
  runId: string,
  eventId: number,
): AnyRunEvent | undefined {
  if (!isSafeId(runId)) return undefined;
  return readEventsTolerant(join(runDir(ctx.ledgerRoot, runId), LEDGER_FILE)).find(
    (e) => e.eventId === eventId,
  );
}

// ── Approvals ──

export interface ApprovalRecord {
  runId: string;
  approvalId: string;
  summary: string;
  calls: Array<{ toolName: string; args: Record<string, unknown> }>;
  /** The same request in words a person can judge (`plain.ts`); the calls stay the record. */
  plain: PlainApproval;
  /**
   * For a request to run the suite that nobody has answered yet: the tests it would run,
   * each with its scenario and the checks its script makes, read from the workspace now.
   */
  scripts?: ScriptView[];
  /** What the runtime adds for the reviewer: the cases, the evidence of a repair. */
  note?: string;
  requestedAt: string;
  decision: "approved" | "denied" | null;
  by?: string;
  at?: string;
  reason?: string;
  /** Scenarios may be added to this design (3.2.0): what the run offers to choose from. */
  adding?: Adding;
  /** The scenarios the answer added, as the person wrote them. */
  added?: AddedScenario[];
}

const texts = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** What the run wrote in the approval file about adding scenarios, when it offers that. */
function addingOf(r: Record<string, unknown>): Adding | undefined {
  const a = r["adding"];
  if (!a || typeof a !== "object" || Array.isArray(a)) return undefined;
  const o = a as Record<string, unknown>;
  const kinds = texts(o["kinds"]);
  if (kinds.length === 0) return undefined;
  return {
    kinds,
    criteria: texts(o["criteria"]),
    inScope: texts(o["inScope"]),
    ...(o["examples"] === true ? { examples: true } : {}),
  };
}

function approvalFile(ctx: ServeContext, runId: string, approvalId: string): string {
  return join(runDir(ctx.ledgerRoot, runId), APPROVALS_DIR, `${approvalId}.json`);
}

function readApproval(file: string, runId: string): ApprovalRecord | undefined {
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    if (typeof r["approvalId"] !== "string" || !Array.isArray(r["calls"])) return undefined;
    const decision = r["decision"];
    const summary = String(r["summary"] ?? "");
    const calls = (r["calls"] as unknown[]).filter(
      (c): c is ApprovalRecord["calls"][number] =>
        !!c && typeof c === "object" && typeof (c as { toolName?: unknown }).toolName === "string",
    );
    return {
      runId,
      approvalId: r["approvalId"],
      summary,
      calls,
      plain: plainApproval({
        summary,
        calls: calls.map((c) => ({ toolName: c.toolName, args: c.args ?? {} })),
        ...(typeof r["note"] === "string" ? { note: r["note"] } : {}),
      }),
      ...(typeof r["note"] === "string" ? { note: r["note"] } : {}),
      requestedAt: String(r["requestedAt"] ?? ""),
      decision: decision === "approved" || decision === "denied" ? decision : null,
      ...(typeof r["by"] === "string" ? { by: r["by"] } : {}),
      ...(typeof r["at"] === "string" ? { at: r["at"] } : {}),
      ...(typeof r["reason"] === "string" ? { reason: r["reason"] } : {}),
      ...(addingOf(r) ? { adding: addingOf(r) as Adding } : {}),
      ...(readAdded(r["added"]).length > 0 ? { added: readAdded(r["added"]) } : {}),
    };
  } catch {
    // Being written; the next look will have it.
    return undefined;
  }
}

export function approvalsOf(ctx: ServeContext, runId: string): ApprovalRecord[] {
  if (!isSafeId(runId)) return [];
  const dir = join(runDir(ctx.ledgerRoot, runId), APPROVALS_DIR);
  if (!existsSync(dir)) return [];
  // An approval nobody answered in time keeps `decision: null` in its file,
  // while the run recorded it as denied by timeout and went on. The run's own
  // record is the answer: such an approval is not open any more.
  const events = readEventsTolerant(join(runDir(ctx.ledgerRoot, runId), LEDGER_FILE));
  const answered = answeredInLedger(events);
  const request = events.find((e) => e.kind === "request")?.payload as
    { text?: unknown } | undefined;
  const story = storyNamed(String(request?.text ?? ""));
  const out: ApprovalRecord[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    const r = readApproval(join(dir, name), runId);
    if (!r) continue;
    const a = r.decision === null ? answered.get(r.approvalId) : undefined;
    if (a) {
      out.push({ ...r, ...a });
      continue;
    }
    // Only while the question is open: afterwards the files are no longer what was asked about.
    const scripts =
      r.decision === null
        ? r.calls
            .filter((c) => c.toolName === "pw.run_tests" && typeof c.args?.["spec"] === "string")
            .map((c) => scriptsFor(ctx.workspace, String(c.args["spec"]), story))
            .filter((s): s is ScriptView => !!s && s.tests.length > 0)
        : [];
    out.push(scripts.length > 0 ? { ...r, scripts } : r);
  }
  return out;
}

/**
 * Approvals nobody has answered, in runs that are still going. A run that has
 * ended can no longer be answered: its approver stopped waiting.
 */
export function pendingApprovals(ctx: ServeContext): ApprovalRecord[] {
  return listRuns(ctx)
    .filter((r) => r.status === "running" && r.waiting > 0)
    .flatMap((r) => approvalsOf(ctx, r.runId).filter((a) => a.decision === null));
}

/** One decision that is waiting, or was given: what the Approvals screen and the popup show. */
export interface Asked {
  runId: string;
  approvalId: string;
  story?: string;
  /** The question in plain words (`plain.ts`). */
  title: string;
  hint: string;
  requestedAt: string;
  decision: "approved" | "denied" | null;
  by?: string;
  at?: string;
  reason?: string;
}

function asked(a: ApprovalRecord, story: string | undefined): Asked {
  return {
    runId: a.runId,
    approvalId: a.approvalId,
    ...(story ? { story } : {}),
    title: a.plain.title,
    hint: a.plain.hint,
    requestedAt: a.requestedAt,
    decision: a.decision,
    ...(a.by ? { by: a.by } : {}),
    ...(a.at ? { at: a.at } : {}),
    ...(a.reason ? { reason: a.reason } : {}),
  };
}

/**
 * The decisions waiting for a person, oldest first, and the last ones given
 * (newest first, from the newest `runsRead` runs).
 */
export function approvalsBoard(
  ctx: ServeContext,
  answeredLimit = 15,
  runsRead = 25,
): { waiting: Asked[]; answered: Asked[] } {
  const waiting: Asked[] = [];
  const answered: Asked[] = [];
  for (const r of listRuns(ctx).slice(0, runsRead)) {
    for (const a of approvalsOf(ctx, r.runId)) {
      if (a.decision === null) {
        if (r.status === "running") waiting.push(asked(a, r.story));
      } else answered.push(asked(a, r.story));
    }
  }
  waiting.sort((x, y) => (x.requestedAt < y.requestedAt ? -1 : 1));
  answered.sort((x, y) => ((x.at ?? x.requestedAt) < (y.at ?? y.requestedAt) ? 1 : -1));
  return { waiting, answered: answered.slice(0, answeredLimit) };
}

/**
 * What a run here usually takes: the middle run of the last ten that finished.
 * Tokens and minutes, as recorded; no price is known here.
 */
export function usualRun(ctx: ServeContext): { runs: number; tokens: number; minutes: number } {
  const done = listRuns(ctx)
    .filter((r) => r.status === "done")
    .slice(0, 10)
    .map((r) =>
      computeStats(readEventsTolerant(join(runDir(ctx.ledgerRoot, r.runId), LEDGER_FILE))),
    );
  if (done.length === 0) return { runs: 0, tokens: 0, minutes: 0 };
  const middle = (xs: number[]): number =>
    [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
  return {
    runs: done.length,
    tokens: middle(done.map((s) => s.tokensAgainstLimit)),
    minutes: Math.max(1, Math.round(middle(done.map((s) => s.wallMs)) / 60000)),
  };
}

/** One line on each kind of test, for the person ticking them. */
export const KIND_MEANINGS: Record<string, string> = TYPE_MEANINGS;

/** Who answers from the page, as the approval file and the ledger name them. */
function webUser(): string {
  try {
    return `web:${userInfo().username}`;
  } catch {
    return "web:unknown";
  }
}

export type CheckedAdded = { ok: true; scenarios: AddedOutcome[] } | { ok: false; message: string };

/**
 * What the run would make of scenarios a person wants to add to a design that
 * is waiting for their answer: for each, the design item it would be or why
 * it would be left out. The same function the run calls when the answer
 * arrives (`addOwnScenarios`), on the same record and the same files; nothing
 * is written.
 */
export function checkAdded(
  ctx: ServeContext,
  runId: string,
  approvalId: string,
  added: unknown,
): CheckedAdded {
  if (!isSafeId(runId) || !isSafeId(approvalId))
    return { ok: false, message: "not a run or approval of this ledger" };
  const file = approvalFile(ctx, runId, approvalId);
  const record = existsSync(file) ? readApproval(file, runId) : undefined;
  if (!record) return { ok: false, message: "no such approval" };
  const call = record.calls.find((c) => c.toolName === "aqa.test_design");
  if (!record.adding || !call)
    return {
      ok: false,
      message:
        "this run does not take added scenarios (Settings: Let me add my own scenarios at the approval)",
    };
  const scenarios = readAdded(added);
  if (!Array.isArray(added) || scenarios.length !== added.length)
    return { ok: false, message: "a scenario needs a title and its steps, one line each" };
  const events = readEventsTolerant(join(runDir(ctx.ledgerRoot, runId), LEDGER_FILE));
  const r = addOwnScenarios(
    { toolName: call.toolName, args: call.args ?? {} },
    scenarios,
    webUser(),
    events,
    {
      testTypes: record.adding.inScope as TestType[],
      workspaceDir: ctx.workspace,
      ...(record.adding.examples ? { examplesOffered: true } : {}),
      approvalId,
    },
  );
  return { ok: true, scenarios: r.added };
}

export type Decided = { ok: true; record: ApprovalRecord } | { ok: false; message: string };

/**
 * Answers an approval by writing its file, as `--approval file` expects
 * (TECHNICAL.md). An approval that already has an answer is never changed.
 */
export function decide(
  ctx: ServeContext,
  runId: string,
  approvalId: string,
  decision: unknown,
  reason: unknown,
  now: () => Date = () => new Date(),
  added?: unknown,
): Decided {
  if (!isSafeId(runId) || !isSafeId(approvalId))
    return { ok: false, message: "not a run or approval of this ledger" };
  if (decision !== "approved" && decision !== "denied")
    return { ok: false, message: 'the decision must be "approved" or "denied"' };
  if (reason !== undefined && reason !== null && typeof reason !== "string")
    return { ok: false, message: "the reason must be text" };
  const file = approvalFile(ctx, runId, approvalId);
  if (!existsSync(file)) return { ok: false, message: "no such approval" };
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return { ok: false, message: "the approval is still being written; try again" };
  }
  if (raw["decision"] === "approved" || raw["decision"] === "denied")
    return {
      ok: false,
      message: `already ${String(raw["decision"])} by ${String(raw["by"] ?? "someone")}`,
    };
  // The file can still be open when the run is not waiting for it: the run
  // took a timeout as a denial, or the run has ended. An answer written now
  // would show as approved on the page and mean nothing to the run.
  const events = readEventsTolerant(join(runDir(ctx.ledgerRoot, runId), LEDGER_FILE));
  const taken = answeredInLedger(events).get(approvalId);
  if (taken)
    return {
      ok: false,
      message: `already ${taken.decision} by ${taken.by ?? "someone"}: the run did not wait any longer`,
    };
  const status = statusOf(events, ctx.stopped?.has(runId));
  if (status !== "running" && status !== "empty")
    return {
      ok: false,
      message: `the run has ended (${status}); nobody is waiting for this answer`,
    };
  const why = typeof reason === "string" ? reason.trim().slice(0, 2000) : "";
  const user = webUser();
  // Scenarios the person added: only with an approval, only where the run
  // offered it, and only if every one passes the check the run will make. A
  // scenario the run would leave out is said now, while it can be changed.
  let own: AddedScenario[] = [];
  if (decision === "approved" && Array.isArray(added) && added.length > 0) {
    const checked = checkAdded(ctx, runId, approvalId, added);
    if (!checked.ok) return checked;
    const bad = checked.scenarios.find((s) => s.left);
    if (bad)
      return { ok: false, message: `"${bad.title || "A scenario"}" cannot be added: ${bad.left}` };
    own = checked.scenarios.map(({ covers, type, title, steps }) => ({
      covers,
      type,
      title,
      steps,
    }));
  }
  writeFileSync(
    file,
    JSON.stringify(
      {
        ...raw,
        decision,
        by: user,
        at: now().toISOString(),
        ...(decision === "denied" && why ? { reason: why } : {}),
        ...(own.length > 0 ? { added: own } : {}),
      },
      null,
      2,
    ),
    "utf8",
  );
  const record = readApproval(file, runId);
  return record
    ? { ok: true, record }
    : { ok: false, message: "the decision could not be read back" };
}

// ── Coverage, memory, evaluation ──

function ledgers(ctx: ServeContext): Array<{ runId: string; events: AnyRunEvent[] }> {
  const dir = join(ctx.ledgerRoot, "runs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(isSafeId)
    .map((runId) => ({ runId, events: readEventsTolerant(join(dir, runId, LEDGER_FILE)) }))
    .filter((r) => r.events.length > 0);
}

export function coverageView(ctx: ServeContext): StoryCoverage[] {
  return storyCoverage(ledgers(ctx), readSourceFiles(ctx.workspace));
}

export interface MemoryFactView {
  key: string;
  kind: string;
  says: string;
  confirmedBy: string;
  runs: string[];
  learnedFrom: string[];
}

export function memoryView(ctx: ServeContext): { runsRead: number; facts: MemoryFactView[] } {
  const all = ledgers(ctx);
  const facts: Fact[] = projectFacts(all);
  return {
    runsRead: all.length,
    facts: facts.map((f) => ({
      key: f.key,
      kind: f.kind,
      says: summaryOf(f),
      confirmedBy: confirmationInWords(f.confirmedBy),
      runs: f.runs,
      learnedFrom: f.learnedFrom,
    })),
  };
}

/** Where `aqa eval` leaves its result by default, and where a project may keep it. */
export function evalFile(ctx: ServeContext): string | undefined {
  for (const f of [join(ctx.ledgerRoot, "eval.json"), join(ctx.workspace, "eval.json")])
    if (existsSync(f) && statSync(f).isFile()) return f;
  return undefined;
}

export function evalView(ctx: ServeContext): { file: string; result: unknown } | undefined {
  const file = evalFile(ctx);
  if (!file) return undefined;
  try {
    return { file, result: JSON.parse(readFileSync(file, "utf8")) as unknown };
  } catch {
    return undefined;
  }
}

// ── Settings ──

/** The kinds of test a run can be asked for; later stages are listed, not offered. */
export const KINDS_LATER = ["performance smoke", "API", "security scanning", "data and ETL"];

export interface SettingsValues {
  test_types: string[];
  steps: number;
  tokens: number;
  reserve_steps: number;
  reserve_tokens: number;
  approve_execution: boolean;
  approve_repairs: string;
  /** `agent.agents: split`: the work is divided among several agents. */
  agents_split: boolean;
  /** `agent.design_scenarios`: the test cases are approved as Given / When / Then. */
  design_scenarios: boolean;
  /** `agent.own_scenarios`: a person may add scenarios of their own at that approval. */
  own_scenarios: boolean;
}

export interface SettingsView {
  file: string;
  /** sha256 of the file as read: a save names the text it was made against. */
  hash: string;
  text: string;
  values: SettingsValues;
  kinds: string[];
  model: string;
  scope: AgentConfig["scope"];
  knowledge: string[];
  /** Whether a write to the tracker asks a person first (`agent.policy.write_record`). */
  writeRecord: string;
  problem?: string;
}

const hashOf = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

function valuesOf(c: AgentConfig): SettingsValues {
  return {
    test_types: c.test_types ?? [],
    steps: c.budgets.steps,
    tokens: c.budgets.tokens,
    reserve_steps: c.budgets.reserve?.heal.steps ?? 0,
    reserve_tokens: c.budgets.reserve?.heal.tokens ?? 0,
    approve_execution: c.approve_execution === true,
    approve_repairs: String(c.approve_repairs ?? "off"),
    agents_split: c.agents === "split",
    design_scenarios: c.design_scenarios === true,
    own_scenarios: c.own_scenarios === true,
  };
}

async function parseConfig(text: string, file: string): Promise<AgentConfig> {
  return agentConfigFromObject(await parseConfigText(text, extname(file)), file);
}

export async function settingsView(ctx: ServeContext): Promise<SettingsView | { problem: string }> {
  if (!existsSync(ctx.configFile)) return { problem: `no config file at ${ctx.configFile}` };
  const text = readFileSync(ctx.configFile, "utf8");
  try {
    const c = await parseConfig(text, ctx.configFile);
    return {
      file: ctx.configFile,
      hash: hashOf(text),
      text,
      values: valuesOf(c),
      kinds: [...TEST_TYPES],
      model: `${c.model.provider} ${c.model.name}`,
      scope: c.scope,
      knowledge: c.knowledge?.paths ?? [],
      writeRecord: String(c.policy?.write_record ?? "ask"),
    };
  } catch (e) {
    return { problem: (e as Error).message };
  }
}

/** Lines that differ between two texts, for showing a change before it is saved. */
export function changedLines(
  before: string,
  after: string,
): Array<{ sign: "-" | "+"; line: string }> {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  // Longest common subsequence: a config file is a few dozen lines.
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      (lcs[i] as number[])[j] =
        a[i] === b[j]
          ? ((lcs[i + 1] as number[])[j + 1] as number) + 1
          : Math.max((lcs[i + 1] as number[])[j] as number, (lcs[i] as number[])[j + 1] as number);
  const out: Array<{ sign: "-" | "+"; line: string }> = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (((lcs[i + 1] as number[])[j] as number) >= ((lcs[i] as number[])[j + 1] as number))
      out.push({ sign: "-", line: a[i++] as string });
    else out.push({ sign: "+", line: b[j++] as string });
  }
  while (i < a.length) out.push({ sign: "-", line: a[i++] as string });
  while (j < b.length) out.push({ sign: "+", line: b[j++] as string });
  return out;
}

export type SettingsChange =
  | { ok: true; before: string; after: string; changes: Array<{ sign: "-" | "+"; line: string }> }
  | { ok: false; message: string };

function asCount(v: unknown, name: string): number | string {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0)
    return `${name} must be a whole number, 0 or more`;
  return v;
}

/**
 * The config file with these values set, and nothing else touched: comments,
 * order and every other key stay as they are (the YAML is edited as a
 * document, not written out again from an object). The result must load as a
 * valid config or it is refused. Keys and passwords are not among the values
 * and are never read or written here: they live in `.env`.
 */
export async function settingsChange(ctx: ServeContext, wanted: unknown): Promise<SettingsChange> {
  if (!existsSync(ctx.configFile))
    return { ok: false, message: `no config file at ${ctx.configFile}` };
  if (!wanted || typeof wanted !== "object") return { ok: false, message: "no values given" };
  const w = wanted as Record<string, unknown>;
  const before = readFileSync(ctx.configFile, "utf8");
  if (extname(ctx.configFile).toLowerCase() === ".json")
    return {
      ok: false,
      message: "this config is a JSON file; it can be read here but is edited by hand",
    };

  const types = w["test_types"];
  if (!Array.isArray(types) || !types.every((t) => typeof t === "string"))
    return { ok: false, message: "test_types must be a list of kinds" };
  for (const [key, name] of [
    ["steps", "steps"],
    ["tokens", "tokens"],
    ["reserve_steps", "the steps kept for repairs"],
    ["reserve_tokens", "the tokens kept for repairs"],
  ] as const) {
    const n = asCount(w[key], name);
    if (typeof n === "string") return { ok: false, message: n };
  }
  if (typeof w["approve_execution"] !== "boolean")
    return { ok: false, message: "approve_execution must be on or off" };
  if (typeof w["approve_repairs"] !== "string")
    return { ok: false, message: "approve_repairs must be off, on-disagreement or always" };
  // Left out by a page that does not know the setting: the file's own value stands.
  if (w["agents_split"] !== undefined && typeof w["agents_split"] !== "boolean")
    return { ok: false, message: "agents_split must be on or off" };
  if (w["design_scenarios"] !== undefined && typeof w["design_scenarios"] !== "boolean")
    return { ok: false, message: "design_scenarios must be on or off" };
  if (w["own_scenarios"] !== undefined && typeof w["own_scenarios"] !== "boolean")
    return { ok: false, message: "own_scenarios must be on or off" };

  const { parseDocument } = await import("yaml");
  const doc = parseDocument(before);
  if (doc.errors.length > 0)
    return {
      ok: false,
      message: `the config file does not parse: ${doc.errors[0]?.message ?? ""}`,
    };
  let touched = false;
  const set = (path: string[], value: unknown): void => {
    doc.setIn(["agent", ...path], value);
    touched = true;
  };
  const drop = (path: string[]): void => {
    if (!doc.hasIn(["agent", ...path])) return;
    doc.deleteIn(["agent", ...path]);
    touched = true;
  };
  // A value is written only where it differs from what the file says now, so
  // a save of an unchanged form changes nothing.
  let current: SettingsValues;
  try {
    current = valuesOf(await parseConfig(before, ctx.configFile));
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  if (w["own_scenarios"] === true && !(w["design_scenarios"] ?? current.design_scenarios))
    return {
      ok: false,
      message:
        "Adding your own scenarios needs the test cases shown as Given / When / Then: tick that too",
    };
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  if (!same(types, current.test_types)) {
    if (types.length > 0) {
      const list = doc.createNode(types, { flow: true });
      // Quoted, as `aqa init` and the examples write them.
      for (const item of (list as { items: Array<{ type?: string }> }).items)
        item.type = "QUOTE_DOUBLE";
      set(["test_types"], list);
    } else drop(["test_types"]);
  }
  if (w["steps"] !== current.steps) set(["budgets", "steps"], w["steps"]);
  if (w["tokens"] !== current.tokens) set(["budgets", "tokens"], w["tokens"]);
  if (
    w["reserve_steps"] !== current.reserve_steps ||
    w["reserve_tokens"] !== current.reserve_tokens
  ) {
    if (w["reserve_steps"] === 0 && w["reserve_tokens"] === 0) drop(["budgets", "reserve"]);
    else
      set(
        ["budgets", "reserve"],
        doc.createNode({ heal: { steps: w["reserve_steps"], tokens: w["reserve_tokens"] } }),
      );
  }
  if (w["approve_execution"] !== current.approve_execution)
    set(["approve_execution"], w["approve_execution"]);
  if (w["approve_repairs"] !== current.approve_repairs)
    set(["approve_repairs"], w["approve_repairs"]);
  if (w["agents_split"] !== undefined && w["agents_split"] !== current.agents_split) {
    if (w["agents_split"] === true) set(["agents"], "split");
    else drop(["agents"]);
  }
  if (w["design_scenarios"] !== undefined && w["design_scenarios"] !== current.design_scenarios) {
    if (w["design_scenarios"] === true) set(["design_scenarios"], true);
    else drop(["design_scenarios"]);
  }
  // Without the scenarios there is nothing to add one to: the key goes with them.
  const own =
    (w["own_scenarios"] ?? current.own_scenarios) === true &&
    (w["design_scenarios"] ?? current.design_scenarios) === true;
  if (own !== current.own_scenarios) {
    if (own) set(["own_scenarios"], true);
    else drop(["own_scenarios"]);
  }

  // Written back as it was read: lists keep their spacing and long lines are
  // not folded. With nothing set, the file's own text is the result.
  const after = touched ? doc.toString({ flowCollectionPadding: false, lineWidth: 0 }) : before;
  try {
    await parseConfig(after, ctx.configFile);
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  return { ok: true, before, after, changes: changedLines(before, after) };
}

export type SettingsSaved = { ok: true; hash: string } | { ok: false; message: string };

/**
 * Writes the change, when the file is still the one the change was shown
 * against. A file somebody edited in between is not overwritten.
 */
export async function settingsSave(
  ctx: ServeContext,
  wanted: unknown,
  expectedHash: unknown,
): Promise<SettingsSaved> {
  const change = await settingsChange(ctx, wanted);
  if (!change.ok) return change;
  if (typeof expectedHash !== "string" || hashOf(change.before) !== expectedHash)
    return {
      ok: false,
      message: "the config file changed since this page read it; reload and make the change again",
    };
  if (change.after !== change.before) writeFileSync(ctx.configFile, change.after, "utf8");
  return { ok: true, hash: hashOf(change.after) };
}

/** `resolve`, exported so the server and the tests name paths the same way. */
export const absolute = (p: string): string => resolve(p);
