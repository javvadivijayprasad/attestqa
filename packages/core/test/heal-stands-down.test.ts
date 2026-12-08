import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { roleFor } from "../src/agents/roles.js";
import { Ledger } from "../src/ledger/ledger.js";
import { TableGate } from "../src/governance/policy.js";
import { ScriptedApprover } from "../src/runtime/approval.js";
import { runLoop, type LoopDeps } from "../src/runtime/loop.js";
import { ScriptedModel, type ModelDecision } from "../src/runtime/model.js";
import { StubTools } from "../src/runtime/tools.js";
import { ScriptedVerifier } from "../src/verify/scripted.js";
import type { AnyRunEvent, Skill } from "../src/types.js";
import { DEFAULT_POLICY } from "../src/types.js";
import { fixtureConfig } from "../examples/fixture-ledger/scenario.js";

/**
 * The healer ending its turn is not the run ending (3.1.0).
 *
 * Run 20261208T011241Z-2add5708 (story 217): held in the heal role for a test
 * whose locator matched six elements, the model answered "No further
 * locator-healing action is appropriate". That reply was taken as the run's
 * last word, the verifier's one retry went on it, and the test, which the
 * run's own agent could have corrected, was left: the run ended blocked.
 */
const u = { inputTokens: 100, outputTokens: 10 };
const TITLE = "AC-3 Back to products returns the customer to the product list";
const FAILURE = {
  title: TITLE,
  file: "epic-106-product-list.spec.ts",
  message:
    "Error: locator.click: Timeout 30000ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Back' })",
};

function tools(): StubTools {
  return new StubTools()
    .add(
      { server: "s", name: "read", description: "", inputSchema: {}, policyClass: "read" },
      { ok: true, result: { v: 1 }, artefacts: [] },
    )
    .add(
      { server: "pw", name: "run_tests", description: "", inputSchema: {}, policyClass: "read" },
      {
        ok: true,
        result: {
          passed: 1,
          failed: 1,
          green: false,
          tests: [{ title: TITLE, file: FAILURE.file, status: "failed" }],
          failures: [FAILURE],
        },
        artefacts: [],
      },
    );
}

const runSuite: ModelDecision = { calls: [{ toolName: "pw.run_tests", args: {} }], usage: u };
const nothing = (note: string): ModelDecision => ({ calls: [], usage: u, note });
// Not one of the healer's tools: only the run's own agent can call it.
const ownWork: ModelDecision = { calls: [{ toolName: "s.read", args: { n: 1 } }], usage: u };

async function go(decisions: ModelDecision[]): Promise<{ events: AnyRunEvent[]; status: string }> {
  const ledger = new Ledger(mkdtempSync(join(tmpdir(), "aqa-standdown-")), "run-t");
  const skill: Skill = {
    name: "t",
    instructions: "test skill",
    allowedTools: ["s.read", "pw.run_tests"],
    verifier: new ScriptedVerifier([{ done: true, gaps: [] }]),
  };
  const deps: LoopDeps = {
    requestText: "do the thing",
    model: new ScriptedModel({ plan: { steps: ["a"], usage: u }, decisions }),
    tools: tools(),
    gate: new TableGate(),
    approver: new ScriptedApprover([], {
      decision: "approved",
      by: "tester",
      at: "2026-01-01T00:00:00Z",
    }),
    skill,
    ledger,
    config: { ...fixtureConfig, budgets: { steps: 10, tokens: 100000 }, policy: DEFAULT_POLICY },
    workspaceDir: mkdtempSync(join(tmpdir(), "aqa-standdown-ws-")),
  };
  const result = await runLoop(deps);
  return { events: ledger.read(), status: result.status };
}

describe("the healer has nothing to propose", () => {
  it("the test goes back to the run's own agent, and the verifier is asked only when that agent ends", async () => {
    const r = await go([
      runSuite,
      nothing("No further locator-healing action is appropriate."),
      ownWork,
      nothing("done"),
    ]);
    const agents = r.events
      .filter((e) => e.kind === "agent")
      .map((e) => e.payload as { role: string; stoodDown?: string; because: string });
    expect(agents.map((a) => (a.stoodDown ? "stood down" : a.role))).toEqual([
      "default",
      "heal",
      "stood down",
      "default",
    ]);
    expect(agents[2]).toMatchObject({
      stoodDown: TITLE,
      because: `the repair step proposed no change for "${TITLE}"`,
    });
    // The run's own agent had its turn: a tool the healer does not have was called.
    const called = r.events
      .filter((e) => e.kind === "call")
      .map((e) => (e.payload as { toolName: string }).toolName);
    expect(called).toEqual(["run_tests", "read"]);
    expect(r.events.filter((e) => e.kind === "verify")).toHaveLength(1);
    expect(r.status).toBe("done");
  });

  it("that test is not the healer's again in the run, though it still fails the same way", async () => {
    const r = await go([
      runSuite,
      nothing("no locator to change"),
      runSuite,
      ownWork,
      nothing("done"),
    ]);
    expect(roleFor(r.events).name).toBe("default");
    expect(
      r.events.filter((e) => e.kind === "agent").map((e) => (e.payload as { role: string }).role),
    ).toEqual(["default", "heal", "heal", "default"]);
  });
});
