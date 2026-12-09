import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  STAGE_ROLES,
  briefParts,
  stageFor,
  stageInstructions,
  stageTools,
  type StageRole,
} from "../src/agents/stages.js";
import { roleFor } from "../src/agents/roles.js";
import { agentConfigFromObject } from "../src/config.js";
import { Ledger, parseLedger, sha256 } from "../src/ledger/ledger.js";
import { TableGate } from "../src/governance/policy.js";
import { ScriptedApprover } from "../src/runtime/approval.js";
import { runLoop, type LoopDeps } from "../src/runtime/loop.js";
import { ScriptedModel, type ModelDecision } from "../src/runtime/model.js";
import { agentSplit, StageTracker } from "../src/runtime/stages.js";
import { StubTools } from "../src/runtime/tools.js";
import { storyToTestsSkill } from "../src/skills/story-to-tests.js";
import { ScriptedVerifier } from "../src/verify/scripted.js";
import type { AgentConfig, AnyRunEvent, EndPayload, Skill } from "../src/types.js";
import { DEFAULT_POLICY } from "../src/types.js";
import { fixtureConfig } from "../examples/fixture-ledger/scenario.js";

/**
 * 3.0.0: the agent split. The story skill's work is divided among four agents
 * beside heal — author, implement, execute, defect — each with its own tools
 * and its own part of the brief, chosen by code from the run's record.
 *
 * Off unless `agent.agents: split`. What is checked here: the brief divides
 * without losing a character; every tool has an agent; the choice of agent
 * follows the record; the loop shows an agent only its own tools and brief;
 * the verifier's retry has every tool; a run without the key is unchanged;
 * and on the real runs kept with the tests, every call the split would have
 * withheld is one a rule refused when it was made.
 */

// ---------------------------------------------------------------------------
// The brief and the tools
// ---------------------------------------------------------------------------

const TYPES = ["functional", "security", "accessibility", "confirmation"] as const;
const VARIANTS: Array<{ name: string; skill: Skill; split: Skill; ado: boolean }> = [
  { name: "Azure DevOps, with a design stage", o: { workItem: "44", testTypes: TYPES } },
  { name: "Azure DevOps, no design stage", o: { workItem: "44" } },
  {
    name: "Azure DevOps without Test Plans",
    o: { workItem: "44", testTypes: TYPES, requireSuiteMembership: false },
  },
  {
    name: "Jira, with documents and memory",
    o: {
      workItem: "TOOL-6",
      tracker: "jira" as const,
      testTypes: [...TYPES, "responsive", "cross-browser", "visual"] as const,
      docsOffered: true,
      memoryOffered: true,
    },
  },
  { name: "Jira, no design stage", o: { workItem: "TOOL-6", tracker: "jira" as const } },
].map(({ name, o }) => ({
  name,
  skill: storyToTestsSkill(o as Parameters<typeof storyToTestsSkill>[0]),
  split: storyToTestsSkill({ ...(o as Parameters<typeof storyToTestsSkill>[0]), agents: "split" }),
  ado: (o as { tracker?: string }).tracker !== "jira",
}));

