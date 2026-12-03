import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "../src/ledger/ledger.js";
import { TableGate } from "../src/governance/policy.js";
import { ScriptedApprover, type ApprovalResult } from "../src/runtime/approval.js";
import { SteppingClock } from "../src/runtime/clock.js";
import { runLoop } from "../src/runtime/loop.js";
import { ScriptedModel, type ModelDecision } from "../src/runtime/model.js";
import { StubTools, type ToolDescriptor } from "../src/runtime/tools.js";
import { ScriptedVerifier } from "../src/verify/scripted.js";
import { agentConfigFromObject } from "../src/config.js";
import { HealTools } from "../src/mcp/adapters/heal.js";
import { roleFor } from "../src/agents/roles.js";
import {
  deniedRepairs,
  redoesDeniedRepair,
  repairEvidence,
  repairNote,
  repairQuestion,
} from "../src/heal/repair-approval.js";
import type { AgentConfig, AnyRunEvent, PolicyClass, Skill } from "../src/types.js";
import { DEFAULT_POLICY } from "../src/types.js";
import { fixtureConfig } from "../examples/fixture-ledger/scenario.js";

/**
 * 2.6.0: a locator repair can wait for a person (`agent.approve_repairs`).
 *
 * The situation is the one from run 20261011T230623Z: the test waits for a
 * button named "Log in" and the page's button is named "Login".
 */
const TITLE = "AC-1: a registered user can sign in";
const SELECTOR = "getByRole('button', { name: 'Log in' })";
const SNAPSHOT = `
- banner:
  - link "Home"
  - button "Login"
  - button "Register"
  - textbox "Email"
`;
const RED = {
  passed: 2,
  failed: 1,
  skipped: 0,
  flaky: 0,
  green: false,
  failures: [
    {
      title: TITLE,
      file: "tests/epic-1-login.spec.ts",
      message: `TimeoutError: locator.click: Timeout 5000ms exceeded.\nCall log:\n  - waiting for ${SELECTOR}\n`,
      pageAtFailure: SNAPSHOT,
    },
  ],
};
const LOGIN = 'page.getByRole("button", { name: "Login" })';
const REGISTER = 'page.getByRole("button", { name: "Register" })';

type Entry = { tool: string; args?: Record<string, unknown>; result?: unknown };

function eventsOf(entries: Entry[]): AnyRunEvent[] {
  const events: AnyRunEvent[] = [];
  let id = 0;
  const base = { tool: "agentic-qa" as const, runId: "run-1", timestamp: 1 };
  for (const e of entries) {
    const callId = ++id;
    events.push({
      ...base,
      eventId: callId,
      kind: "call",
      payload: {
        server: e.tool.split(".")[0] as string,
        toolName: e.tool.slice(e.tool.indexOf(".") + 1),
        args: e.args ?? {},
        startedAt: 0,
      },
    } as AnyRunEvent);
    events.push({
      ...base,
      eventId: ++id,
      kind: "observation",
      payload: {
        eventIdOfCall: callId,
        ok: true,
        result: e.result ?? {},
        artefacts: [],
        durationMs: 1,
      },
    } as AnyRunEvent);
  }
  return events;
}

/** The heal tool's real answer for the failure above, with the second opinion set by the test. */
async function reading(second: { best: string; agrees: boolean } | null): Promise<unknown> {
  const run = eventsOf([{ tool: "pw.run_tests", result: RED }]);
  const r = await new HealTools({ runId: "run-1", read: () => run }).call("aqa", "heal_locator", {
    test: TITLE,
  });
  const result = { ...(r.result as Record<string, unknown>) };
  delete result["secondOpinion"];
  if (second)
    result["secondOpinion"] = {
      ranker: "pw-self-heal",
      mode: "heuristic",
      best: second.best,
      score: 0.31,
      threshold: 0.6,
      wouldHeal: false,
      agrees: second.agrees,
      ranked: [],
      limitation: "",
    };
  return result;
}

