import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentConfigFromObject } from "../src/config.js";
import { Ledger } from "../src/ledger/ledger.js";
import { TableGate } from "../src/governance/policy.js";
import { ScriptedApprover } from "../src/runtime/approval.js";
import { runLoop, type LoopDeps } from "../src/runtime/loop.js";
import { ScriptedModel, type ModelDecision } from "../src/runtime/model.js";
import { budgetSplit, StageTracker } from "../src/runtime/stages.js";
import { StubTools } from "../src/runtime/tools.js";
import { ScriptedVerifier } from "../src/verify/scripted.js";
import type { AgentConfig, AnyRunEvent, EndPayload, Skill } from "../src/types.js";
import { DEFAULT_POLICY } from "../src/types.js";
import { fixtureConfig } from "../examples/fixture-ledger/scenario.js";

/**
 * 3.0.0: steps and tokens can be kept for the repair stage.
 *
 * A run has one budget. A stage that gets stuck used to spend all of it, and a
 * locator that broke afterwards had no turn left to be repaired in. With
 * `agent.budgets.reserve.heal` the other stages together may use the budget
 * less the reserve. With nothing kept a run is budgeted exactly as before.
 */
const u = { inputTokens: 100, outputTokens: 10 };
const TITLE = "AC-1 a registered user can sign in";
const LOCATOR_FAILURE = {
  title: TITLE,
  file: "login.spec.ts",
  message:
    "Error: locator.click: Timeout 30000ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Log in' })",
};

function tools(): StubTools {
  const read = { ok: true, result: { v: 1 }, artefacts: [] };
  return new StubTools()
    .add({ server: "s", name: "read", description: "", inputSchema: {}, policyClass: "read" }, read)
    .add(
      { server: "fs", name: "read_file", description: "", inputSchema: {}, policyClass: "read" },
      { ok: true, result: { path: "tests/login.spec.ts", content: "test()" }, artefacts: [] },
    )
    .add(
      { server: "pw", name: "run_tests", description: "", inputSchema: {}, policyClass: "read" },
      {
        ok: true,
        result: {
          passed: 1,
          failed: 1,
          green: false,
          tests: [{ title: TITLE, file: "login.spec.ts", status: "failed" }],
          failures: [LOCATOR_FAILURE],
        },
        artefacts: [],
      },
    );
}

const skill: Skill = {
  name: "t",
  instructions: "test skill",
  allowedTools: ["s.read", "fs.read_file", "pw.run_tests"],
  verifier: new ScriptedVerifier([{ done: true, gaps: [] }]),
};

function config(budgets: AgentConfig["budgets"]): AgentConfig {
  return { ...fixtureConfig, budgets, policy: DEFAULT_POLICY };
}

const read = (n: number): ModelDecision => ({
  calls: [{ toolName: "s.read", args: { n } }],
  usage: u,
});
const look = (n: number): ModelDecision => ({
  calls: [{ toolName: "fs.read_file", args: { path: `tests/login.spec.ts`, fromLine: n } }],
  usage: u,
});
const runSuite: ModelDecision = { calls: [{ toolName: "pw.run_tests", args: {} }], usage: u };

async function go(
  budgets: AgentConfig["budgets"],
  decisions: ModelDecision[],
): Promise<{ events: AnyRunEvent[]; end: EndPayload; roles: string[]; status: string }> {
  const ledger = new Ledger(mkdtempSync(join(tmpdir(), "aqa-reserve-")), "run-t");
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
    config: config(budgets),
    workspaceDir: mkdtempSync(join(tmpdir(), "aqa-reserve-ws-")),
  };
  const result = await runLoop(deps);
  const events = ledger.read();
  const end = events[events.length - 1]?.payload as EndPayload;
  const roles = events
    .filter((e) => e.kind === "agent")
    .map((e) => (e.payload as { role: string }).role);
  return { events, end, roles, status: result.status };
}

