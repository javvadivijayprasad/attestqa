import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentConfigFromObject, ConfigError } from "../src/config.js";
import {
  addedInRun,
  droppedAdded,
  itemFromAdded,
  readAdded,
  scenarioFromText,
  unprovenAdded,
  type AddedScenario,
} from "../src/design/added.js";
import { approvedScenarios } from "../src/design/scenario.js";
import type { StoryFacts } from "../src/design/test-design.js";
import { approvedDesign } from "../src/design/test-design.js";
import { TableGate } from "../src/governance/policy.js";
import { Ledger } from "../src/ledger/ledger.js";
import { TestDesignTools } from "../src/mcp/adapters/test-design.js";
import { ScriptedApprover } from "../src/runtime/approval.js";
import { FileApprover } from "../src/runtime/approvers.js";
import { SteppingClock } from "../src/runtime/clock.js";
import { runLoop } from "../src/runtime/loop.js";
import { ScriptedModel } from "../src/runtime/model.js";
import { StubTools } from "../src/runtime/tools.js";
import { addOwnScenarios, makeStoryRefusal } from "../src/skills/story-rules.js";
import { ScriptedVerifier } from "../src/verify/scripted.js";
import type { AgentConfig, AnyRunEvent, Skill } from "../src/types.js";
import { DEFAULT_POLICY } from "../src/types.js";
import { fixtureConfig } from "../examples/fixture-ledger/scenario.js";

/**
 * A person's own scenarios at the design approval (3.2.0, `agent.own_scenarios`).
 *
 * What is held here: an added scenario becomes an item of the approved design
 * with the next free number; it is judged by the design rules a model's item
 * is judged by; one that fails is left out and said; the mark that lifts the
 * source rule cannot be set by the model; and without the setting an answer's
 * scenarios are not read at all.
 */
const FACTS: StoryFacts = { acceptanceCriteria: ["AC-1", "AC-2"], bugs: [], tasks: [] };
const base = { runId: "r", ts: "2026-12-11T00:00:00Z", prevHash: "", hash: "" };
const PREFLIGHT = [
  {
    ...base,
    eventId: 1,
    kind: "call",
    payload: { server: "aqa", toolName: "story_context", args: {}, startedAt: 0 },
  },
  {
    ...base,
    eventId: 2,
    kind: "observation",
    payload: {
      eventIdOfCall: 1,
      ok: true,
      result: { kind: "preflight", summary: {}, text: "", facts: FACTS },
      artefacts: [],
      durationMs: 1,
    },
  },
] as unknown as AnyRunEvent[];

const item = (id: string, ac: string) => ({
  id,
  covers: ac,
  type: "functional",
  technique: "equivalence-partitioning",
  conditions: ["a registered user signs in"],
  expected: "the products page is shown",
  source: ac,
  scenario: {
    title: `${ac}: a registered user signs in`,
    steps: ["Given I am on the sign-in page", "When I sign in", "Then the products page is shown"],
  },
});
const DESIGN = { items: [item("D1", "AC-1"), item("D2", "AC-2")] };
const CALL = { toolName: "aqa.test_design", args: DESIGN };

const LOCKED: AddedScenario = {
  covers: "AC-2",
  type: "functional",
  title: "A locked-out user is told why",
  steps: [
    "Given I am on the sign-in page",
    'When I sign in as "locked_out_user"',
    'Then the page displays "Sorry, this user has been locked out."',
  ],
};
const OUTSIDE: AddedScenario = {
  covers: "story",
  type: "functional",
  title: "The password field hides what is typed",
  steps: ["Given I am on the sign-in page", "When I type a password", "Then the field shows dots"],
};
const OPTS = { testTypes: ["functional"] as const };
const resolved = (added: unknown[]): AnyRunEvent =>
  ({
    ...base,
    eventId: 9,
    kind: "approval_resolved",
    payload: { approvalId: "apr-0001", decision: "approved", by: "web:vj", at: "t", added },
  }) as unknown as AnyRunEvent;