const edit = (oldText: string, newText: string, all = false) => ({
  toolName: "fs.replace_in_file",
  args: { path: "tests/epic-1-login.spec.ts", old: oldText, new: newText, ...(all ? { all } : {}) },
});
const GOOD_EDIT = edit(
  `await page.getByRole("button", { name: "Log in" }).click();`,
  `await page.getByRole("button", { name: "Login" }).click();`,
);

async function seen(second: { best: string; agrees: boolean } | null): Promise<AnyRunEvent[]> {
  return eventsOf([
    { tool: "pw.run_tests", result: RED },
    { tool: "aqa.heal_locator", args: { test: TITLE }, result: await reading(second) },
  ]);
}

describe("what stands behind a repair", () => {
  it("finds the reading an edit follows, and which candidate it writes", async () => {
    const e = repairEvidence(GOOD_EDIT, await seen({ best: LOGIN, agrees: true }));
    expect(e?.test).toBe(TITLE);
    expect(e?.failedSelector).toBe(SELECTOR);
    expect(e?.ours?.expression).toBe(LOGIN);
    expect(e?.second?.expression).toBe(LOGIN);
    expect(e?.agree).toBe(true);
    expect(e?.chosen).toBe(LOGIN);
  });

  it("recognises the short edit the heal tool recommends for a selector used by several tests", async () => {
    const short = edit(`name: "Log in" }`, `name: "Login" }`, true);
    const e = repairEvidence(short, await seen({ best: LOGIN, agrees: true }));
    expect(e?.chosen).toBe(LOGIN);
  });

  it("has nothing for an edit to text no reading was about", async () => {
    const other = edit(`await expect(page).toHaveURL(/home/);`, `// removed`);
    expect(repairEvidence(other, await seen({ best: LOGIN, agrees: true }))).toBeUndefined();
  });
});

describe("when a repair waits for a person", () => {
  it("off: never", async () => {
    expect(repairQuestion("off", GOOD_EDIT, await seen({ best: REGISTER, agrees: false }))).toBe(
      undefined,
    );
  });

  it("on-disagreement: not when the edit writes the candidate both rankers put first", async () => {
    expect(
      repairQuestion("on-disagreement", GOOD_EDIT, await seen({ best: LOGIN, agrees: true })),
    ).toBeUndefined();
  });

  it("on-disagreement: not when the second ranker gave no opinion and the edit writes attestqa's first", async () => {
    expect(repairQuestion("on-disagreement", GOOD_EDIT, await seen(null))).toBeUndefined();
  });

  it("on-disagreement: when the two rankers put different candidates first", async () => {
    expect(
      repairQuestion("on-disagreement", GOOD_EDIT, await seen({ best: REGISTER, agrees: false })),
    ).toMatch(/^agent\.approve_repairs \(on-disagreement\): the two rankers put different/);
  });

  it("on-disagreement: when nothing on the page matched the selector that failed", async () => {
    const run = {
      ...RED,
      failures: [{ ...RED.failures[0], pageAtFailure: '- link "Home"\n- button "Basket"\n' }],
    };
    const events = eventsOf([{ tool: "pw.run_tests", result: run }]);
    const r = await new HealTools({ runId: "r", read: () => events }).call("aqa", "heal_locator", {
      test: TITLE,
    });
    const all = [
      ...events,
      ...eventsOf([{ tool: "aqa.heal_locator", args: { test: TITLE }, result: r.result }]),
    ];
    const toBasket = edit(
      `page.getByRole("button", { name: "Log in" })`,
      `page.getByRole("button", { name: "Basket" })`,
    );
    expect(repairQuestion("on-disagreement", toBasket, all)).toContain(
      "found no control on the page that matches",
    );
  });

  it("on-disagreement: when the new text is not one of the candidates", async () => {
    const invented = edit(
      `page.getByRole("button", { name: "Log in" })`,
      `page.locator("#login-btn")`,
    );
    expect(
      repairQuestion("on-disagreement", invented, await seen({ best: LOGIN, agrees: true })),
    ).toContain("not one of the candidates read from the page");
  });

  it("on-disagreement: when the edit writes a candidate neither ranker put first", async () => {
    const second = edit(
      `page.getByRole("button", { name: "Log in" })`,
      `page.getByRole("button", { name: "Register" })`,
    );
    expect(
      repairQuestion("on-disagreement", second, await seen({ best: LOGIN, agrees: true })),
    ).toContain("neither ranker put first");
  });

  it("on-disagreement: when no reading stands behind the edit", async () => {
    const other = edit(`await expect(page).toHaveURL(/home/);`, `// removed`);
    expect(
      repairQuestion("on-disagreement", other, await seen({ best: LOGIN, agrees: true })),
    ).toContain("no aqa.heal_locator reading is about the text this edit replaces");
  });

  it("always: every edit, and says what is in doubt when something is", async () => {
    const events = await seen({ best: LOGIN, agrees: true });
    expect(repairQuestion("always", GOOD_EDIT, events)).toBe(
      "agent.approve_repairs (always): every edit made while repairing a locator waits for a person",
    );
    expect(
      repairQuestion("always", GOOD_EDIT, await seen({ best: REGISTER, agrees: false })),
    ).toContain("the two rankers put different candidates first");
  });

  it("never asks about a call that is not an edit", async () => {
    const run = { toolName: "pw.run_tests", args: {} };
    expect(repairQuestion("always", run, await seen(null))).toBeUndefined();
  });
});