describe("the brief, divided among the agents", () => {
  it.each(VARIANTS)("$name: the parts are the brief, character for character", ({ skill }) => {
    const parts = briefParts(skill.instructions);
    expect(parts).toBeDefined();
    if (!parts) return;
    expect(
      parts.head +
        parts.design +
        parts.write +
        parts.body +
        parts.failures +
        parts.bug +
        parts.record +
        parts.tail,
    ).toBe(skill.instructions);
    for (const part of [parts.head, parts.design, parts.write, parts.body, parts.failures])
      expect(part.length).toBeGreaterThan(200);
    expect(parts.tail).toContain("WORKING RULES");
    expect(parts.head).toContain("DEFINITION OF DONE");
  });

  it.each(VARIANTS)("$name: each agent reads its own steps and not the others'", (v) => {
    const parts = briefParts(v.skill.instructions);
    if (!parts) throw new Error("the brief did not divide");
    const brief = (s: StageRole) => stageInstructions(s, parts, v.ado);
    for (const s of STAGE_ROLES) {
      expect(brief(s)).toContain(`YOU ARE THE ${s.toUpperCase()} AGENT`);
      // The goal, the definition of done and the working rules are everyone's.
      expect(brief(s)).toContain("DEFINITION OF DONE");
      expect(brief(s)).toContain("WORKING RULES");
      expect(brief(s).length).toBeLessThan(v.skill.instructions.length);
    }
    expect(brief("author")).toContain("1. START FROM THE STORY CONTEXT");
    expect(brief("author")).not.toContain("2. ONE FEATURE FILE PER EPIC");
    expect(brief("author")).not.toContain("8. IF IT STILL FAILS THE SECOND TIME");
    expect(brief("implement")).toContain("3. Generate the spec with bdd2pw.scaffold");
    expect(brief("implement")).toContain("4f. NEVER CATCH YOUR OWN FAILURE");
    expect(brief("implement")).not.toContain("1. START FROM THE STORY CONTEXT");
    expect(brief("implement")).not.toContain("8. IF IT STILL FAILS THE SECOND TIME");
    expect(brief("execute")).toContain("4g. READ THE PAGE THE FAILURE HANDS YOU");
    expect(brief("execute")).toContain("8. IF IT STILL FAILS THE SECOND TIME");
    expect(brief("execute")).not.toContain("3. Generate the spec with bdd2pw.scaffold");
    expect(brief("defect")).toContain("8. IF IT STILL FAILS THE SECOND TIME");
    expect(brief("defect")).not.toContain("2. ONE FEATURE FILE PER EPIC");
    expect(brief("defect")).not.toContain("4g. READ THE PAGE THE FAILURE HANDS YOU");
  });

  it("a brief whose headings moved is not divided at all", () => {
    const full = VARIANTS[0]?.skill.instructions ?? "";
    expect(briefParts(full.replace("\n2. ONE FEATURE FILE PER EPIC", "\n2. One file"))).toBe(
      undefined,
    );
    expect(briefParts("no headings here")).toBeUndefined();
  });
});

describe("the tools of each agent", () => {
  it.each(VARIANTS)("$name: every tool of the skill has an agent", ({ skill }) => {
    const reachable = new Set(STAGE_ROLES.flatMap((s) => stageTools(s, skill.allowedTools)));
    expect(skill.allowedTools.filter((t) => !reachable.has(t))).toEqual([]);
  });

  it.each(VARIANTS)("$name: an agent has no tool for another's work", ({ skill }) => {
    const t = (s: StageRole) => stageTools(s, skill.allowedTools);
    const BUGS = ["ado.wit_work_item_write", "jira.create_bug"];
    const EDIT = ["fs.write_file", "fs.replace_in_file"];
    // The author designs: no file, no suite, no bug.
    for (const x of [...EDIT, ...BUGS, "pw.run_tests", "bdd2pw.scaffold"])
      expect(t("author")).not.toContain(x);
    // The implementer writes: no design, no bug, no record.
    for (const x of [...BUGS, "aqa.test_design", "ado.testplan_test_case_write"])
      expect(t("implement")).not.toContain(x);
    expect(t("implement")).toContain("bdd2pw.scaffold");
    // The executor works results out: no design, no regenerating the spec.
    for (const x of ["aqa.test_design", "bdd2pw.scaffold"]) expect(t("execute")).not.toContain(x);
    expect(t("execute")).toContain("fs.replace_in_file");
    // The defect agent records: no edit, no suite, no repair.
    for (const x of [...EDIT, "pw.run_tests", "aqa.heal_locator", "bdd2pw.scaffold"])
      expect(t("defect")).not.toContain(x);
    expect(t("defect").some((x) => BUGS.includes(x))).toBe(true);
    // Everyone can read.
    for (const s of STAGE_ROLES) expect(t(s)).toContain("fs.read_file");
  });

  it("keeps the skill's own order, so a list reads as it always did", () => {
    const skill = VARIANTS[0]?.skill as Skill;
    for (const s of STAGE_ROLES) {
      const mine = stageTools(s, skill.allowedTools);
      expect(mine).toEqual(skill.allowedTools.filter((x) => mine.includes(x)));
    }
  });
});