describe("agent.own_scenarios", () => {
  const agent = {
    model: "claude-sonnet-4-6",
    servers: ["ado"],
    scope: { work_items: ["1-9"], paths: ["tests/**"] },
    budgets: { steps: 10, tokens: 1000 },
  };
  it("is absent unless set, and needs the scenarios it adds to", () => {
    expect(agentConfigFromObject({ agent }, "c.yaml").own_scenarios).toBeUndefined();
    expect(
      agentConfigFromObject(
        { agent: { ...agent, design_scenarios: true, own_scenarios: true } },
        "c.yaml",
      ).own_scenarios,
    ).toBe(true);
    expect(() =>
      agentConfigFromObject({ agent: { ...agent, own_scenarios: true } }, "c.yaml"),
    ).toThrow(/needs agent.design_scenarios/);
    expect(() =>
      agentConfigFromObject({ agent: { ...agent, own_scenarios: "yes" } }, "c.yaml"),
    ).toThrow(ConfigError);
  });
});

describe("a scenario as a person writes it", () => {
  it("is read strictly: a title and lines of text, nothing else", () => {
    expect(readAdded([LOCKED, { title: 3 }, "x", { title: "t", steps: [1] }])).toEqual([LOCKED]);
    expect(readAdded("no")).toEqual([]);
    expect(readAdded(Array.from({ length: 30 }, () => LOCKED))).toHaveLength(10);
  });
  it("an editor's text gives the title and the steps", () => {
    expect(scenarioFromText("Scenario: Locked out\n\n# note\nGiven a\nWhen b\nThen c")).toEqual({
      title: "Locked out",
      steps: ["Given a", "When b", "Then c"],
    });
  });
  it("becomes a design item whose conditions and expectation are its own steps", () => {
    const it4 = itemFromAdded(LOCKED, "D4", "web:vj");
    expect(it4).toMatchObject({
      id: "D4",
      covers: "AC-2",
      type: "functional",
      technique: "error-guessing",
      conditions: ["I am on the sign-in page", 'I sign in as "locked_out_user"'],
      expected: 'the page displays "Sorry, this user has been locked out."',
      addedBy: "web:vj",
      scenario: { title: LOCKED.title, steps: LOCKED.steps },
    });
  });
});