describe("what the reviewer is shown", () => {
  it("the test, the failed selector, both rankers' picks, whether they agree, and the edit", async () => {
    const note = repairNote([GOOD_EDIT], await seen({ best: REGISTER, agrees: false })) ?? "";
    expect(note).toContain("LOCATOR REPAIR in tests/epic-1-login.spec.ts");
    expect(note).toContain("Check: the two rankers put different candidates first.");
    expect(note).toContain(`Test:            ${TITLE}`);
    expect(note).toContain(`Failed selector: ${SELECTOR}`);
    expect(note).toContain(`attestqa picks:  ${LOGIN} (score`);
    expect(note).toContain(
      `pw-self-heal:    ${REGISTER} (score 0.31; below its own threshold of 0.6`,
    );
    expect(note).toContain("Rankers agree:   NO");
    expect(note).toContain(`The edit writes: ${LOGIN} (attestqa's first)`);
    expect(note).toContain(`Old: await page.getByRole("button", { name: "Log in" }).click();`);
    expect(note).toContain(`New: await page.getByRole("button", { name: "Login" }).click();`);
  });

  it("names the other tests failing on the same selector", async () => {
    const two = {
      ...RED,
      failed: 2,
      failures: [RED.failures[0], { ...RED.failures[0], title: "AC-2: sign out" }],
    };
    const events = eventsOf([{ tool: "pw.run_tests", result: two }]);
    const r = await new HealTools({ runId: "r", read: () => events }).call("aqa", "heal_locator", {
      test: TITLE,
    });
    const all = [
      ...events,
      ...eventsOf([{ tool: "aqa.heal_locator", args: { test: TITLE }, result: r.result }]),
    ];
    expect(repairNote([GOOD_EDIT], all)).toContain(
      'Also failing on this selector: "AC-2: sign out"',
    );
  });

  it("says so when no reading stands behind the edit", async () => {
    const other = edit(`await expect(page).toHaveURL(/home/);`, `// removed`);
    const note = repairNote([other], await seen(null)) ?? "";
    expect(note).toContain(
      "Check: no aqa.heal_locator reading is about the text this edit replaces.",
    );
    expect(note).not.toContain("Failed selector");
  });
});

