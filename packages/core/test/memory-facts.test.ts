import { describe, it, expect, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { parseRef, projectFacts, type Fact, type RunLedger } from "../src/memory/facts.js";
import { readFacts, rebuildMemory, renderWhy, serialiseFacts } from "../src/memory/store.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * 3.0.0, first slice: memory is a projection of the run ledgers.
 *
 * The situations are the ones the recorded runs hold: Toolshop tests whose
 * result changed between two suite runs with nothing written in between (run
 * 20261114T134133Z), the "Log in" / "Login" repair of 20261011T230623Z, and
 * the approved and the denied repair of the 2.6.0 run 20261202T222424Z.
 */
type Step =
  | { tool: string; args?: Record<string, unknown>; result?: unknown; ok?: boolean }
  | { ask: string; calls: Array<{ toolName: string; args: Record<string, unknown> }> }
  | { answer: string; decision: "approved" | "denied"; by?: string; reason?: string };

/** A ledger from a list of steps: a call and its observation for each tool step. */
function ledger(runId: string, steps: Step[], request: Record<string, unknown> = {}): RunLedger {
  const events: unknown[] = [];
  const base = { tool: "attestqa", runId, timestamp: 1 };
  const push = (kind: string, payload: unknown): number => {
    events.push({ ...base, eventId: events.length + 1, kind, payload });
    return events.length;
  };
  push("request", { text: "Write tests for AB#7", skill: "story-to-tests", ...request });
  for (const s of steps) {
    if ("ask" in s) push("approval_requested", { approvalId: s.ask, summary: "", calls: s.calls });
    else if ("answer" in s)
      push("approval_resolved", {
        approvalId: s.answer,
        decision: s.decision,
        by: s.by ?? "reviewer",
        at: "2026-12-04T00:00:00Z",
        ...(s.reason ? { reason: s.reason } : {}),
      });
    else {
      const [server = "", ...name] = s.tool.split(".");
      const call = push("call", {
        server,
        toolName: name.join("."),
        args: s.args ?? {},
        startedAt: 0,
      });
      push("observation", {
        eventIdOfCall: call,
        ok: s.ok ?? true,
        result: s.result ?? {},
        artefacts: [],
        durationMs: 1,
      });
    }
  }
  return { runId, events: events as AnyRunEvent[] };
}

const SPEC = "epic-1-login.spec.ts";
const A = "AC-1 a registered user can sign in";
const B = "AC-2 a wrong password is refused";

/** A result of `pw.run_tests` with these tests failing and the rest passing. */
function suite(failing: string[], message = "expect(received).toBe(expected)"): Step {
  const tests = [A, B].map((title) => ({
    title,
    file: SPEC,
    status: failing.includes(title) ? "failed" : "passed",
  }));
  return {
    tool: "pw.run_tests",
    args: { spec: `tests/${SPEC}` },
    result: {
      passed: tests.filter((t) => t.status === "passed").length,
      failed: failing.length,
      skipped: 0,
      flaky: 0,
      green: failing.length === 0,
      tests,
      failures: failing.map((title) => ({ title, file: SPEC, message })),
    },
  };
}

const keys = (facts: Fact[]): string[] => facts.map((f) => f.key);

describe("a flaky test", () => {
  it("is a test whose result changed between two suite runs with nothing changed in between", () => {
    const facts = projectFacts([ledger("20261204T000001Z-a", [suite([A]), suite([])])]);
    expect(keys(facts)).toEqual([`flaky-test:${SPEC}::${A}`]);
    expect(facts[0]).toMatchObject({
      kind: "flaky-test",
      confirmedBy: "suite-results",
      value: { file: SPEC, test: A, flips: 1 },
      learnedFrom: ["ledger://20261204T000001Z-a/3", "ledger://20261204T000001Z-a/5"],
      runs: ["20261204T000001Z-a"],
    });
  });

  it("is not claimed when a file was written between the two results", () => {
    const edit: Step = {
      tool: "fs.replace_in_file",
      args: { path: `tests/${SPEC}`, old: "a", new: "b" },
    };
    expect(projectFacts([ledger("r1", [suite([A]), edit, suite([])])])).toEqual([]);
  });

  it("is not claimed when a browser action or a scaffold came between them", () => {
    const click: Step = { tool: "playwright.browser_click", args: { ref: "e3" } };
    const scaffold: Step = { tool: "bdd2pw.scaffold", args: { feature: "features/a.feature" } };
    expect(projectFacts([ledger("r1", [suite([A]), click, suite([])])])).toEqual([]);
    expect(projectFacts([ledger("r2", [suite([A]), scaffold, suite([])])])).toEqual([]);
  });

  it("is still claimed when only reads and tracker calls came between them", () => {
    const read: Step = { tool: "fs.read_file", args: { path: `tests/${SPEC}` } };
    const tracker: Step = { tool: "ado.wit_work_item", args: { action: "get", id: 7 } };
    const facts = projectFacts([ledger("r1", [suite([A]), read, tracker, suite([])])]);
    expect(keys(facts)).toEqual([`flaky-test:${SPEC}::${A}`]);
  });

  it("is still claimed when the run asked its memory about the test between them", () => {
    // Step 7a of the brief: a failing test is looked up before it is re-run.
    const recall: Step = { tool: "memory.recall", args: { test: A } };
    const facts = projectFacts([ledger("r1", [suite([A]), recall, suite([])])]);
    expect(keys(facts)).toEqual([`flaky-test:${SPEC}::${A}`]);
  });

  it("is not claimed when the application could not be reached, or nothing passed at all", () => {
    const down = "Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3003/";
    expect(projectFacts([ledger("r1", [suite([A], down), suite([])])])).toEqual([]);
    expect(projectFacts([ledger("r2", [suite([A, B]), suite([])])])).toEqual([]);
  });

  it("counts every change across runs and names each run once", () => {
    const facts = projectFacts([
      ledger("20261204T000002Z-b", [suite([A]), suite([])]),
      ledger("20261204T000001Z-a", [suite([]), suite([A]), suite([])]),
    ]);
    expect(facts[0]?.value["flips"]).toBe(3);
    expect(facts[0]?.runs).toEqual(["20261204T000001Z-a", "20261204T000002Z-b"]);
  });
});

const FEATURE = "features/epic-1-login.feature";
const FEATURE_TEXT = [
  "Feature: Signing in",
  "",
  "  @story:7 @ac:1 @design:D1",
  `  Scenario: ${A}`,
  "    Given I open the login page",
  "",
  "  @story:8 @ac:2 @design:D2",
  `  Scenario: ${B}`,
  "    Given I open the login page",
  "",
  "  @story:8 @ac:3 @design:D3",
  "  Scenario: AC-3 a scenario with no test yet",
  "    Given I open the login page",
  "",
].join("\n");
const readFeature: Step = {
  tool: "fs.read_file",
  args: { path: FEATURE },
  result: { path: FEATURE, lines: 14, content: FEATURE_TEXT },
};

/**
 * From 3.0.0 a run records the version of the project it started from, so two
 * runs can be said to have met the same tests.
 */
describe("a flaky test, across two runs", () => {
  const clean = { configHash: "sha256:c1", project: { commit: "a".repeat(40), dirty: false } };
  const edited = {
    configHash: "sha256:c1",
    project: { commit: "a".repeat(40), dirty: true, changes: "sha256:d1" },
  };
  const KEY = `flaky-test:${SPEC}::${A}`;

  it("is a test whose result changed between two runs that started from the same project version", () => {
    const facts = projectFacts([
      ledger("20261205T000002Z-b", [suite([A])], clean),
      ledger("20261205T000001Z-a", [suite([])], clean),
    ]);
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({
      key: KEY,
      confirmedBy: "suite-results-across-runs",
      value: { file: SPEC, test: A, flips: 1, acrossRuns: 1 },
      learnedFrom: ["ledger://20261205T000001Z-a/3", "ledger://20261205T000002Z-b/3"],
      runs: ["20261205T000001Z-a", "20261205T000002Z-b"],
    });
  });

  it("holds for uncommitted files too, when both runs found the same ones", () => {
    const facts = projectFacts([
      ledger("r1", [suite([])], edited),
      ledger("r2", [suite([A])], edited),
    ]);
    expect(keys(facts)).toEqual([KEY]);
  });

  it("is not claimed when the two runs started from different versions", () => {
    const other = { ...clean, project: { commit: "b".repeat(40), dirty: false } };
    const otherFiles = { ...edited, project: { ...edited.project, changes: "sha256:d2" } };
    expect(
      projectFacts([ledger("r1", [suite([])], clean), ledger("r2", [suite([A])], other)]),
    ).toEqual([]);
    expect(
      projectFacts([ledger("r1", [suite([])], clean), ledger("r2", [suite([A])], edited)]),
    ).toEqual([]);
    expect(
      projectFacts([ledger("r1", [suite([])], edited), ledger("r2", [suite([A])], otherFiles)]),
    ).toEqual([]);
  });

  it("is not claimed when the version is not known: an older ledger, or changed files that were not hashed", () => {
    const unknown = { configHash: "sha256:c1", project: { commit: "a".repeat(40), dirty: true } };
    expect(projectFacts([ledger("r1", [suite([])]), ledger("r2", [suite([A])])])).toEqual([]);
    expect(
      projectFacts([ledger("r1", [suite([])], unknown), ledger("r2", [suite([A])], unknown)]),
    ).toEqual([]);
  });

  it("is not claimed when the configuration differs", () => {
    const facts = projectFacts([
      ledger("r1", [suite([])], clean),
      ledger("r2", [suite([A])], { ...clean, configHash: "sha256:c2" }),
    ]);
    expect(facts).toEqual([]);
  });

  it("uses only results from before a run changed anything", () => {
    const edit: Step = {
      tool: "fs.replace_in_file",
      args: { path: `tests/${SPEC}`, old: "a", new: "b" },
    };
    // The second run edited the spec before its first suite run.
    expect(
      projectFacts([ledger("r1", [suite([])], clean), ledger("r2", [edit, suite([A])], clean)]),
    ).toEqual([]);
    // The first run's last result came after its own edit: it says nothing about the version it started from.
    const facts = projectFacts([
      ledger("r1", [suite([]), edit, suite([A])], clean),
      ledger("r2", [suite([])], clean),
    ]);
    expect(facts).toEqual([]);
  });

  it("is not claimed when the application could not be reached in the failing run", () => {
    const down = "Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3003/";
    expect(
      projectFacts([ledger("r1", [suite([])], clean), ledger("r2", [suite([A], down)], clean)]),
    ).toEqual([]);
  });

  it("compares a run's first result with the last one of the run before", () => {
    // r1 saw the change itself and ended on a failure; r2 failing too is no further change.
    const facts = projectFacts([
      ledger("r1", [suite([]), suite([A])], clean),
      ledger("r2", [suite([A])], clean),
    ]);
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ confirmedBy: "suite-results", runs: ["r1"] });
    expect(facts[0]?.value).toEqual({ file: SPEC, test: A, flips: 1 });
  });

  it("keeps the stronger confirmation when one run already showed the test flaky", () => {
    const facts = projectFacts([
      ledger("r1", [suite([]), suite([A])], clean),
      ledger("r2", [suite([])], clean),
    ]);
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({
      confirmedBy: "suite-results",
      value: { flips: 2, acrossRuns: 1 },
      runs: ["r1", "r2"],
    });
  });
});

