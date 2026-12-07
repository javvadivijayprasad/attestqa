import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "../src/ledger/ledger.js";
import { TableGate } from "../src/governance/policy.js";
import { ScriptedApprover } from "../src/runtime/approval.js";
import { SteppingClock } from "../src/runtime/clock.js";
import { runLoop, MAX_SAME_DESIGN_PROBLEM, designProblemKey } from "../src/runtime/loop.js";
import { ScriptedModel, type ModelDecision } from "../src/runtime/model.js";
import { StubTools, type ToolDescriptor, type ToolResult } from "../src/runtime/tools.js";
import { ScriptedVerifier } from "../src/verify/scripted.js";
import type { AgentConfig, PolicyClass, Skill } from "../src/types.js";
import { DEFAULT_POLICY } from "../src/types.js";
import { fixtureConfig } from "../examples/fixture-ledger/scenario.js";

/**
 * The Jira flow Vijay asked for (13 Oct): approve the test design — which posts
 * the test cases to the QA sub-task — then approve execution, then any bug; the
 * results go to the sub-task at the end under the design approval.
 */
const u = { inputTokens: 100, outputTokens: 10 };
const tool = (
  server: string,
  name: string,
  policyClass: PolicyClass,
  result: unknown = { ok: 1 },
) =>
  [
    { server, name, description: "", inputSchema: {}, policyClass },
    { ok: true, result, artefacts: [] as string[] },
  ] as [ToolDescriptor, ToolResult];

function setup(approveExecution: boolean, decisions: ModelDecision[]) {
  const tools = new StubTools()
    .add(...tool("aqa", "test_design", "write_record"))
    .add(...tool("jira", "record_qa", "write_record"))
    .add(...tool("pw", "run_tests", "write_workspace", { passed: 1, failed: 0, green: true }));
  const skill: Skill = {
    name: "t",
    instructions: "",
    allowedTools: ["aqa.test_design", "jira.record_qa", "pw.run_tests"],
    verifier: new ScriptedVerifier([{ done: true, gaps: [] }]),
    afterApproved: (executed) =>
      executed.some((c) => c.toolName === "aqa.test_design")
        ? [{ toolName: "jira.record_qa", args: { mode: "cases" } }]
        : [],
    finalReport: () => ({ toolName: "jira.record_qa", args: { mode: "results" } }),
  };
  const config: AgentConfig = {
    ...fixtureConfig,
    budgets: { steps: 20, tokens: 100000 },
    policy: DEFAULT_POLICY,
    ...(approveExecution ? { approve_execution: true } : {}),
  };
  const approver = new ScriptedApprover([], { decision: "approved", by: "vijay", at: "t" });
  const ledger = new Ledger(mkdtempSync(join(tmpdir(), "aqa-flow-")), "run-flow");
  return {
    tools,
    approver,
    ledger,
    deps: {
      requestText: "Write tests for QA-12",
      model: new ScriptedModel({ plan: { steps: ["a"], usage: u }, decisions }),
      tools,
      gate: new TableGate(),
      approver,
      skill,
      ledger,
      config,
      workspaceDir: "/tmp/ws",
      clock: new SteppingClock(1_000_000, 10),
    },
  };
}

const design: ModelDecision = {
  calls: [{ toolName: "aqa.test_design", args: { items: [] } }],
  usage: u,
};
const run = (i: number): ModelDecision => ({
  calls: [{ toolName: "pw.run_tests", args: { i } }],
  usage: u,
});
const done: ModelDecision = { calls: [], usage: u };

describe("Jira approval flow", () => {
  it("asks for the design, then for execution once; posts cases and results under the design approval", async () => {
    const s = setup(true, [design, run(1), run(2), done]);
    await runLoop(s.deps);
    expect(s.approver.asked.map((a) => a.calls.map((c) => c.toolName))).toEqual([
      ["aqa.test_design"],
      ["pw.run_tests"],
    ]);
    expect(
      s.tools.calls.map(
        (c) => `${c.toolName}${c.args["mode"] ? `:${String(c.args["mode"])}` : ""}`,
      ),
    ).toEqual([
      "aqa.test_design",
      "jira.record_qa:cases",
      "pw.run_tests",
      "pw.run_tests",
      "jira.record_qa:results",
    ]);
    const covered = s.ledger
      .read()
      .filter(
        (e) =>
          e.kind === "policy" &&
          String((e.payload as { reason?: string }).reason).includes(
            "covered by approval apr-0001",
          ),
      );
    expect(covered).toHaveLength(2);
  });

  it("does not ask before running the suite when approve_execution is off", async () => {
    const s = setup(false, [design, run(1), done]);
    await runLoop(s.deps);
    expect(s.approver.asked.map((a) => a.calls.map((c) => c.toolName))).toEqual([
      ["aqa.test_design"],
    ]);
  });
});