// ---------------------------------------------------------------------------
// Which agent
// ---------------------------------------------------------------------------

type Entry =
  | { tool: string; args?: Record<string, unknown>; result?: unknown; ok?: boolean }
  | { kind: "route" | "triage" | "policy"; payload: Record<string, unknown> };

function ledgerOf(entries: Entry[]): AnyRunEvent[] {
  const events: AnyRunEvent[] = [];
  let id = 0;
  const base = { tool: "attestqa" as const, runId: "r", timestamp: 1 };
  for (const e of entries) {
    if ("kind" in e) {
      events.push({
        ...base,
        eventId: ++id,
        kind: e.kind,
        payload: e.payload,
      } as unknown as AnyRunEvent);
      continue;
    }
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
        ok: e.ok ?? true,
        result: e.result ?? {},
        artefacts: [],
        durationMs: 1,
      },
    } as AnyRunEvent);
  }
  return events;
}

const ROUTE: Entry = { kind: "route", payload: { path: "A", reason: "", because: {}, denied: [] } };
const DESIGN: Entry = {
  tool: "aqa.test_design",
  args: {
    items: [
      {
        id: "D1",
        covers: "AC-1",
        type: "functional",
        technique: "state-transition",
        conditions: "a registered user",
        expected: "the account menu is shown",
        source: "AC-1",
      },
    ],
  },
};
const T1 = "AC-1 a registered user can sign in";
const T2 = "AC-2 a wrong password is refused";
const ASSERTION =
  "Error: expect(locator).toHaveText(expected)\nExpected: 'Welcome'\nReceived: 'Hi'";
const suite = (failing: string[], extra: Record<string, unknown> = {}): Entry => ({
  tool: "pw.run_tests",
  args: { spec: "tests/epic.spec.ts" },
  result: {
    passed: 2 - failing.length,
    failed: failing.length,
    skipped: 0,
    green: failing.length === 0,
    failures: failing.map((title) => ({ title, message: ASSERTION })),
    ...extra,
  },
});
const triage = (quarantined: string[], verdicts: string[]): Entry => ({
  kind: "triage",
  payload: {
    attempt: 2,
    runLevel: null,
    quarantined,
    verdicts: verdicts.map((test) => ({
      test,
      category: "real-defect",
      confidence: 0.8,
      evidence: "x",
      rationale: "",
      matchedPatterns: ["p"],
    })),
  },
});
const O = { designInScope: true, recordsCases: false, workItem: "TOOL-6" };