describe("the tests of a story", () => {
  it("are the story's scenarios that have a passing test in a green final suite run", () => {
    const facts = projectFacts([ledger("r1", [readFeature, suite([])])]);
    expect(keys(facts)).toEqual([`story-tests:7@${FEATURE}`, `story-tests:8@${FEATURE}`]);
    expect(facts[0]).toMatchObject({
      confirmedBy: "suite-green",
      value: { story: "7", feature: FEATURE, tests: [{ file: SPEC, test: A }], asOfRun: "r1" },
    });
    // AC-3 has a scenario and no test: it is not listed.
    expect(facts[1]?.value["tests"]).toEqual([{ file: SPEC, test: B }]);
  });

  it("are not taken from a filtered run: one test green is not the suite green", () => {
    const one: Step = {
      tool: "pw.run_tests",
      args: { grep: A },
      result: {
        passed: 1,
        failed: 0,
        skipped: 0,
        flaky: 0,
        green: true,
        tests: [{ title: A, file: SPEC, status: "passed" }],
        failures: [],
      },
    };
    const stories = (facts: Fact[]) => facts.filter((f) => f.kind === "story-tests");
    // The suite was red, then one repaired test passed alone: nothing is green.
    expect(stories(projectFacts([ledger("r1", [readFeature, suite([B]), one])]))).toEqual([]);
    // The suite was green, then one test was run alone: both stories keep their test.
    expect(keys(stories(projectFacts([ledger("r2", [readFeature, suite([]), one])])))).toEqual([
      `story-tests:7@${FEATURE}`,
      `story-tests:8@${FEATURE}`,
    ]);
  });

  it("are not recorded from a run whose final suite run was not green", () => {
    const facts = projectFacts([ledger("r1", [readFeature, suite([]), suite([B])])]);
    expect(facts.filter((f) => f.kind === "story-tests")).toEqual([]);
  });

  it("follow the feature file as the run left it, edits included", () => {
    const retag: Step = {
      tool: "fs.replace_in_file",
      args: { path: FEATURE, old: "@story:8 @ac:2", new: "@story:9 @ac:2" },
    };
    const facts = projectFacts([ledger("r1", [readFeature, retag, suite([])])]);
    expect(keys(facts)).toEqual([`story-tests:7@${FEATURE}`, `story-tests:9@${FEATURE}`]);
  });

  it("are replaced by a later green run, and keep the evidence of both", () => {
    const smaller = FEATURE_TEXT.replace(`  @story:8 @ac:2 @design:D2\n  Scenario: ${B}\n`, "");
    const later: Step = { ...readFeature, result: { path: FEATURE, lines: 11, content: smaller } };
    const facts = projectFacts([
      ledger("20261204T000001Z-a", [readFeature, suite([])]),
      ledger("20261204T000002Z-b", [later, suite([])]),
    ]);
    const seven = facts.find((f) => f.key === `story-tests:7@${FEATURE}`);
    expect(seven?.value["asOfRun"]).toBe("20261204T000002Z-b");
    expect(seven?.learnedFrom).toHaveLength(2);
    // Story 8's scenario was gone in the later run; its fact is from the earlier one.
    expect(facts.find((f) => f.key === `story-tests:8@${FEATURE}`)?.value["asOfRun"]).toBe(
      "20261204T000001Z-a",
    );
  });
});