describe("design stage stop rule", () => {
  // Observed on AB#1 (13 Oct): the same item sent back 50+ times for one
  // problem, never reaching the reviewer, until the budget ran out.
  const submit = (i: number): ModelDecision => ({
    calls: [{ toolName: "aqa.test_design", args: { items: [{ id: `D${i}` }] } }],
    usage: u,
  });
  const refusing = (problem: (i: number) => string) => {
    let n = 0;
    return () => `the design has problems:\n- ${problem(++n)}`;
  };

  it("stops once the same problem is sent back MAX_SAME_DESIGN_PROBLEM times running", async () => {
    const s = setup(
      false,
      Array.from({ length: 10 }, (_, i) => submit(i)),
    );
    const reason = refusing(
      (n) => `D${n % 2 ? 7 : 6}: covers bug #49, so its type must be "confirmation"`,
    );
    s.deps.skill.refuse = (c) => (c.toolName === "aqa.test_design" ? reason() : undefined);
    const r = await runLoop(s.deps);
    expect(r.status).toBe("blocked");
    expect(r.summary).toContain(`sent back ${MAX_SAME_DESIGN_PROBLEM} times running`);
    expect(r.summary).toContain("covers bug #49");
    // The design never reached the reviewer.
    expect(s.approver.asked.flatMap((a) => a.calls.map((c) => c.toolName))).not.toContain(
      "aqa.test_design",
    );
  });

  it("keeps going while the problems change", async () => {
    const s = setup(
      false,
      Array.from({ length: 8 }, (_, i) => submit(i)),
    );
    const reason = refusing((n) => `D${n}: problem number ${n}`);
    s.deps.skill.refuse = (c) => (c.toolName === "aqa.test_design" ? reason() : undefined);
    const r = await runLoop(s.deps);
    expect(r.summary).not.toContain("no progress on the test design");
  });

  it("strips the item id so a renumbered item still counts", () => {
    expect(designProblemKey("D7: covers bug #49")).toBe(designProblemKey("D6:  covers bug #49"));
    expect(designProblemKey("D1-44: x")).toBe("x");
  });
});

/**
 * Before the suite's first run a person reads the scenarios and what each test
 * checks. Saying "this check is wrong" used to end the run (the model's own
 * call) or be asked again at once with nothing changed (the runtime's call).
 * With a reason, it is now a correction: asked again after a change, not before.
 */