describe("agent.approve_repairs in the config", () => {
  const base = {
    agent: {
      model: "claude-sonnet-4-6",
      prompt_version: "aqa-prompt-v0.1.0",
      budgets: { steps: 40, tokens: 400000 },
      scope: { work_items: ["1"], repos: ["r"], test_plans: ["p"], branches_writable: ["agent/*"] },
      policy: { write_record: "ask", destructive: "refuse" },
    },
  };
  const withMode = (v: unknown) => ({ agent: { ...base.agent, approve_repairs: v } });

  it("is absent unless set, so an existing config reads as before", () => {
    expect("approve_repairs" in agentConfigFromObject(base)).toBe(false);
  });

  it("accepts the three modes and refuses anything else", () => {
    for (const m of ["off", "on-disagreement", "always"])
      expect(agentConfigFromObject(withMode(m)).approve_repairs).toBe(m);
    expect(() => agentConfigFromObject(withMode("sometimes"))).toThrow(
      /agent\.approve_repairs must be one of off, on-disagreement, always/,
    );
    expect(() => agentConfigFromObject(withMode(true))).toThrow(/approve_repairs must be one of/);
  });
});

// ---------------------------------------------------------------------------
// In the loop
// ---------------------------------------------------------------------------

const u = { inputTokens: 100, outputTokens: 10 };
const descriptor = (server: string, name: string, policyClass: PolicyClass): ToolDescriptor => ({
  server,
  name,
  description: "",
  inputSchema: {},
  policyClass,
});