const SELECTOR = "getByRole('button', { name: 'Log in' })";
const LOGIN = 'page.getByRole("button", { name: "Login" })';
const reading: Step = {
  tool: "aqa.heal_locator",
  args: { test: A },
  result: {
    test: A,
    failedSelector: SELECTOR,
    controlOnPage: true,
    candidates: [{ role: "button", name: "Login", expression: LOGIN, score: 31, why: "" }],
    alsoFailing: [],
  },
};
const EDIT_ARGS = {
  path: `tests/${SPEC}`,
  old: `await page.${SELECTOR}.click();`,
  new: `await ${LOGIN}.click();`,
};
const edit: Step = { tool: "fs.replace_in_file", args: EDIT_ARGS };
const KEY = `${A}::${SELECTOR}`;

describe("a repair that worked", () => {
  it("is an edit to a candidate read from the page, after which the test passed", () => {
    const facts = projectFacts([ledger("r1", [suite([A]), reading, edit, suite([])])]);
    expect(keys(facts)).toEqual([`repair-worked:${KEY}`]);
    expect(facts[0]).toMatchObject({
      confirmedBy: "suite-green",
      value: { test: A, failedSelector: SELECTOR, repairedTo: LOGIN, times: 1 },
    });
  });

  it("says a person approved it when one did, and points at the approval", () => {
    const facts = projectFacts([
      ledger("r1", [
        suite([A]),
        reading,
        { ask: "apr-0001", calls: [{ toolName: "fs.replace_in_file", args: EDIT_ARGS }] },
        { answer: "apr-0001", decision: "approved" },
        edit,
        suite([]),
      ]),
    ]);
    expect(facts[0]?.confirmedBy).toBe("suite-green-and-reviewer-approved");
    expect(facts[0]?.learnedFrom).toEqual(["ledger://r1/7", "ledger://r1/8", "ledger://r1/11"]);
  });

  it("is not claimed while the test still fails", () => {
    expect(projectFacts([ledger("r1", [suite([A]), reading, edit, suite([A])])])).toEqual([]);
  });

  it("is not claimed for an edit that writes none of the candidates read from the page", () => {
    const guess: Step = {
      tool: "fs.replace_in_file",
      args: { ...EDIT_ARGS, new: 'await page.locator("#go").click();' },
    };
    expect(projectFacts([ledger("r1", [suite([A]), reading, guess, suite([])])])).toEqual([]);
  });

  it("is not claimed for an edit with no reading of the page behind it", () => {
    expect(projectFacts([ledger("r1", [suite([A]), edit, suite([])])])).toEqual([]);
  });

  it("is not claimed from what the agent says, with no suite run after the edit", () => {
    expect(projectFacts([ledger("r1", [suite([A]), reading, edit])])).toEqual([]);
  });
});