describe("a declined suite run", () => {
  const write = (path: string): ModelDecision => ({
    calls: [{ toolName: "fs.write_file", args: { path, content: "x" } }],
    usage: u,
  });
  const approvedBy = { decision: "approved" as const, by: "vijay", at: "t" };
  const denied = (reason?: string) => ({
    decision: "denied" as const,
    by: "vijay",
    at: "t",
    ...(reason ? { reason } : {}),
  });
  function withAnswers(
    decisions: ModelDecision[],
    answers: Array<ReturnType<typeof denied> | typeof approvedBy>,
    autoRun?: Skill["autoRun"],
  ) {
    const s = setup(true, decisions);
    s.tools.add(...tool("fs", "write_file", "write_workspace"));
    const approver = new ScriptedApprover(answers, approvedBy);
    const skill: Skill = {
      ...s.deps.skill,
      allowedTools: [...s.deps.skill.allowedTools, "fs.write_file"],
      ...(autoRun ? { autoRun } : {}),
    };
    return { ...s, approver, deps: { ...s.deps, approver, skill } };
  }
  const asked = (s: { approver: ScriptedApprover }) =>
    s.approver.asked.map((a) => a.calls.map((c) => c.toolName).join(","));
  const refusals = (s: { ledger: Ledger }) =>
    s.ledger
      .read()
      .filter((e) => e.kind === "policy")
      .map((e) => e.payload as { toolName: string; decision: string; reason: string })
      .filter((p) => p.decision === "refuse");

  it("with a reason, the run goes on and asks again only after a file has changed", async () => {
    const s = withAnswers(
      [design, run(1), run(2), write("tests/epic-1.spec.ts"), run(3), done],
      [approvedBy, denied("AC-2 must check the last price too")],
    );
    const result = await runLoop(s.deps);
    expect(result.status).toBe("done");
    // The design, the run that was declined, and the run after the change. The
    // unchanged second attempt is not put to the person.
    expect(asked(s)).toEqual(["aqa.test_design", "pw.run_tests", "pw.run_tests"]);
    const refused = refusals(s);
    expect(refused).toHaveLength(1);
    expect(refused[0]?.toolName).toBe("pw.run_tests");
    expect(refused[0]?.reason).toContain(
      'the reviewer declined to run the tests and said why: "AC-2 must check the last price too"',
    );
    expect(refused[0]?.reason).toContain("No scenario, test or page object has been written since");
    expect(s.tools.calls.filter((c) => c.toolName === "pw.run_tests")).toHaveLength(1);
  });

  it("a scenario rewritten in the feature file is a change too", async () => {
    const s = withAnswers(
      [design, run(1), write("features/epic-1.feature"), run(2), done],
      [approvedBy, denied("the scenario should say 'cheapest', not 'first'")],
    );
    expect((await runLoop(s.deps)).status).toBe("done");
    expect(asked(s)).toEqual(["aqa.test_design", "pw.run_tests", "pw.run_tests"]);
    expect(refusals(s)).toHaveLength(0);
  });

  it("with no reason, the run ends as it did: there is nothing to change", async () => {
    const s = withAnswers([design, run(1), run(2), done], [approvedBy, denied()]);
    const result = await runLoop(s.deps);
    expect(result.status).toBe("blocked");
    expect(result.summary).toBe("approval apr-0002 denied by reviewer");
    expect(s.tools.calls.filter((c) => c.toolName === "pw.run_tests")).toHaveLength(0);
  });

  it("a third denial ends the run", async () => {
    const s = withAnswers(
      [
        design,
        run(1),
        write("tests/epic-1.spec.ts"),
        run(2),
        write("tests/epic-1.spec.ts"),
        run(3),
        done,
      ],
      [approvedBy, denied("wrong check"), denied("still wrong"), denied("no")],
    );
    const result = await runLoop(s.deps);
    expect(result.status).toBe("blocked");
    expect(result.summary).toContain("running the tests was denied 3 times (last reason: no)");
    expect(s.tools.calls.filter((c) => c.toolName === "pw.run_tests")).toHaveLength(0);
  });

  it("the runtime's own run is not put again until a file has changed", async () => {
    // The runtime runs the suite itself until it has run once, as `autoRun` does.
    const autoRun: Skill["autoRun"] = (events) =>
      events.some(
        (e) => e.kind === "call" && (e.payload as { toolName?: string }).toolName === "run_tests",
      )
        ? undefined
        : {
            toolName: "pw.run_tests",
            args: { spec: "tests/epic-1.spec.ts" },
            why: "nothing has run yet",
          };
    const s = withAnswers(
      [done, write("pages/home.page.ts"), done],
      [denied("AC-1 checks nothing about the price")],
      autoRun,
    );
    const verifier = new ScriptedVerifier([
      { done: false, gaps: [{ code: "x", message: "not yet" }] },
      { done: true, gaps: [] },
    ]);
    const result = await runLoop({ ...s.deps, skill: { ...s.deps.skill, verifier } });
    // Asked once, declined; one turn with nothing written and no second question;
    // then the page object changes and the question comes back.
    // (The run's closing report is asked about too; this test has no design approval to cover it.)
    expect(asked(s).filter((a) => a === "pw.run_tests")).toHaveLength(2);
    expect(s.tools.calls.map((c) => c.toolName)).toContain("pw.run_tests");
    expect(result.status).toBe("done");
  });

  it("the runtime's own run, declined with no reason, ends the run", async () => {
    const autoRun: Skill["autoRun"] = () => ({
      toolName: "pw.run_tests",
      args: { spec: "tests/epic-1.spec.ts" },
      why: "nothing has run yet",
    });
    const s = withAnswers([done], [denied()], autoRun);
    const result = await runLoop(s.deps);
    expect(result.status).toBe("blocked");
    expect(result.summary).toBe("approval apr-0001 denied by reviewer");
    expect(asked(s).filter((a) => a === "pw.run_tests")).toHaveLength(1);
  });
});
