/**
 * Memory: what earlier runs observed, rebuilt from their ledgers.
 *
 * ── The one rule ──
 * A fact is a projection of the run ledgers and nothing else. No agent writes
 * one, and nothing here reads a file the model wrote for the purpose: every
 * fact names the ledger events it was learned from, and deleting the facts
 * file loses nothing, because `aqa memory rebuild` derives it again
 * (docs/history/DESIGN_memory_v0.1.md, ADR-008 §10).
 *
 * ── What confirms a fact ──
 * Never the agent's own words. Each kind states what did:
 *
 *   flaky-test      two results of the suite, with nothing changed in between:
 *                   inside one run, or in two runs that started from the same
 *                   version of the project
 *   story-tests     a green suite run, and the feature file as the run saw it
 *   repair-worked   the repaired test passing in the next suite run — and, when
 *                   repairs wait for a person (`agent.approve_repairs`), the
 *                   person's approval
 *   repair-denied   a person's denial of the repair
 *
 * ── What it is not, yet ──
 * Nothing in a run reads these facts in this change. The recall tool is the
 * next one; this is the projection, so that what the ledgers can and cannot
 * support is seen before anything depends on it.
 */

import { isFullRun } from "../runtime/rerun.js";
import { fileTextFromEvents, scenarioStoryTags } from "../design/test-design.js";
import { deniedRepairs, isRepairEdit, repairEvidence } from "../heal/repair-approval.js";
import { projectState } from "../runtime/project-version.js";
import type { AnyRunEvent } from "../types.js";
import { asArray, asRecord, completedCalls, type CallRecord } from "../verify/evidence.js";

/** Raised when a rule below changes what a fact means; recorded in the manifest. */
export const FACTS_VERSION = 3;

export type FactKind = "flaky-test" | "story-tests" | "repair-worked" | "repair-denied";

export const FACT_KINDS: readonly FactKind[] = [
  "flaky-test",
  "story-tests",
  "repair-worked",
  "repair-denied",
];

/** What stood behind the fact. There is no value for "the agent said so". */
export type Confirmation =
  | "suite-results"
  | "suite-results-across-runs"
  | "suite-green"
  | "suite-green-and-reviewer-approved"
  | "reviewer-denied";

export interface Fact {
  /** `<kind>:<what it is about>`. One fact per key. */
  key: string;
  kind: FactKind;
  value: Record<string, unknown>;
  confirmedBy: Confirmation;
  /** `ledger://<runId>/<eventId>`, oldest first. Never empty. */
  learnedFrom: string[];
  /** The runs it was observed in, oldest first. */
  runs: string[];
}

export interface RunLedger {
  runId: string;
  events: AnyRunEvent[];
}

const ref = (runId: string, eventId: number): string => `ledger://${runId}/${eventId}`;

/** A reference written by `ref`, taken apart. */
export function parseRef(text: string): { runId: string; eventId: number } | undefined {
  const m = /^ledger:\/\/([^/]+)\/(\d+)$/.exec(text);
  return m?.[1] && m[2] ? { runId: m[1], eventId: Number(m[2]) } : undefined;
}

// ── The suite's results, as the ledger holds them ──

interface SuiteRun {
  /** The observation's event id: what a fact points at. */
  at: number;
  green: boolean;
  passed: number;
  /** `<file>::<title>` → status. */
  status: Map<string, string>;
  /** `<file>::<title>` → the failure message. */
  messages: Map<string, string>;
}

const testKey = (file: string, title: string): string => `${file}::${title}`;

/**
 * Calls that leave the tests and the application as they were: reading files,
 * the tracker, the runtime's own tools, the document search. Everything else —
 * a file written, a scaffold, a browser action, a command — may have changed
 * what a test meets, so a result that differs after it proves nothing.
 */
function changesNothing(c: CallRecord): boolean {
  if (c.toolName === "fs.read_file" || c.toolName === "fs.list_dir") return true;
  if (c.toolName === "bdd2pw.analyze" || c.toolName === "pw.run_tests") return true;
  return ["aqa", "ado", "jira", "docs", "memory"].includes(c.server);
}

/**
 * The application was not there: a refused connection fails every test, and
 * the same tests pass once it is started. That is the environment, not a
 * flaky test.
 */
const NOT_REACHABLE = /ERR_CONNECTION|ECONNREFUSED|ERR_NAME_NOT_RESOLVED|ERR_INTERNET|ENOTFOUND/;