describe("a repair a person denied", () => {
  const asked: Step = {
    ask: "apr-0001",
    calls: [{ toolName: "fs.replace_in_file", args: EDIT_ARGS }],
  };

  it("is recorded with the reason given", () => {
    const facts = projectFacts([
      ledger("r1", [
        suite([A]),
        reading,
        asked,
        { answer: "apr-0001", decision: "denied", reason: "The button name is being checked." },
      ]),
    ]);
    expect(keys(facts)).toEqual([`repair-denied:${KEY}`]);
    expect(facts[0]).toMatchObject({
      confirmedBy: "reviewer-denied",
      value: { test: A, failedSelector: SELECTOR, reason: "The button name is being checked." },
      learnedFrom: ["ledger://r1/7"],
    });
  });

  it("is not recorded for an approval nobody answered", () => {
    // What `--approval file` writes when the time runs out (FileApprover.ask):
    // denied, by "timeout". Nobody looked at the repair.
    const facts = projectFacts([
      ledger("r1", [
        suite([A]),
        reading,
        asked,
        { answer: "apr-0001", decision: "denied", by: "timeout" },
      ]),
    ]);
    expect(facts).toEqual([]);
  });

  it("is not recorded for a denial of something that is not a repair", () => {
    const facts = projectFacts([
      ledger("r1", [
        { ask: "apr-0001", calls: [{ toolName: "pw.run_tests", args: {} }] },
        { answer: "apr-0001", decision: "denied" },
      ]),
    ]);
    expect(facts).toEqual([]);
  });
});