describe("which of the four agents has the run", () => {
  it("the author, until a design is approved", () => {
    expect(stageFor(ledgerOf([ROUTE]), O).name).toBe("author");
    // A design that was sent back is not an approved one.
    expect(stageFor(ledgerOf([ROUTE, { ...DESIGN, ok: false }]), O).name).toBe("author");
    // A project with no design stage has no author.
    expect(stageFor(ledgerOf([ROUTE]), { ...O, designInScope: false }).name).toBe("implement");
  });

  it("the implementer, from the approval until the suite has run in full", () => {
    const s = stageFor(ledgerOf([ROUTE, DESIGN]), O);
    expect(s).toEqual({
      name: "implement",
      because: "the suite has not run in full in this run",
    });
    // A filtered run is a working step, not the suite's answer.
    const filtered = { ...suite([]), args: { spec: "tests/epic.spec.ts", grep: "AC-1" } };
    expect(stageFor(ledgerOf([ROUTE, DESIGN, filtered]), O).name).toBe("implement");
  });

  it("the implementer again when the plan changes after a run, or an item has no test", () => {
    // A second route (the design added an item no scenario covers).
    const rerouted = ledgerOf([ROUTE, DESIGN, suite([]), ROUTE]);
    expect(stageFor(rerouted, O).because).toContain("the plan changed after the last full run");
    // The suite is green, but it is the neighbours' suite: this story's item has no test.
    const s = stageFor(ledgerOf([ROUTE, DESIGN, suite([])]), { ...O, untested: ["D4", "D5"] });
    expect(s.name).toBe("implement");
    expect(s.because).toBe("2 approved design item(s) have no test yet (D4, D5)");
  });

  it("the executor, while a failing or unimplemented test can still be put right", () => {
    const s = stageFor(ledgerOf([ROUTE, DESIGN, suite([T1])]), O);
    expect(s.name).toBe("execute");
    expect(s.because).toContain(`the first "${T1}"`);
    const todo = suite([], { unimplemented: [{ title: T2 }] });
    expect(stageFor(ledgerOf([ROUTE, DESIGN, todo]), O).because).toBe(
      "1 test(s) in the last full run are skipped or not implemented",
    );
  });

  it("the executor on a green suite: green is not the end of the editing", () => {
    // In the real runs a suite went green and the agent then corrected a test
    // that passed without matching its design, and recorded the cases after.
    for (const recordsCases of [true, false])
      expect(stageFor(ledgerOf([ROUTE, DESIGN, suite([])]), { ...O, recordsCases })).toEqual({
        name: "execute",
        because: "the suite is green for this story",
      });
  });

  it("the defect agent, when every failing test is quarantined or has its bug proposed", () => {
    const quarantined = ledgerOf([ROUTE, DESIGN, suite([T1]), triage([T1], [T1])]);
    expect(stageFor(quarantined, O).name).toBe("defect");
    // One quarantined, one not: there is still a test to put right.
    const mixed = ledgerOf([ROUTE, DESIGN, suite([T1, T2]), triage([T1], [T1, T2])]);
    expect(stageFor(mixed, O).name).toBe("execute");
    expect(stageFor(mixed, O).because).toContain(T2);
    // The other one gets its bug proposed (held for the end of the run): nothing is left to repair.
    const held = ledgerOf([
      ROUTE,
      DESIGN,
      suite([T1, T2]),
      triage([T1], [T1, T2]),
      {
        kind: "policy",
        payload: {
          toolName: "jira.create_bug",
          decision: "refuse",
          reason:
            'deferred until execution finishes: "AC-2: a wrong password is accepted" is recorded and will be put to the reviewer',
        },
      },
    ]);
    expect(stageFor(held, O).name).toBe("defect");
  });

  it("a repair comes first, whichever agent the run would otherwise be", () => {
    const locator = {
      title: T1,
      message: "TimeoutError: locator.click\nCall log:\n  - waiting for locator('#login')",
    };
    const events = ledgerOf([
      ROUTE,
      DESIGN,
      { ...suite([]), result: { passed: 1, failed: 1, green: false, failures: [locator] } },
    ]);
    expect(roleFor(events).name).toBe("heal");
  });
});

// ---------------------------------------------------------------------------
// In the loop
// ---------------------------------------------------------------------------

const u = { inputTokens: 100, outputTokens: 10 };
const tool = (server: string, name: string, policyClass: "read" | "write_workspace" = "read") => ({
  server,
  name,
  description: "",
  inputSchema: {},
  policyClass,
});
const okResult = { ok: true, result: { v: 1 }, artefacts: [] };
function tools(): StubTools {
  return new StubTools()
    .add(tool("a", "design"), okResult)
    .add(tool("b", "write", "write_workspace"), okResult)
    .add(tool("s", "read"), okResult);
}
const call = (toolName: string, n = 0): ModelDecision => ({
  calls: [{ toolName, args: { n } }],
  usage: u,
});
const stop: ModelDecision = { calls: [], usage: u };