function suiteRun(c: CallRecord, at: number): SuiteRun | undefined {
  const r = asRecord(c.result);
  if (!c.ok || !r || !Array.isArray(r["tests"])) return undefined;
  const status = new Map<string, string>();
  for (const t of asArray(r["tests"])) {
    const row = asRecord(t);
    const title = typeof row?.["title"] === "string" ? row["title"] : "";
    const file = typeof row?.["file"] === "string" ? row["file"] : "";
    if (title && typeof row?.["status"] === "string")
      status.set(testKey(file, title), row["status"]);
  }
  const messages = new Map<string, string>();
  for (const f of asArray(r["failures"])) {
    const row = asRecord(f);
    const title = typeof row?.["title"] === "string" ? row["title"] : "";
    const file = typeof row?.["file"] === "string" ? row["file"] : "";
    if (title) messages.set(testKey(file, title), String(row?.["message"] ?? ""));
  }
  return {
    at,
    green: r["green"] === true,
    passed: typeof r["passed"] === "number" ? r["passed"] : 0,
    status,
    messages,
  };
}

/** The event id of the observation that answered each completed call, in order. */
function observationIds(events: AnyRunEvent[]): number[] {
  const calls = new Set(events.filter((e) => e.kind === "call").map((e) => e.eventId));
  return events
    .filter(
      (e) =>
        e.kind === "observation" &&
        calls.has((e.payload as { eventIdOfCall: number }).eventIdOfCall),
    )
    .map((e) => e.eventId);
}

// ── Collecting ──

/** Facts being gathered: one per key, its evidence added to as runs are read. */
class Facts {
  private readonly byKey = new Map<string, Fact>();

  add(
    kind: FactKind,
    about: string,
    runId: string | readonly string[],
    refs: string[],
    confirmedBy: Confirmation,
    value: (earlier: Record<string, unknown> | undefined) => Record<string, unknown>,
  ): void {
    const key = `${kind}:${about}`;
    const had = this.byKey.get(key);
    const learnedFrom = [...(had?.learnedFrom ?? [])];
    for (const r of refs) if (!learnedFrom.includes(r)) learnedFrom.push(r);
    const runs = [...(had?.runs ?? [])];
    for (const r of typeof runId === "string" ? [runId] : runId)
      if (!runs.includes(r)) runs.push(r);
    runs.sort();
    this.byKey.set(key, { key, kind, value: value(had?.value), confirmedBy, learnedFrom, runs });
  }

  get(kind: FactKind, about: string): Fact | undefined {
    return this.byKey.get(`${kind}:${about}`);
  }

  sorted(): Fact[] {
    return [...this.byKey.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }
}

// ── flaky-test ──

/**
 * A test whose result changed between two runs of the suite in one run of the
 * agent, with nothing changed in between.
 *
 * Why within one run: the ledger records every file the agent wrote, so "the
 * test and the pages were the same" is a fact here. Across runs it is one only
 * when both runs recorded the version of the project they started from
 * (`flakyAcrossRuns`, below).
 */
function flakyTests(run: RunLedger, calls: CallRecord[], obs: number[], out: Facts): void {
  let last: SuiteRun | undefined;
  let changed = false;
  calls.forEach((c, i) => {
    if (c.toolName !== "pw.run_tests") {
      if (c.ok && !changesNothing(c)) changed = true;
      return;
    }
    const now = suiteRun(c, obs[i] ?? c.eventId);
    if (!now) return;
    if (last && !changed) {
      const before = last;
      for (const [key, status] of now.status) {
        const was = before.status.get(key);
        const flipped =
          (was === "passed" && status === "failed") || (was === "failed" && status === "passed");
        if (!flipped || notTheTest(status === "failed" ? now : before, key)) continue;
        const [file = "", ...rest] = key.split("::");
        out.add(
          "flaky-test",
          key,
          run.runId,
          [ref(run.runId, before.at), ref(run.runId, now.at)],
          "suite-results",
          (earlier) => ({
            file,
            test: rest.join("::"),
            flips: (typeof earlier?.["flips"] === "number" ? earlier["flips"] : 0) + 1,
          }),
        );
      }
    }
    last = now;
    changed = false;
  });
}

/** A failure that says nothing about the test: nothing passed at all, or the application was not there. */
function notTheTest(failing: SuiteRun, key: string): boolean {
  return failing.passed === 0 || NOT_REACHABLE.test(failing.messages.get(key) ?? "");
}

/** The suite's results in a run while the project was still as the run found it. */
interface Untouched {
  runId: string;
  /** The project's state and the run's configuration: what two runs must share. */
  state: string;
  first: SuiteRun;
  last: SuiteRun;
}

function untouched(run: RunLedger, calls: CallRecord[], obs: number[]): Untouched | undefined {
  const request = run.events.find((e) => e.kind === "request");
  const p = asRecord(request?.payload as unknown);
  const project = projectState(p?.["project"]);
  if (!project || typeof p?.["configHash"] !== "string") return undefined;
  let first: SuiteRun | undefined;
  let last: SuiteRun | undefined;
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i] as CallRecord;
    if (c.toolName === "pw.run_tests") {
      const suite = suiteRun(c, obs[i] ?? c.eventId);
      if (!suite) continue;
      first ??= suite;
      last = suite;
    } else if (c.ok && !changesNothing(c)) break;
  }
  return first && last
    ? { runId: run.runId, state: `${project} ${p["configHash"]}`, first, last }
    : undefined;
}