describe("the facts file", () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

  function ledgerRoot(ledgers: RunLedger[]): string {
    const root = mkdtempSync(join(tmpdir(), "aqa-memory-"));
    dirs.push(root);
    for (const l of ledgers) {
      mkdirSync(join(root, "runs", l.runId), { recursive: true });
      writeFileSync(
        join(root, "runs", l.runId, "events.jsonl"),
        l.events.map((e) => JSON.stringify(e) + "\n").join(""),
      );
    }
    return root;
  }
  const RUNS = [
    ledger("20261204T000001Z-a", [suite([A]), suite([]), readFeature, suite([])]),
    ledger("20261204T000002Z-b", [suite([A]), reading, edit, suite([])]),
  ];

  it("is the same, byte for byte, whatever order the ledgers are read in", () => {
    expect(serialiseFacts(projectFacts([...RUNS].reverse()))).toBe(
      serialiseFacts(projectFacts(RUNS)),
    );
  });

  it("is rebuilt identically, and a hand-edited one is replaced", () => {
    const root = ledgerRoot(RUNS);
    const file = join(root, "memory", "facts.jsonl");
    const first = rebuildMemory({ ledgerRoot: root, version: "test" });
    const text = readFileSync(file, "utf8");
    expect(first.manifest.facts).toEqual({
      "flaky-test": 1,
      "story-tests": 2,
      "repair-worked": 1,
      "repair-denied": 0,
    });
    writeFileSync(file, text + '{"key":"flaky-test:invented","kind":"flaky-test"}\n');
    const second = rebuildMemory({ ledgerRoot: root, version: "test" });
    expect(readFileSync(file, "utf8")).toBe(text);
    expect(second.manifest.factsHash).toBe(first.manifest.factsHash);
  });

  it("names, for every fact, ledger events that exist", () => {
    const byRun = new Map(RUNS.map((r) => [r.runId, new Set(r.events.map((e) => e.eventId))]));
    for (const fact of projectFacts(RUNS)) {
      expect(fact.learnedFrom.length).toBeGreaterThan(0);
      for (const text of fact.learnedFrom) {
        const at = parseRef(text);
        expect(byRun.get(at?.runId ?? "")?.has(at?.eventId ?? -1), text).toBe(true);
      }
    }
  });

  it("is explained by `why`, which says so when a ledger is no longer on disk", () => {
    const root = ledgerRoot(RUNS);
    rebuildMemory({ ledgerRoot: root, version: "test" });
    const read = readFacts(root);
    if (!read.ok) throw new Error(read.message);
    const fact = read.facts.find((f) => f.kind === "repair-worked")!;
    const why = renderWhy(fact, root);
    expect(why).toContain("confirmed by: the suite's own result");
    expect(why).toContain("ledger://20261204T000002Z-b/6  call fs.replace_in_file");
    expect(why).toContain("result of pw.run_tests: 2 passed, 0 failed");
    rmSync(join(root, "runs", "20261204T000002Z-b"), { recursive: true, force: true });
    expect(renderWhy(fact, root)).toContain("the ledger of this run is no longer on disk");
  });

  it("is built, listed and explained from the command line", async () => {
    const root = ledgerRoot(RUNS);
    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (s: string) => out.push(s), err: (s: string) => err.push(s) };

    expect(await main(["memory", "list", "--ledger", root], io)).toBe(1);
    expect(err.join("")).toContain("aqa memory rebuild");

    expect(await main(["memory", "rebuild", "--ledger", root], io)).toBe(0);
    expect(out.join("")).toContain("read 2 run(s); 4 fact(s) from 2 of them");

    out.length = 0;
    expect(await main(["memory", "list", "--kind", "flaky-test", "--ledger", root], io)).toBe(0);
    expect(out.join("")).toContain(`flaky-test:${SPEC}::${A}`);
    expect(out.join("")).not.toContain("story-tests:");

    out.length = 0;
    expect(await main(["memory", "why", `flaky-test:${SPEC}::${A}`, "--ledger", root], io)).toBe(0);
    expect(out.join("")).toContain("two results of the suite, with nothing changed between them");

    expect(await main(["memory", "why", "flaky-test:none", "--ledger", root], io)).toBe(1);
    expect(await main(["memory", "list", "--kind", "guess", "--ledger", root], io)).toBe(1);
    expect(await main(["memory", "forget"], io)).toBe(1);
  });
});