describe("putting added scenarios into the approved design", () => {
  it("each gets the next free number and is an item like the others", () => {
    const r = addOwnScenarios(CALL, [LOCKED, OUTSIDE], "web:vj", PREFLIGHT, OPTS);
    expect(r.added.map((a) => [a.id, a.left])).toEqual([
      ["D3", undefined],
      ["D4", undefined],
    ]);
    const items = r.call.args["items"] as Array<Record<string, unknown>>;
    expect(items.map((i) => i["id"])).toEqual(["D1", "D2", "D3", "D4"]);
    expect(items[3]).toMatchObject({ covers: "story", addedBy: "web:vj" });
    // The model's own items are as they were proposed.
    expect(items.slice(0, 2)).toEqual(DESIGN.items);
  });

  it("the number is above the epic file's, which numbers its stories together", () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-own-"));
    mkdirSync(join(ws, "features"), { recursive: true });
    const facts = { ...FACTS, story: { id: 7, title: "s" }, epic: { id: 3, title: "Signing in" } };
    const events = JSON.parse(JSON.stringify(PREFLIGHT)) as AnyRunEvent[];
    (events[1]?.payload as { result: { facts: unknown } }).result.facts = facts;
    writeFileSync(
      join(ws, "features", "epic-3-signing-in.feature"),
      "Feature: Signing in\n\n  @story:6 @design:D9 @ac:1\n  Scenario: Another story's\n    Given a\n    Then b\n",
    );
    const r = addOwnScenarios(CALL, [LOCKED], "web:vj", events, { ...OPTS, workspaceDir: ws });
    expect(r.added[0]?.id).toBe("D10");
  });

  it("one the design rules refuse is left out with the reason, and the rest go in", () => {
    const noThen = { ...OUTSIDE, title: "No check", steps: ["Given a page", "When I look"] };
    const hedged = {
      ...OUTSIDE,
      title: "Either way",
      steps: ["Given a page", "When I look", "Then either the menu or the cart is shown"],
    };
    const wrongAc = { ...LOCKED, title: "Covers nothing", covers: "AC-9" };
    const r = addOwnScenarios(CALL, [noThen, hedged, wrongAc, LOCKED], "web:vj", PREFLIGHT, OPTS);
    expect(r.added.map((a) => a.id)).toEqual([undefined, undefined, undefined, "D3"]);
    expect(r.added[0]?.left).toContain("no Then step");
    expect(r.added[1]?.left).toContain("offers an alternative");
    expect(r.added[2]?.left).toContain("AC-9, which is not one of the story's criteria");
    // Said for a person: no "fix them and submit again", no item number in front.
    expect(r.added[0]?.left).not.toMatch(/submit again|^D3/);
    expect((r.call.args["items"] as unknown[]).length).toBe(3);
  });

  it("only as a kind that needs nothing but the scenario, and one in scope", () => {
    const visual = { ...OUTSIDE, type: "visual" };
    const security = { ...OUTSIDE, type: "security" };
    const r = addOwnScenarios(CALL, [visual, security], "web:vj", PREFLIGHT, OPTS);
    expect(r.added[0]?.left).toContain('"visual" is not one of them');
    expect(r.added[1]?.left).toContain('"security" is not one of them');
    expect(r.call.args).toEqual(DESIGN);
  });

  it("a second scenario of the same title is left out", () => {
    const r = addOwnScenarios(CALL, [LOCKED, { ...LOCKED }], "web:vj", PREFLIGHT, OPTS);
    expect(r.added[1]?.left).toContain("same title");
  });
});

describe("the mark is the record's to give", () => {
  const refuse = makeStoryRefusal({ testTypes: ["functional"], designScenarios: true });
  const marked = itemFromAdded(OUTSIDE, "D3", "web:vj");
  const withMarked = { items: [...DESIGN.items, marked] };

  it("a model's item carrying it is refused before anyone is asked, and by the tool", async () => {
    expect(refuse({ toolName: "aqa.test_design", args: withMarked }, PREFLIGHT)).toContain(
      "the record shows no person adding this one",
    );
    const tools = new TestDesignTools(
      { read: () => PREFLIGHT } as never,
      ["functional"],
      undefined,
      true,
    );
    const r = await tools.call("aqa", "test_design", withMarked);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r.result)).toContain("no person adding this one");
  });

  it("without the mark the same item is held to the source rule, as any item is", () => {
    const unmarked: Record<string, unknown> = { ...marked };
    delete unmarked["addedBy"];
    const why = refuse(
      { toolName: "aqa.test_design", args: { items: [...DESIGN.items, unmarked] } },
      PREFLIGHT,
    );
    expect(why).toContain("names no criterion, task, bug or comment");
    expect(why).toContain('covers "story"');
  });

  it("with the answer in the record it is accepted, by the rule and by the tool", async () => {
    const events = [...PREFLIGHT, resolved([{ ...OUTSIDE, id: "D3" }])];
    expect(unprovenAdded(withMarked, events)).toEqual([]);
    expect(refuse({ toolName: "aqa.test_design", args: withMarked }, events)).toBeUndefined();
    const tools = new TestDesignTools(
      { read: () => events } as never,
      ["functional"],
      undefined,
      true,
    );
    const r = await tools.call("aqa", "test_design", withMarked);
    expect(r.ok).toBe(true);
    expect(r.result).toMatchObject({ addedByReviewer: ["D3"] });
    expect(String((r.result as { next: string }).next)).toContain("added by the reviewer");
  });

  it("the same number with other steps is not what the person added", () => {
    const events = [...PREFLIGHT, resolved([{ ...OUTSIDE, id: "D3" }])];
    const changed = {
      ...marked,
      scenario: { title: OUTSIDE.title, steps: ["Given a page", "Then anything"] },
    };
    expect(unprovenAdded({ items: [...DESIGN.items, changed] }, events)).toHaveLength(1);
  });

  it("an earlier run's design the route carried keeps its added items", () => {
    const route = {
      ...base,
      eventId: 3,
      kind: "route",
      payload: { path: "B", because: { carriedDesign: { runId: "r0", args: withMarked } } },
    } as unknown as AnyRunEvent;
    expect(unprovenAdded(withMarked, [...PREFLIGHT, route])).toEqual([]);
  });

  it("a later design of the same run cannot drop or change what the person added", () => {
    const events = [...PREFLIGHT, resolved([{ ...OUTSIDE, id: "D3" }])];
    expect(droppedAdded(withMarked, events)).toEqual([]);
    expect(droppedAdded(DESIGN, events)[0]).toContain("leaves it out or changes it");
    expect(refuse({ toolName: "aqa.test_design", args: DESIGN }, events)).toContain(
      "the reviewer added this scenario",
    );
  });

  it("a scenario that was left out is not one the run owes", () => {
    const events = [...PREFLIGHT, resolved([{ ...OUTSIDE, left: "no Then step" }])];
    expect(addedInRun(events).size).toBe(0);
    expect(droppedAdded(DESIGN, events)).toEqual([]);
  });
});