/** A skill of two agents: `author` until `a.design` has been called, then `implement`. */
function twoAgents(seen: Array<{ afterGaps: boolean }> = []): Skill {
  return {
    name: "t",
    instructions: "THE WHOLE BRIEF",
    allowedTools: ["a.design", "b.write", "s.read"],
    verifier: new ScriptedVerifier([
      { done: false, gaps: [{ code: "g", message: "something is missing" }] },
      { done: true, gaps: [] },
    ]),
    stage: (events, state) => {
      seen.push(state);
      if (state.afterGaps)
        return { name: "default", tools: [], instructions: "", because: "the retry" };
      const designed = events.some(
        (e) => e.kind === "call" && (e.payload as { toolName: string }).toolName === "design",
      );
      return designed
        ? {
            name: "implement",
            tools: ["b.write", "s.read"],
            instructions: "IMPLEMENT BRIEF",
            replaces: true,
            because: "a design exists",
          }
        : {
            name: "author",
            tools: ["a.design", "s.read"],
            instructions: "AUTHOR BRIEF",
            replaces: true,
            because: "no design yet",
          };
    },
  };
}

async function go(
  skill: Skill,
  decisions: ModelDecision[],
  extra: { budgets?: AgentConfig["budgets"]; models?: LoopDeps["models"] } = {},
) {
  const ledger = new Ledger(mkdtempSync(join(tmpdir(), "aqa-split-")), "run-t");
  const model = new ScriptedModel({ plan: { steps: ["a"], usage: u }, decisions });
  const config: AgentConfig = {
    ...fixtureConfig,
    budgets: extra.budgets ?? { steps: 20, tokens: 100000 },
    policy: DEFAULT_POLICY,
  };
  const result = await runLoop({
    requestText: "do the thing",
    model,
    ...(extra.models ? { models: extra.models } : {}),
    tools: tools(),
    gate: new TableGate(),
    approver: new ScriptedApprover([], {
      decision: "approved",
      by: "tester",
      at: "2026-01-01T00:00:00Z",
    }),
    skill,
    ledger,
    config,
    workspaceDir: mkdtempSync(join(tmpdir(), "aqa-split-ws-")),
  });
  const events = ledger.read();
  return {
    events,
    model,
    status: result.status,
    summary: result.summary,
    end: events[events.length - 1]?.payload as EndPayload,
    agents: events
      .filter((e) => e.kind === "agent")
      .map((e) => e.payload as { role: string; because: string; tools: string[] }),
  };
}