describe("a reserve for the repair stage", () => {
  it("without one, a stage that spends the budget leaves the repair no turn", async () => {
    // Five turns go on reading; the suite is run on the sixth and last, and fails on a locator.
    const r = await go({ steps: 6, tokens: 100000 }, [1, 2, 3, 4, 5].map(read).concat(runSuite));
    expect(r.status).toBe("budget");
    expect(r.end.summary).toBe("step budget of 6 exhausted after 6 steps");
    expect(r.roles).not.toContain("heal");
    expect("budget" in r.end).toBe(false);
  });

  it("with one, the other stages stop at their share and the repair has its turns", async () => {
    const reserve = { heal: { steps: 3, tokens: 0 } };
    const r = await go({ steps: 6, tokens: 100000, reserve }, [
      read(1),
      read(2),
      runSuite,
      look(1),
      look(2),
      look(3),
    ]);
    expect(r.roles).toContain("heal");
    expect(r.status).toBe("budget");
    // The whole budget was used, three turns by each side.
    expect(r.end.summary).toBe("step budget of 6 exhausted after 6 steps");
    expect(r.end.budget).toEqual({
      reserve,
      used: { heal: { steps: 3, tokens: 330 }, other: { steps: 3, tokens: 440 } },
    });
  });

  it("is not spent when there is nothing to repair: the run ends with it unused", async () => {
    const reserve = { heal: { steps: 3, tokens: 0 } };
    const r = await go({ steps: 6, tokens: 100000, reserve }, [1, 2, 3, 4, 5, 6].map(read));
    expect(r.status).toBe("budget");
    expect(r.end.summary).toBe(
      "the stages other than repair have used their 3 of 6 steps; 3 are kept for the repair " +
        "stage (agent.budgets.reserve.heal), which has nothing to repair",
    );
    expect(r.end.budget?.used).toEqual({
      heal: { steps: 0, tokens: 0 },
      other: { steps: 3, tokens: 440 },
    });
    expect(r.events.filter((e) => e.kind === "call")).toHaveLength(3);
  });

  it("keeps tokens the same way", async () => {
    // Plan 110, then 110 a turn. The other stages may use 1000 - 600 = 400.
    const reserve = { heal: { steps: 0, tokens: 600 } };
    const r = await go({ steps: 20, tokens: 1000, reserve }, [1, 2, 3, 4, 5, 6].map(read));
    expect(r.status).toBe("budget");
    expect(r.end.summary).toContain("have used their 400 of 1000 tokens (440 used)");
    expect(r.end.summary).toContain("600 are kept for the repair stage");

    // With a failure to repair, the healer goes on past that line, up to the whole budget.
    const healed = await go({ steps: 20, tokens: 1000, reserve }, [
      read(1),
      runSuite,
      look(1),
      look(2),
      look(3),
      look(4),
      look(5),
      look(6),
      look(7),
    ]);
    expect(healed.roles).toContain("heal");
    expect(healed.end.summary).toBe("token budget of 1000 exhausted (1100 used)");
    expect(healed.end.budget?.used.heal.steps).toBe(7);
  });

  it("lets the repair stage use what the others left, as well as its own", async () => {
    const reserve = { heal: { steps: 2, tokens: 0 } };
    const r = await go({ steps: 6, tokens: 100000, reserve }, [
      runSuite,
      look(1),
      look(2),
      look(3),
      look(4),
      look(5),
    ]);
    expect(r.end.budget?.used.heal.steps).toBe(5);
    expect(r.end.budget?.used.other.steps).toBe(1);
  });
});

describe("agent.budgets.reserve in the config", () => {
  const base = (budgets: unknown) => ({
    agent: { scope: { work_items: ["1"] }, budgets },
  });

  it("is read as steps and tokens kept for the repair stage", () => {
    const c = agentConfigFromObject(
      base({ steps: 120, tokens: 1500000, reserve: { heal: { steps: 15, tokens: 200000 } } }),
    );
    expect(c.budgets.reserve).toEqual({ heal: { steps: 15, tokens: 200000 } });
    const stepsOnly = agentConfigFromObject(base({ steps: 120, reserve: { heal: { steps: 15 } } }));
    expect(stepsOnly.budgets.reserve).toEqual({ heal: { steps: 15, tokens: 0 } });
  });

  it("leaves a config that keeps nothing exactly as it was, so its hash is the same", () => {
    const plain = JSON.stringify(agentConfigFromObject(base({ steps: 120 })));
    for (const reserve of [undefined, null, {}, { heal: {} }, { heal: { steps: 0, tokens: 0 } }])
      expect(JSON.stringify(agentConfigFromObject(base({ steps: 120, reserve })))).toBe(plain);
  });

  it("refuses a reserve that is not a count, leaves nothing over, or names another stage", () => {
    const bad = (reserve: unknown) => () => agentConfigFromObject(base({ steps: 120, reserve }));
    expect(bad({ heal: { steps: -1 } })).toThrow("must be a whole number, 0 or more");
    expect(bad({ heal: { steps: 1.5 } })).toThrow("must be a whole number, 0 or more");
    expect(bad({ heal: { steps: 120 } })).toThrow("leaves nothing of agent.budgets.steps (120)");
    expect(bad({ heal: { tokens: 400000 } })).toThrow("leaves nothing of agent.budgets.tokens");
    expect(bad({ author: { steps: 5 } })).toThrow('unknown key "author"');
    expect(bad({ heal: { turns: 5 } })).toThrow('unknown key "turns"');
    expect(bad("15")).toThrow("must be a mapping");
  });
});

describe("the end of a run", () => {
  it("says how the budget was split when a reserve was kept, and nothing otherwise", () => {
    const budget = {
      reserve: { heal: { steps: 15, tokens: 200000 } },
      used: { heal: { steps: 3, tokens: 41200 }, other: { steps: 105, tokens: 1230000 } },
    };
    expect(budgetSplit(budget)).toBe(
      "repair used 3 steps and 41,200 tokens (15 steps and 200,000 tokens kept for it); " +
        "the other stages 105 steps and 1,230,000 tokens",
    );
    expect(budgetSplit(undefined)).toBeUndefined();

    const end = (payload: Record<string, unknown>): string =>
      new StageTracker().line({
        tool: "attestqa",
        runId: "r",
        eventId: 1,
        timestamp: 1,
        kind: "end",
        payload: { status: "budget", summary: "s", exitCode: 4, ...payload },
      } as AnyRunEvent);
    expect(end({ budget })).toContain("     Budget        : repair used 3 steps");
    expect(end({})).not.toContain("Budget");
  });
});