describe("the file a person answers in", () => {
  const ask = async (adding: boolean, answer: Record<string, unknown>) => {
    const dir = mkdtempSync(join(tmpdir(), "aqa-own-apr-"));
    let n = 0;
    const approver = new FileApprover({
      dir,
      now: () => 0,
      sleep: async () => {
        if (n++ > 0) return;
        const file = join(dir, "apr-0001.json");
        const rec = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
        writeFileSync(file, JSON.stringify({ ...rec, ...answer }));
      },
    });
    const result = await approver.ask({
      approvalId: "apr-0001",
      summary: "s",
      calls: [CALL],
      ...(adding
        ? { adding: { kinds: ["functional"], criteria: ["AC-1"], inScope: ["functional"] } }
        : {}),
    });
    return { result, file: JSON.parse(readFileSync(join(dir, "apr-0001.json"), "utf8")) };
  };

  it("says what can be added only when the run offers it, and reads the answer's scenarios then", async () => {
    const on = await ask(true, { decision: "approved", by: "web:vj", added: [LOCKED] });
    expect(on.file.adding).toEqual({
      kinds: ["functional"],
      criteria: ["AC-1"],
      inScope: ["functional"],
    });
    expect(on.result.added).toEqual([LOCKED]);
  });
  it("not offered: scenarios written into the file by hand are not read", async () => {
    const off = await ask(false, { decision: "approved", by: "x", added: [LOCKED] });
    expect(off.file.adding).toBeUndefined();
    expect(off.result.added).toBeUndefined();
  });
  it("a denial adds nothing", async () => {
    const denied = await ask(true, { decision: "denied", by: "x", added: [LOCKED] });
    expect(denied.result.added).toBeUndefined();
  });
});