describe("an agent in the loop", () => {
  it("is shown its own tools and its own brief, and each change is in the ledger", async () => {
    const r = await go(twoAgents(), [call("a.design"), call("b.write"), stop, stop]);
    expect(r.status).toBe("done");
    expect(r.agents.map((a) => a.role)).toEqual(["author", "implement", "default"]);
    expect(r.agents[0]).toEqual({
      role: "author",
      because: "no design yet",
      tools: ["a.design", "s.read"],
    });
    const turn = (i: number) => r.model.inputs[i];
    expect(turn(0)?.skillInstructions).toBe("AUTHOR BRIEF");
    expect(turn(0)?.tools.map((t) => `${t.server}.${t.name}`)).toEqual(["a.design", "s.read"]);
    expect(turn(1)?.skillInstructions).toBe("IMPLEMENT BRIEF");
    expect(turn(1)?.tools.map((t) => `${t.server}.${t.name}`)).toEqual(["b.write", "s.read"]);
  });

  it("the verifier's retry has the whole brief and every tool", async () => {
    const seen: Array<{ afterGaps: boolean }> = [];
    const r = await go(twoAgents(seen), [call("a.design"), stop, call("a.design", 2), stop]);
    expect(r.status).toBe("done");
    // The second turn ended with no call; the verifier found a gap; the next
    // turn is the retry, and the skill is told so.
    expect(seen.map((s) => s.afterGaps)).toEqual([false, false, true, true]);
    const retry = r.model.inputs[2];
    expect(retry?.skillInstructions).toBe("THE WHOLE BRIEF");
    expect(retry?.tools.map((t) => `${t.server}.${t.name}`)).toEqual([
      "a.design",
      "b.write",
      "s.read",
    ]);
    expect(retry?.gaps).toEqual(["g: something is missing"]);
    // The design tool, which the implement agent does not have, went through there.
    const executed = r.events.filter((e) => e.kind === "call").length;
    expect(executed).toBe(2);
  });

  it("a call for another agent's tool does not happen", async () => {
    // The author asks for the write tool it was not shown.
    const r = await go(twoAgents(), [call("b.write"), call("a.design"), stop, stop]);
    const calls = r.events
      .filter((e) => e.kind === "call")
      .map((e) => (e.payload as { toolName: string }).toolName);
    expect(calls).toEqual(["design"]);
    const refused = r.events
      .filter((e) => e.kind === "policy")
      .map((e) => e.payload as { toolName: string; decision: string })
      .filter((p) => p.decision === "refuse");
    expect(refused.map((p) => p.toolName)).toContain("b.write");
  });

  it("an agent's own budget ends the run at that agent, and the end says who used what", async () => {
    const budgets = {
      steps: 20,
      tokens: 100000,
      stages: { author: { steps: 2, tokens: 0 } },
    };
    const r = await go(twoAgents(), [call("s.read", 1), call("s.read", 2), call("s.read", 3)], {
      budgets,
    });
    expect(r.status).toBe("budget");
    expect(r.summary).toBe("the author agent has used its 2 steps (agent.budgets.stages.author)");
    expect(r.end.agents).toEqual({ author: { steps: 2, tokens: 220 } });
    expect(agentSplit(r.end.agents)).toBe("author 2 steps, 220 tokens");
  });

  it("an agent with a model of its own uses it, and the ledger says which model decided", async () => {
    const cheap = new ScriptedModel(
      { plan: { steps: [], usage: u }, decisions: [call("b.write"), stop] },
      { model: "cheap-model" },
    );
    const r = await go(twoAgents(), [call("a.design"), stop], { models: { implement: cheap } });
    const by = r.events
      .filter((e) => e.kind === "inference")
      .map((e) => e.payload as { model: string; toolName: string | null });
    expect(by.map((i) => `${i.model}:${String(i.toolName)}`)).toEqual([
      "scripted-model:a.design",
      "cheap-model:b.write",
      "cheap-model:null",
      "scripted-model:null",
    ]);
  });

  it("the live lines name the agent, and the report says what each used", async () => {
    const r = await go(twoAgents(), [call("a.design"), call("b.write"), stop, stop]);
    const tracker = new StageTracker();
    const lines = r.events.map((e) => tracker.line(e)).join("");
    expect(lines).toContain("== Agent: author — no design yet");
    expect(lines).toContain("== Agent: implement — a design exists");
    expect(lines).toContain(
      "Agents        : author 1 steps, 110 tokens; implement 2 steps, 220 tokens; the retry 1 steps, 110 tokens",
    );
  });

  it("a skill with one role writes none of this", async () => {
    const single: Skill = { ...twoAgents() };
    delete single.stage;
    const r = await go(single, [call("a.design"), stop, stop]);
    expect(r.agents.map((a) => a.role)).toEqual(["default"]);
    expect("agents" in r.end).toBe(false);
    expect(r.model.inputs[0]?.skillInstructions).toBe("THE WHOLE BRIEF");
  });
});

// ---------------------------------------------------------------------------
// The config
// ---------------------------------------------------------------------------

