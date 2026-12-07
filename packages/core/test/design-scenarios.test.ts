import { describe, expect, it } from "vitest";
import { agentConfigFromObject, ConfigError } from "../src/config.js";
import { scenarioProblems } from "../src/design/scenario.js";
import type { StoryFacts } from "../src/design/test-design.js";
import { parseDesign } from "../src/design/test-design.js";
import { TestDesignTools } from "../src/mcp/adapters/test-design.js";
import { plainApproval } from "../src/serve/plain.js";
import { makeStoryRefusal } from "../src/skills/story-rules.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * The test cases a person approves, as Given / When / Then (3.1.0,
 * `agent.design_scenarios`). Off, the design tool and its rule are exactly as
 * they were; on, an item without its scenario is not put to a person.
 */
const FACTS: StoryFacts = { acceptanceCriteria: ["AC-1"], bugs: [], tasks: [] };
const base = { runId: "r", ts: "2026-12-07T00:00:00Z", prevHash: "", hash: "" };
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

const ITEM = {
  id: "D1",
  covers: "AC-1",
  type: "functional",
  technique: "state-transition",
  conditions: ["the Backpack is in the cart", "the user chooses Remove"],
  expected: "the cart is empty and the badge is gone",
  source: "AC-1",
};
const SCENARIO = {
  title: "AC-1: Remove takes the item out of the cart",
  steps: [
    "Given the Backpack is in the cart",
    "When I choose Remove for the Backpack",
    "Then the cart is empty",
    "And the cart badge is not shown",
  ],
};
const PLAIN = { items: [ITEM] };
const WITH = { items: [{ ...ITEM, scenario: SCENARIO }] };

describe("agent.design_scenarios", () => {
  const agent = {
    model: "claude-sonnet-4-6",
    servers: ["ado"],
    scope: { work_items: ["1-9"], paths: ["tests/**"] },
    budgets: { steps: 10, tokens: 1000 },
  };
  it("is true or false, and absent unless set", () => {
    expect(agentConfigFromObject({ agent }, "c.yaml").design_scenarios).toBeUndefined();
    expect(
      agentConfigFromObject({ agent: { ...agent, design_scenarios: true } }, "c.yaml")
        .design_scenarios,
    ).toBe(true);
    expect(() =>
      agentConfigFromObject({ agent: { ...agent, design_scenarios: "yes" } }, "c.yaml"),
    ).toThrow(ConfigError);
  });
});

describe("what makes a scenario a person can read", () => {
  it("accepts Given / When / Then with And and But", () => {
    expect(scenarioProblems(WITH)).toEqual([]);
  });
  it("says, per item, what is missing", () => {
    const bad = (scenario: unknown) => scenarioProblems({ items: [{ ...ITEM, scenario }] })[0];
    expect(scenarioProblems(PLAIN)[0]).toContain("D1 has no scenario");
    expect(scenarioProblems(PLAIN)[0]).toContain('"steps": ["Given …", "When …", "Then …"]');
    expect(bad({ steps: SCENARIO.steps })).toBe("D1: its scenario has no title");
    expect(bad({ title: "x", steps: ["Then it works"] })).toContain("needs its steps");
    expect(bad({ title: "x", steps: ["Open the cart", "Then it is empty"] })).toBe(
      'D1: the step "Open the cart" does not begin with Given, When, Then, And or But',
    );
    expect(bad({ title: "x", steps: ["Given a cart", "When I look at it"] })).toContain(
      "no Then step",
    );
  });
});

describe("the design tool", () => {
  const tools = (scenarios?: boolean) =>
    new TestDesignTools({ read: () => PREFLIGHT } as never, ["functional"], undefined, scenarios);

  it("off, it is the tool it was: no scenario in its schema or its words", async () => {
    const [off] = await tools().listTools();
    const [explicitOff] = await tools(false).listTools();
    expect(JSON.stringify(off)).toBe(JSON.stringify(explicitOff));
    expect(JSON.stringify(off)).not.toContain('scenario":');
    expect(off?.description).not.toContain("Given");
    expect((await tools().call("aqa", "test_design", PLAIN)).ok).toBe(true);
  });

  it("on, the scenario is asked for, required, and a design without one is rejected", async () => {
    const [on] = await tools(true).listTools();
    const schema = on?.inputSchema as {
      properties: { items: { items: { required: string[]; properties: Record<string, unknown> } } };
    };
    expect(schema.properties.items.items.required).toContain("scenario");
    expect(schema.properties.items.items.properties["scenario"]).toBeDefined();
    expect(on?.description).toContain("Given / When / Then");
    const refused = await tools(true).call("aqa", "test_design", PLAIN);
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(refused.result)).toContain("D1 has no scenario");
    expect((await tools(true).call("aqa", "test_design", WITH)).ok).toBe(true);
  });

  it("the scenario changes nothing a rule reads: the design parses to the same items", () => {
    expect(parseDesign(WITH)).toEqual(parseDesign(PLAIN));
  });
});

describe("before a person is asked", () => {
  const call = (args: Record<string, unknown>) => ({ toolName: "aqa.test_design", args });
  it("off: a design without scenarios goes to the reviewer as before", () => {
    const refuse = makeStoryRefusal({ testTypes: ["functional"] });
    expect(refuse(call(PLAIN), PREFLIGHT)).toBeUndefined();
  });
  it("on: it is sent back with what to add, and passes once each item has its scenario", () => {
    const refuse = makeStoryRefusal({ testTypes: ["functional"], designScenarios: true });
    expect(refuse(call(PLAIN), PREFLIGHT)).toContain("D1 has no scenario");
    expect(refuse(call(WITH), PREFLIGHT)).toBeUndefined();
  });
});

describe("what the reviewer reads", () => {
  it("is the scenario, step by step", () => {
    const p = plainApproval({
      summary: "Approve 1 call: aqa.test_design",
      calls: [{ toolName: "aqa.test_design", args: WITH }],
    });
    const found = JSON.stringify(p);
    expect(found).toContain("AC-1: Remove takes the item out of the cart");
    expect(found).toContain("When I choose Remove for the Backpack");
  });
});