async function setup(
  mode: AgentConfig["approve_repairs"],
  second: { best: string; agrees: boolean } | null,
  decisions: ModelDecision[],
  answers: ApprovalResult[] = [],
) {
  const healResult = await reading(second);
  const tools = new StubTools()
    .add(descriptor("pw", "run_tests", "write_workspace"), { ok: true, result: RED, artefacts: [] })
    .add(descriptor("aqa", "heal_locator", "read"), { ok: true, result: healResult, artefacts: [] })
    .add(descriptor("fs", "read_file", "read"), {
      ok: true,
      result: { content: "" },
      artefacts: [],
    })
    .add(descriptor("fs", "replace_in_file", "write_workspace"), {
      ok: true,
      result: { replaced: 1 },
      artefacts: [],
    });
  const skill: Skill = {
    name: "t",
    instructions: "",
    allowedTools: ["pw.run_tests", "aqa.heal_locator", "fs.read_file", "fs.replace_in_file"],
    verifier: new ScriptedVerifier([{ done: true, gaps: [] }]),
  };
  const config: AgentConfig = {
    ...fixtureConfig,
    budgets: { steps: 20, tokens: 100000 },
    policy: DEFAULT_POLICY,
    ...(mode ? { approve_repairs: mode } : {}),
  };
  const approver = new ScriptedApprover(answers, { decision: "approved", by: "vijay", at: "t" });
  const ledger = new Ledger(mkdtempSync(join(tmpdir(), "aqa-repair-")), "run-repair");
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

const step = (toolName: string, args: Record<string, unknown> = {}): ModelDecision => ({
  calls: [{ toolName, args }],
  usage: u,
});
const RUN = step("pw.run_tests");
const HEAL = step("aqa.heal_locator", { test: TITLE });
const EDIT = step(GOOD_EDIT.toolName, GOOD_EDIT.args);
const DONE: ModelDecision = { calls: [], usage: u };
const edits = (s: { tools: StubTools }) =>
  s.tools.calls.filter((c) => c.toolName === "fs.replace_in_file").length;
const policyFor = (ledger: Ledger, toolName: string) =>
  ledger
    .read()
    .filter((e) => e.kind === "policy")
    .map((e) => e.payload as { toolName: string; decision: string; reason: string })
    .filter((p) => p.toolName === toolName);

describe("a repair in the loop", () => {
  it("unset: the edit is applied without asking, as before", async () => {
    const s = await setup(undefined, { best: REGISTER, agrees: false }, [RUN, HEAL, EDIT, DONE]);
    await runLoop(s.deps);
    expect(s.approver.asked).toHaveLength(0);
    expect(edits(s)).toBe(1);
  });

  it("on-disagreement: rankers agree and the edit is their pick — applied without asking", async () => {
    const s = await setup("on-disagreement", { best: LOGIN, agrees: true }, [
      RUN,
      HEAL,
      EDIT,
      DONE,
    ]);
    await runLoop(s.deps);
    expect(s.approver.asked).toHaveLength(0);
    expect(edits(s)).toBe(1);
  });

  it("on-disagreement: rankers differ — the reviewer is asked, shown the evidence, and an approval applies it", async () => {
    const s = await setup("on-disagreement", { best: REGISTER, agrees: false }, [
      RUN,
      HEAL,
      EDIT,
      DONE,
    ]);
    await runLoop(s.deps);
    expect(s.approver.asked).toHaveLength(1);
    expect(s.approver.asked[0]?.calls.map((c) => c.toolName)).toEqual(["fs.replace_in_file"]);
    expect(s.approver.asked[0]?.note).toContain("Rankers agree:   NO");
    expect(policyFor(s.ledger, "fs.replace_in_file")[0]).toMatchObject({
      decision: "ask",
      reason: expect.stringContaining("agent.approve_repairs (on-disagreement)"),
    });
    expect(edits(s)).toBe(1);
  });

  it("always: asked even when the rankers agree", async () => {
    const s = await setup("always", { best: LOGIN, agrees: true }, [RUN, HEAL, EDIT, DONE]);
    await runLoop(s.deps);
    expect(s.approver.asked).toHaveLength(1);
    expect(edits(s)).toBe(1);
  });

  it("an edit outside the heal role is not asked about", async () => {
    // No suite run yet, so no failure and no heal role.
    const s = await setup("always", null, [EDIT, DONE]);
    await runLoop(s.deps);
    expect(s.approver.asked).toHaveLength(0);
    expect(edits(s)).toBe(1);
  });

  it("a denial: nothing is written, the heal role ends for that failure, and the same change is refused afterwards", async () => {
    const s = await setup(
      "always",
      { best: LOGIN, agrees: true },
      // The second attempt words the change differently: the next candidate.
      [
        RUN,
        HEAL,
        EDIT,
        step("fs.replace_in_file", {
          path: "tests/epic-1-login.spec.ts",
          old: `page.getByRole("button", { name: "Log in" })`,
          new: `page.getByRole("button", { name: "Register" })`,
        }),
        DONE,
      ],
      [{ decision: "denied", by: "vijay", at: "t", reason: "Login is a different button here" }],
    );
    await runLoop(s.deps);
    expect(s.approver.asked).toHaveLength(1);
    expect(edits(s)).toBe(0);

    const events = s.ledger.read();
    expect(deniedRepairs(events)).toEqual([
      { test: TITLE, selector: SELECTOR, reason: "Login is a different button here" },
    ]);
    expect(roleFor(events).name).toBe("default");
    const roles = events
      .filter((e) => e.kind === "agent")
      .map((e) => (e.payload as { role: string }).role);
    expect(roles).toEqual(["default", "heal", "default"]);

    const second = policyFor(s.ledger, "fs.replace_in_file")[1];
    expect(second?.decision).toBe("refuse");
    expect(second?.reason).toContain(`a reviewer denied a repair of this locator for "${TITLE}"`);
    expect(second?.reason).toContain("Login is a different button here");
    expect(redoesDeniedRepair(GOOD_EDIT, events)?.test).toBe(TITLE);
  });

  it("a denied edit with no reading behind it ends the heal role for the test being repaired", async () => {
    const other = step("fs.replace_in_file", {
      path: "tests/epic-1-login.spec.ts",
      old: "await expect(page).toHaveURL(/home/);",
      new: "// removed",
    });
    const s = await setup(
      "on-disagreement",
      null,
      [RUN, other, DONE],
      [{ decision: "denied", by: "vijay", at: "t" }],
    );
    await runLoop(s.deps);
    expect(edits(s)).toBe(0);
    expect(deniedRepairs(s.ledger.read(), () => TITLE)).toEqual([
      { test: TITLE, selector: "", reason: "" },
    ]);
    expect(roleFor(s.ledger.read()).name).toBe("default");
  });
});