describe("in a run", () => {
  const u = { inputTokens: 100, outputTokens: 10 };
  function setup(withHook: boolean, added: AddedScenario[]) {
    const events = () => [...PREFLIGHT, ...ledger.read()] as AnyRunEvent[];
    const tools = new StubTools().add(
      {
        server: "aqa",
        name: "test_design",
        description: "",
        inputSchema: {},
        policyClass: "write_record",
      },
      { ok: true, result: { recorded: true }, artefacts: [] },
    );
    const adding = { kinds: ["functional"], criteria: ["AC-1", "AC-2"], inScope: ["functional"] };
    const skill: Skill = {
      name: "t",
      instructions: "",
      allowedTools: ["aqa.test_design"],
      verifier: new ScriptedVerifier([{ done: true, gaps: [] }]),
      approvalNote: () => ({ note: "cases", ...(withHook ? { adding } : {}) }),
      ...(withHook
        ? {
            withAdded: (call, own, by, _events, approvalId) =>
              addOwnScenarios(call, own, by, events(), { ...OPTS, approvalId }),
          }
        : {}),
    };
    const config: AgentConfig = {
      ...fixtureConfig,
      budgets: { steps: 20, tokens: 100000 },
      policy: DEFAULT_POLICY,
    };
    const approver = new ScriptedApprover([
      { decision: "approved", by: "web:vj", at: "t", ...(added.length ? { added } : {}) },
    ]);
    const ledger = new Ledger(mkdtempSync(join(tmpdir(), "aqa-own-run-")), "run-own");
    const deps = {
      requestText: "Write tests for QA-12",
      model: new ScriptedModel({
        plan: { steps: ["a"], usage: u },
        decisions: [
          { calls: [CALL], usage: u },
          { calls: [], usage: u },
        ],
      }),
      tools,
      gate: new TableGate(),
      approver,
      skill,
      ledger,
      config,
      workspaceDir: "/tmp/ws",
      clock: new SteppingClock(1_000_000, 10),
    };
    return { deps, tools, approver, ledger };
  }
  const idsOf = (args: Record<string, unknown> | undefined) =>
    ((args?.["items"] ?? []) as Array<{ id: string }>).map((i) => i.id);

  it("the person is asked about the model's design, and the design recorded has their scenario", async () => {
    const s = setup(true, [LOCKED, { ...OUTSIDE, steps: ["Given a page", "When I look"] }]);
    await runLoop(s.deps);
    expect(s.approver.asked[0]?.adding?.kinds).toEqual(["functional"]);
    expect(idsOf(s.approver.asked[0]?.calls[0]?.args)).toEqual(["D1", "D2"]);
    // What executed, and so what every rule reads as the approved design.
    expect(idsOf(s.tools.calls[0]?.args)).toEqual(["D1", "D2", "D3"]);
    const events = s.ledger.read();
    expect(approvedDesign(events)?.items.map((i) => [i.id, i.addedBy])).toEqual([
      ["D1", undefined],
      ["D2", undefined],
      ["D3", "web:vj"],
    ]);
    expect(approvedScenarios(events).get("D3")?.steps).toEqual(LOCKED.steps);
    const answer = events.find((e) => e.kind === "approval_resolved")?.payload as {
      added: Array<{ title: string; id?: string; left?: string }>;
    };
    expect(answer.added.map((a) => [a.title, a.id, Boolean(a.left)])).toEqual([
      [LOCKED.title, "D3", false],
      [OUTSIDE.title, undefined, true],
    ]);
    // The model's proposal stays in the record as it was made.
    const proposed = events.find((e) => e.kind === "inference")?.payload as {
      args: Record<string, unknown>;
    };
    expect(idsOf(proposed.args)).toEqual(["D1", "D2"]);
  });

  it("without the setting an answer's scenarios are not read: the run is the run it was", async () => {
    const s = setup(false, [LOCKED]);
    await runLoop(s.deps);
    expect(s.approver.asked[0]?.adding).toBeUndefined();
    expect(idsOf(s.tools.calls[0]?.args)).toEqual(["D1", "D2"]);
    const answer = s.ledger.read().find((e) => e.kind === "approval_resolved")?.payload;
    expect(answer).not.toHaveProperty("added");
  });

  it("an approval with nothing added records the event it always did", async () => {
    const s = setup(true, []);
    await runLoop(s.deps);
    const answer = s.ledger.read().find((e) => e.kind === "approval_resolved")?.payload;
    expect(Object.keys(answer as object).sort()).toEqual(["approvalId", "at", "by", "decision"]);
  });
});