describe("agent.agents, agent.models and agent.budgets.stages in the config", () => {
  const base = {
    model: { provider: "anthropic", name: "claude-sonnet-4-5" },
    scope: { work_items: ["TOOL-6"], urls: ["http://localhost:4200"] },
    budgets: { steps: 120, tokens: 1500000 },
  };
  const load = (agent: Record<string, unknown>) => agentConfigFromObject({ agent });

  it("are read when set", () => {
    const c = load({
      ...base,
      agents: "split",
      models: { heal: "claude-haiku-4-5", defect: "claude-haiku-4-5" },
      budgets: {
        ...base.budgets,
        stages: { author: { steps: 20, tokens: 300000 }, heal: { steps: 15 } },
      },
    });
    expect(c.agents).toBe("split");
    expect(c.models).toEqual({ heal: "claude-haiku-4-5", defect: "claude-haiku-4-5" });
    expect(c.budgets.stages).toEqual({
      author: { steps: 20, tokens: 300000 },
      heal: { steps: 15, tokens: 0 },
    });
  });

  it("leave a config without them exactly as it was, so its hash is the same", () => {
    const plain = load(base);
    expect("agents" in plain || "models" in plain || "stages" in plain.budgets).toBe(false);
    const hash = (c: AgentConfig) => sha256(JSON.stringify(c));
    expect(hash(load({ ...base, agents: "single" }))).toBe(hash(plain));
    expect(hash(load({ ...base, models: {}, budgets: { ...base.budgets, stages: {} } }))).toBe(
      hash(plain),
    );
  });

  it("a model or a budget for the heal agent needs no split; one for another agent does", () => {
    expect(load({ ...base, models: { heal: "claude-haiku-4-5" } }).models).toEqual({
      heal: "claude-haiku-4-5",
    });
    expect(() => load({ ...base, models: { defect: "claude-haiku-4-5" } })).toThrow(
      /there is no defect agent unless agent.agents is split/,
    );
    expect(() =>
      load({ ...base, budgets: { ...base.budgets, stages: { author: { steps: 5 } } } }),
    ).toThrow(/there is no author agent unless agent.agents is split/);
  });

  it("refuse what they cannot mean", () => {
    expect(() => load({ ...base, agents: "many" })).toThrow(/must be single or split/);
    expect(() => load({ ...base, agents: "split", models: { reviewer: "x" } })).toThrow(
      /unknown agent "reviewer"/,
    );
    expect(() => load({ ...base, agents: "split", models: { author: 3 } })).toThrow(
      /must be a model name/,
    );
    const stages = (s: unknown) => () =>
      load({ ...base, agents: "split", budgets: { ...base.budgets, stages: s } });
    expect(stages({ author: { steps: 500 } })).toThrow(/more than the run's agent.budgets.steps/);
    expect(stages({ author: { steps: -1 } })).toThrow(/whole number, 0 or more/);
    expect(stages({ author: { turns: 3 } })).toThrow(/unknown key "turns"/);
    expect(stages("author")).toThrow(/must be a mapping/);
  });
});

// ---------------------------------------------------------------------------
// A run without the split, and the real runs
// ---------------------------------------------------------------------------

describe("a project that does not ask for the split", () => {
  it.each(VARIANTS)("$name: has one role, and the brief and tools it always had", (v) => {
    expect(v.skill.stage).toBeUndefined();
    expect(v.split.stage).toBeDefined();
    // Asking for the split changes neither the skill's own brief nor its tool list:
    // those are what the plan, the retry and the heal agent still read.
    expect(v.split.instructions).toBe(v.skill.instructions);
    expect(v.split.allowedTools).toEqual(v.skill.allowedTools);
  });
});

const LEDGERS = join(__dirname, "fixtures", "ledgers");
const corpus = readdirSync(LEDGERS)
  .filter((f) => f.endsWith(".jsonl.gz"))
  .map((f) => {
    const run = f.replace(".jsonl.gz", "");
    return {
      run,
      events: parseLedger(
        gunzipSync(readFileSync(join(LEDGERS, f))).toString("utf8"),
        run,
      ) as AnyRunEvent[],
    };
  });

/**
 * Calls the split would have withheld that were NOT refused when they were
 * made. One run has any. In 20261018T223256Z every failing test had been
 * quarantined (the defect agent's state) and the agent went on editing the
 * spec: #168 rewrote a step of a test that was passing, and the next run of
 * the suite went from 2 passed to 1; #185 changed nothing in the result; #207
 * was an edit that did not apply; #215 is where the kept record ends. That run
 * is the one `triage/quarantine.ts` cites for spending its budget on the same
 * tests. A locator that moves in a quarantined test is still repaired under
 * the split: that is the heal agent's, and it comes before any of these four.
 *
 * 20261208T165746Z (SCRUM-42) has one of another kind, and it is a gap in the
 * split, not in the run: `notAsApproved` refused a scenario that had lost an
 * approved value and said "submit the design again with the scenario
 * corrected, so that a person approves the change". The agent did (#81), a
 * person approved it, and the scenario was then written. The split gives the
 * design tool to `author` only, so with the split on the implementer could not
 * have done what the rule asked. Open: either the implementer may resubmit a
 * design after that refusal, or the stage goes back to `author`.
 *
 * 20261209T165228Z (SCRUM-47) has the same kind: with the feature it could not
 * scaffold (#71, nine steps the generator cannot bind) and three scenarios it
 * was not allowed to reword, the agent sent the design again (#91) and a
 * person approved it. That run is the one `test/stopped-run-leftovers.test.ts`
 * replays; with the tests of a stopped run no longer locked, the scenarios
 * could have been reworded instead.
 */
const WENT_THROUGH: Record<string, string[]> = {
  "20261018T223256Z-7a4b86d7": [
    "#168 defect: fs.replace_in_file",
    "#185 defect: fs.replace_in_file",
    "#207 defect: fs.replace_in_file",
    "#215 defect: fs.replace_in_file",
  ],
  "20261208T165746Z-495fb1db": ["#81 implement: aqa.test_design"],
  "20261209T165228Z-1becdb0b": ["#91 implement: aqa.test_design"],
};

describe("the real runs kept with the tests, replayed against the split", () => {
  it("has runs to replay", () => {
    expect(corpus.length).toBeGreaterThanOrEqual(7);
  });

  it.each(corpus)("$run: what the split withholds, a rule refused when it was made", (c) => {
    const { events } = c;
    const request = String((events[0]?.payload as { text?: string } | undefined)?.text ?? "");
    const workItem = /\b([A-Z][A-Z0-9]+-\d+)\b/.exec(request)?.[1] ?? /(\d+)/.exec(request)?.[1];
    if (!workItem) throw new Error(`no work item in "${request}"`);
    const jira = /-/.test(workItem);
    const skill = storyToTestsSkill({
      workItem,
      ...(jira ? { tracker: "jira" as const } : {}),
      testTypes: TYPES,
    });
    let turns = 0;
    let inside = 0;
    const wentThrough: string[] = [];
    for (let i = 0; i < events.length; i++) {
      if (events[i]?.kind !== "context") continue;
      const before = events.slice(0, i);
      // The healer's turns and the verifier's retry are not the split's.
      if (roleFor(before, workItem).name === "heal") continue;
      if (before.some((e) => e.kind === "verify")) continue;
      const stage = stageFor(before, { designInScope: true, recordsCases: !jira, workItem });
      const mine = new Set(stageTools(stage.name, skill.allowedTools));
      turns++;
      for (let j = i + 1; j < events.length && events[j]?.kind !== "context"; j++) {
        const e = events[j];
        if (e?.kind !== "inference") continue;
        const name = (e.payload as { toolName: string | null }).toolName;
        if (!name || !skill.allowedTools.includes(name)) continue;
        if (mine.has(name)) {
          inside++;
          continue;
        }
        // Withheld by the split. What happened to it in the run?
        const nextTurn = events.findIndex((x, k) => k > j && x.kind === "context");
        const verdict = events
          .slice(j + 1, nextTurn < 0 ? undefined : nextTurn)
          .find(
            (p: AnyRunEvent) =>
              p.kind === "policy" && (p.payload as { toolName: string }).toolName === name,
          );
        const decision = (verdict?.payload as { decision?: string } | undefined)?.decision;
        if (decision !== "refuse") wentThrough.push(`#${e.eventId} ${stage.name}: ${name}`);
      }
    }
    expect(turns).toBeGreaterThan(0);
    expect(inside).toBeGreaterThan(0);
    expect(wentThrough).toEqual(WENT_THROUGH[c.run] ?? []);
  });
});