/**
 * A test whose result changed from one run to the next, when both runs started
 * from the same version of the project and the same configuration, and neither
 * result came after the run had changed anything.
 *
 * "The same version" is the workspace's tree in the commit (the commit itself
 * when the tree is not known) and the hash of the uncommitted files the run
 * recorded when it started (`runtime/project-version.ts`). A run recorded
 * before 3.0.0 has neither, and is never compared. What is not known is the
 * application: it may have been deployed anew between the two runs. So this
 * is its own, weaker, confirmation, and a fact one run already showed by
 * itself keeps the stronger one.
 */
function flakyAcrossRuns(runs: readonly Untouched[], out: Facts): void {
  const latest = new Map<string, Untouched>();
  for (const now of runs) {
    const before = latest.get(now.state);
    latest.set(now.state, now);
    if (!before) continue;
    for (const [key, status] of now.first.status) {
      const was = before.last.status.get(key);
      const flipped =
        (was === "passed" && status === "failed") || (was === "failed" && status === "passed");
      if (!flipped) continue;
      if (notTheTest(status === "failed" ? now.first : before.last, key)) continue;
      const [file = "", ...rest] = key.split("::");
      const within = out.get("flaky-test", key)?.confirmedBy === "suite-results";
      out.add(
        "flaky-test",
        key,
        [before.runId, now.runId],
        [ref(before.runId, before.last.at), ref(now.runId, now.first.at)],
        within ? "suite-results" : "suite-results-across-runs",
        (earlier) => ({
          file,
          test: rest.join("::"),
          flips: (typeof earlier?.["flips"] === "number" ? earlier["flips"] : 0) + 1,
          acrossRuns: (typeof earlier?.["acrossRuns"] === "number" ? earlier["acrossRuns"] : 0) + 1,
        }),
      );
    }
  }
}

// ── story-tests ──

/**
 * The tests that belong to each story: the scenarios tagged `@story:<id>` in a
 * feature file as the run last saw it, each with a test of the same name that
 * passed (or failed as a known bug expects) in a green final run of the suite.
 *
 * A later run replaces an earlier one for the same story and file: the list is
 * what the suite held the last time it was green, not everything it ever held.
 */
function storyTests(run: RunLedger, calls: CallRecord[], obs: number[], out: Facts): void {
  let final: SuiteRun | undefined;
  calls.forEach((c, i) => {
    // A filtered run (grep, a shard, one project) holds part of the suite:
    // green there is not the suite green, and its tests are not the story's.
    if (c.toolName !== "pw.run_tests" || !isFullRun(c.args)) return;
    final = suiteRun(c, obs[i] ?? c.eventId) ?? final;
  });
  if (!final?.green) return;
  const suite = final;
  const features = new Set<string>();
  for (const c of calls) {
    const path = String(c.args["path"] ?? c.args["feature"] ?? "");
    if (c.ok && /\.feature$/i.test(path)) features.add(path);
  }
  const titles = new Map<string, string>();
  for (const [key, status] of suite.status)
    if (status === "passed" || status === "expected-failure")
      titles.set(key.split("::").slice(1).join("::"), key.split("::")[0] ?? "");
  for (const feature of [...features].sort()) {
    const text = fileTextFromEvents(run.events, feature);
    if (text === undefined) continue;
    const byStory = new Map<string, Array<{ file: string; test: string }>>();
    for (const s of scenarioStoryTags(text)) {
      const file = titles.get(s.scenario);
      if (file === undefined) continue;
      for (const story of s.stories) {
        const list = byStory.get(String(story)) ?? [];
        list.push({ file, test: s.scenario });
        byStory.set(String(story), list);
      }
    }
    for (const [story, tests] of byStory)
      out.add(
        "story-tests",
        `${story}@${feature}`,
        run.runId,
        [ref(run.runId, suite.at)],
        "suite-green",
        () => ({ story, feature, tests, asOfRun: run.runId }),
      );
  }
}

// ── repair-worked, repair-denied ──

const signature = (toolName: string, args: unknown): string =>
  `${toolName} ${JSON.stringify(args)}`;

/** Approvals a person gave, by the calls they covered, and the event that records each. */
function approvedCalls(events: AnyRunEvent[]): Map<string, number> {
  const asked = new Map<string, string[]>();
  const out = new Map<string, number>();
  for (const e of events) {
    const p = asRecord(e.payload as unknown);
    const id = typeof p?.["approvalId"] === "string" ? p["approvalId"] : "";
    if (!id) continue;
    if (e.kind === "approval_requested")
      asked.set(
        id,
        asArray(p?.["calls"]).map((c) => {
          const call = asRecord(c);
          return signature(String(call?.["toolName"] ?? ""), call?.["args"] ?? {});
        }),
      );
    else if (e.kind === "approval_resolved" && p?.["decision"] === "approved")
      for (const s of asked.get(id) ?? []) out.set(s, e.eventId);
  }
  return out;
}

/**
 * A repair that worked: an edit that follows a reading of the page for a
 * failed locator and writes one of the candidates read from it, after which the test the reading was about passed in the
 * next run of the suite. Whether a person approved the edit is recorded and
 * changes what the fact says confirmed it; it is never assumed.
 */
function repairsThatWorked(run: RunLedger, calls: CallRecord[], obs: number[], out: Facts): void {
  const approved = approvedCalls(run.events);
  const indexOfEvent = new Map(run.events.map((e, i) => [e.eventId, i]));
  let waiting: Array<{
    test: string;
    selector: string;
    chosen: string;
    path: string;
    edit: number;
    approval: number | undefined;
  }> = [];
  calls.forEach((c, i) => {
    if (c.toolName === "pw.run_tests") {
      const suite = suiteRun(c, obs[i] ?? c.eventId);
      if (!suite) return;
      for (const w of waiting) {
        const passed = [...suite.status].some(
          ([key, status]) => status === "passed" && key.split("::").slice(1).join("::") === w.test,
        );
        if (!passed) continue;
        const refs = [ref(run.runId, w.edit), ref(run.runId, suite.at)];
        if (w.approval !== undefined) refs.unshift(ref(run.runId, w.approval));
        out.add(
          "repair-worked",
          `${w.test}::${w.selector}`,
          run.runId,
          refs,
          w.approval !== undefined ? "suite-green-and-reviewer-approved" : "suite-green",
          (earlier) => ({
            test: w.test,
            failedSelector: w.selector,
            repairedTo: w.chosen,
            file: w.path,
            times: (typeof earlier?.["times"] === "number" ? earlier["times"] : 0) + 1,
          }),
        );
      }
      waiting = [];
      return;
    }
    if (!c.ok || !isRepairEdit(c)) return;
    const before = run.events.slice(0, indexOfEvent.get(c.eventId) ?? 0);
    const evidence = repairEvidence(c, before);
    // An edit that writes none of the candidates read from the page is the
    // agent's own guess. The test may pass after it; what repaired it is unknown.
    if (!evidence?.test || !evidence.failedSelector || !evidence.chosen) return;
    waiting.push({
      test: evidence.test,
      selector: evidence.failedSelector,
      chosen: evidence.chosen,
      path: String(c.args["path"] ?? ""),
      edit: c.eventId,
      approval: approved.get(signature(c.toolName, c.args)),
    });
  });
}

/**
 * A repair a person said no to. Only a denial counts: an approval nobody
 * answered ends the same way inside a run, but it is not a person's decision
 * and says nothing about the repair.
 */
function repairsDenied(run: RunLedger, out: Facts): void {
  let known = 0;
  run.events.forEach((e, i) => {
    if (e.kind !== "approval_resolved") return;
    const all = deniedRepairs(run.events.slice(0, i + 1));
    const fresh = all.slice(known);
    known = all.length;
    const answer = e.payload as { decision?: string; by?: string };
    // Nobody answered: the approver writes that as denied, by "timeout".
    if (answer.decision !== "denied" || answer.by === "timeout") return;
    for (const d of fresh) {
      if (!d.selector) continue;
      out.add(
        "repair-denied",
        `${d.test}::${d.selector}`,
        run.runId,
        [ref(run.runId, e.eventId)],
        "reviewer-denied",
        (earlier) => ({
          test: d.test,
          failedSelector: d.selector,
          reason: d.reason,
          times: (typeof earlier?.["times"] === "number" ? earlier["times"] : 0) + 1,
        }),
      );
    }
  });
}

/**
 * Every fact the ledgers support, in key order.
 *
 * The same ledgers give the same facts, byte for byte, whatever order they
 * are handed in: runs are read oldest first by their id, which begins with
 * the time the run started.
 */
export function projectFacts(ledgers: readonly RunLedger[]): Fact[] {
  const out = new Facts();
  const runs = [...ledgers].sort((a, b) => (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0));
  const comparable: Untouched[] = [];
  for (const run of runs) {
    const calls = completedCalls(run.events);
    const obs = observationIds(run.events);
    flakyTests(run, calls, obs, out);
    storyTests(run, calls, obs, out);
    repairsThatWorked(run, calls, obs, out);
    repairsDenied(run, out);
    const u = untouched(run, calls, obs);
    if (u) comparable.push(u);
  }
  // After every run's own facts, so that what one run showed is known first.
  flakyAcrossRuns(comparable, out);
  return out.sorted();
}
