import { describe, it, expect } from "vitest";
import {
  parseDesign,
  validateDesign,
  traceProblems,
  scenarioDesignTags,
  specMarkers,
  renderDesign,
  type StoryFacts,
} from "../src/design/test-design.js";
import { makeStoryRefusal } from "../src/skills/story-rules.js";
import { renderApproval } from "../src/runtime/render-approval.js";
import type { AnyRunEvent } from "../src/types.js";

const FACTS: StoryFacts = {
  acceptanceCriteria: ["AC-1", "AC-2", "AC-3", "AC-4"],
  bugs: [
    { id: 48, state: "Active", title: "Error message persists" },
    { id: 49, state: "New", title: "Whitespace in password" },
    { id: 50, state: "Resolved", title: "Session token survives logout" },
  ],
  tasks: [45, 46, 47],
};
const ALL = ["functional", "security", "accessibility", "confirmation"] as const;

const item = (over: Record<string, unknown>): Record<string, unknown> => ({
  type: "functional",
  technique: "equivalence-partitioning",
  conditions: ["x"],
  expected: "y",
  source: "AC-1",
  ...over,
});

const GOOD = {
  items: [
    item({
      id: "D1",
      covers: "AC-1",
      technique: "state-transition",
      conditions: ["the user clicks Logout"],
      expected: "the account menu offers Login; the session token is gone",
    }),
    item({ id: "D2", covers: "AC-2", source: "AC-2" }),
    item({ id: "D3", covers: "AC-3a", technique: "boundary-value-analysis", source: "AC-3" }),
    item({ id: "D4", covers: "AC-4", source: "AC-4" }),
    item({
      id: "D5",
      covers: "AC-4",
      type: "security",
      technique: "equivalence-partitioning",
      source: "AC-4",
    }),
    item({
      id: "D6",
      covers: "story",
      type: "accessibility",
      technique: "checklist-based",
      source: "comment",
    }),
    item({
      id: "D7",
      covers: "bug #48",
      type: "confirmation",
      technique: "state-transition",
      conditions: ["log out, then call the API with the old token"],
      expected: "the logout completes; the old token is rejected",
      source: "bug #48",
      expectFail: true,
    }),
    item({
      id: "D8",
      covers: "bug #50",
      type: "confirmation",
      technique: "state-transition",
      conditions: ["log out, then reload"],
      expected: "the page shows Login; the token is not restored",
      source: "bug #50",
    }),
  ],
  excluded: [{ what: "bug #49", reason: "New: an unconfirmed claim" }],
};

describe("validateDesign — checked against what stage 1 read", () => {
  it("accepts a complete design", () => {
    expect(validateDesign(parseDesign(GOOD), FACTS, ALL)).toEqual([]);
  });

  it("requires expectFail on an Active bug's test", () => {
    const d = parseDesign({
      ...GOOD,
      items: GOOD.items.map((i) => (i["id"] === "D7" ? { ...i, expectFail: false } : i)),
    });
    expect(validateDesign(d, FACTS, ALL).join("\n")).toContain("bug #48 is Active");
  });

  it("refuses an expectation with no source — the logout-URL mistake", () => {
    const d = parseDesign({
      ...GOOD,
      items: [...GOOD.items, item({ id: "D9", covers: "AC-1", source: "it usually does" })],
    });
    expect(validateDesign(d, FACTS, ALL).join("\n")).toContain(
      "names no criterion, task, bug or comment",
    );
  });

  it("requires every criterion, bug and in-scope type to be accounted for", () => {
    const d = parseDesign({ items: [item({ id: "D1", covers: "AC-1" })], excluded: [] });
    const p = validateDesign(d, FACTS, ALL).join("\n");
    expect(p).toContain("AC-2 has no functional, accessibility or security test");
    expect(p).toContain("bug #49 [New] is neither tested nor listed");
    expect(p).toContain('{"what": "bug #49", "reason": "<why not>"}');
    expect(p).toContain('test type "security" is in scope but has no item');
  });

  it("reads an exclusion written for a reader, not for a parser", () => {
    // 20260922T230624Z: the design DID exclude bug #49, with a good reason,
    // and was sent back six times because the text carried the bug's title.
    const d = parseDesign({
      ...GOOD,
      items: GOOD.items.filter((i) => i["covers"] !== "bug #50"),
      excluded: [
        {
          what: "bug #49 [New] — Leading and trailing whitespace in the password",
          reason: "an unconfirmed claim",
        },
        {
          what: "bug #50 (Resolved) — session token survives logout",
          reason: "belongs to the Logout story",
        },
      ],
    });
    expect(validateDesign(d, FACTS, ALL)).toEqual([]);
  });

  it("lets an accessibility item name the config as its source", () => {
    const d = parseDesign({
      ...GOOD,
      items: GOOD.items.map((i) =>
        i["id"] === "D6" ? { ...i, source: "agent.test_types (WCAG A/AA)" } : i,
      ),
    });
    expect(validateDesign(d, FACTS, ALL)).toEqual([]);
  });

  it("accepts a type left out with a reason", () => {
    const d = parseDesign({
      items: GOOD.items.filter((i) => i["type"] !== "accessibility"),
      excluded: [
        ...GOOD.excluded,
        { what: "accessibility testing — not this sprint", reason: "axe not installed" },
      ],
    });
    expect(validateDesign(d, FACTS, ALL)).toEqual([]);
  });

  it("refuses items for unknown criteria, bugs, and types out of scope", () => {
    const d = parseDesign({
      ...GOOD,
      items: [
        ...GOOD.items,
        item({ id: "D9", covers: "AC-7", source: "AC-7" }),
        item({ id: "D10", covers: "bug #99", type: "confirmation", source: "bug #99" }),
      ],
    });
    const p = validateDesign(d, FACTS, [
      "functional",
      "security",
      "accessibility",
      "confirmation",
    ]).join("\n");
    expect(p).toContain("covers AC-7, which is not one of the story's criteria");
    expect(p).toContain("bug #99, which is not one of the open bugs");
    const q = validateDesign(parseDesign(GOOD), FACTS, ["functional", "confirmation"]).join("\n");
    expect(q).toContain('type "security" is not in scope');
  });
});

describe("tracing the tests on disk to the design", () => {
  const feature = [
    "Feature: Login",
    "  @ac:1 @design:D1",
    "  Scenario: AC-1 signs in",
    "    When x",
    "  @ac:1 @bug:48 @design:D7",
    "  Scenario: bug 48 error clears",
    "    When y",
    "  @ac:2",
    "  Scenario: AC-2 untagged",
  ].join("\n");

  it("reads design tags per scenario", () => {
    expect(scenarioDesignTags(feature).map((s) => s.designs)).toEqual([["D1"], ["D7"], []]);
  });

  it("finds whether the test under each tag carries test.fail", () => {
    const spec = [
      "  // @ac:1 @design:D1",
      '  test("AC-1", async () => {});',
      "  // @ac:1 @bug:48 @design:D7",
      '  test("bug 48", async () => { test.fail(true, "Bug #48 Active"); });',
    ].join("\n");
    expect([...specMarkers(spec)]).toEqual([
      ["D1", false],
      ["D7", true],
    ]);
  });

  it("reports untested items, untagged scenarios, and an unmarked Active-bug test", () => {
    const d = parseDesign(GOOD);
    const spec = "  // @design:D7\n  test('bug 48', async () => {});";
    const t = traceProblems(
      d,
      [{ path: "features/login.feature", text: feature }],
      [{ path: "tests/l.spec.ts", text: spec }],
    );
    expect(t.untested).toContain("D2 (AC-2)");
    expect(t.untagged).toEqual(['features/login.feature: "AC-2 untagged"']);
    expect(t.unmarked).toEqual(["D7 (bug #48)"]);
  });
});

describe("design-first, enforced before the call", () => {
  const base = { tool: "agentic-qa" as const, runId: "r", timestamp: 1 };
  let n = 100;
  const pair = (
    server: string,
    toolName: string,
    args: Record<string, unknown>,
    result: unknown,
  ): AnyRunEvent[] => {
    const id = ++n;
    return [
      { ...base, eventId: id, kind: "call", payload: { server, toolName, args, startedAt: 0 } },
      {
        ...base,
        eventId: ++n,
        kind: "observation",
        payload: { eventIdOfCall: id, ok: true, result, artefacts: [], durationMs: 1 },
      },
    ] as AnyRunEvent[];
  };
  const preflight = pair(
    "aqa",
    "story_context",
    {},
    { kind: "preflight", summary: {}, text: "", facts: FACTS },
  );
  const refuse = makeStoryRefusal({ testTypes: ALL });

  it("refuses to RUN the suite before a design is approved", () => {
    // A spec left on disk by an earlier run let the whole design step be
    // skipped (20260923T230115Z).
    expect(
      refuse({ toolName: "pw.run_tests", args: { spec: "tests/x.spec.ts" } }, preflight),
    ).toContain("no test design has been approved yet");
  });

  it("refuses a feature file, a scaffold or a test case before a design is approved", () => {
    expect(
      refuse(
        { toolName: "fs.write_file", args: { path: "features/login.feature", content: "" } },
        preflight,
      ),
    ).toContain("no test design has been approved yet");
    expect(refuse({ toolName: "bdd2pw.scaffold", args: { feature: "f" } }, preflight)).toContain(
      "no test design",
    );
    expect(
      refuse(
        { toolName: "ado.testplan_test_case_write", args: { action: "create", title: "AC-1" } },
        preflight,
      ),
    ).toContain("no test design");
  });

  it("sends back a design with problems, listing them, before anyone is asked", () => {
    const r = refuse(
      { toolName: "aqa.test_design", args: { items: [item({ id: "D1", covers: "AC-1" })] } },
      preflight,
    );
    expect(r).toContain("problem(s)");
    expect(r).toContain("AC-2 has no functional, accessibility or security test");
  });

  it("lets a valid design through, and writes after it is recorded", () => {
    expect(refuse({ toolName: "aqa.test_design", args: GOOD }, preflight)).toBeUndefined();
    const after = [...preflight, ...pair("aqa", "test_design", GOOD, { recorded: true, items: 8 })];
    expect(refuse({ toolName: "bdd2pw.scaffold", args: { feature: "f" } }, after)).toBeUndefined();
  });

  it("without test types in scope, there is no design stage", () => {
    expect(
      makeStoryRefusal({})({ toolName: "bdd2pw.scaffold", args: { feature: "f" } }, []),
    ).toBeUndefined();
  });
});

describe("the design at the approval prompt", () => {
  it("reads as one line per test, with type, technique, expectation and source", () => {
    const out = renderApproval([{ toolName: "aqa.test_design", args: GOOD }]);
    expect(out).toContain("Approve: 1 test design");
    expect(out).toContain(
      "TEST DESIGN — 8 item(s): functional 4 · security 1 · accessibility 1 · confirmation 2",
    );
    expect(out).toContain(
      "D7 bug #48 — confirmation, state-transition — EXPECTED TO FAIL (Active bug)",
    );
    expect(out).toContain("bug #49 — New: an unconfirmed claim");
    expect(renderDesign(parseDesign(GOOD)).some((l) => l.includes("(from AC-2)"))).toBe(true);
  });
});

describe("one file per epic, tagged by story", () => {
  const facts = {
    ...FACTS,
    story: { id: 1, title: "Login with valid credentials" },
    epic: { id: 42, title: "Customer account access" },
  };

  it("names the feature and spec after the epic", async () => {
    const { featurePathFor, specPathFor } = await import("../src/design/test-design.js");
    expect(featurePathFor(facts)).toBe("features/epic-42-customer-account-access.feature");
    expect(specPathFor(facts)).toBe("tests/epic-42-customer-account-access.spec.ts");
  });

  it("reads which story each scenario belongs to", async () => {
    const { scenarioStoryTags, storiesIn } = await import("../src/design/test-design.js");
    const feature = [
      "Feature: Customer account access",
      "  @story:1 @ac:1 @design:D1",
      "  Scenario: AC-1 signs in",
      "  @story:44 @ac:1",
      "  Scenario: AC-1 logs out",
    ].join("\n");
    expect(scenarioStoryTags(feature).map((s) => s.stories)).toEqual([[1], [44]]);
    expect([...storiesIn(feature)]).toEqual([1, 44]);
  });

  it("picks one story's test titles out of the shared spec", async () => {
    const { storyTestTitles } = await import("../src/design/test-design.js");
    const spec = [
      "  // @story:1 @ac:1",
      '  test("AC-1 signs in", async () => {});',
      "  // @story:44 @ac:1",
      '  test("AC-1 logs out", async () => {});',
    ].join("\n");
    expect([...storyTestTitles(spec, 1)]).toEqual(["AC-1 signs in"]);
    expect([...storyTestTitles(spec, 44)]).toEqual(["AC-1 logs out"]);
  });
});

describe("a story with no acceptance criteria", () => {
  const FACTS_NO_AC = { ...FACTS, acceptanceCriteria: [] };
  const derived = (over: Record<string, unknown> = {}) => ({
    id: "D1",
    covers: "story",
    type: "functional",
    technique: "state-transition",
    conditions: ["signed-in user clicks Logout"],
    expected: "the session ends and the token is removed",
    source: "story description",
    ...over,
  });

  it("lets the design cover the story and cite its description", () => {
    const d = parseDesign({
      items: [derived()],
      excluded: [
        { what: "bug #48", reason: "another story" },
        { what: "bug #49", reason: "unconfirmed" },
        { what: "bug #50", reason: "tested elsewhere" },
        { what: "security", reason: "nothing implied" },
        { what: "accessibility", reason: "not this run" },
        { what: "confirmation", reason: "no bug applies" },
      ],
    });
    expect(validateDesign(d, FACTS_NO_AC, ALL)).toEqual([]);
  });

  it("still refuses an expectation with no written source", () => {
    const d = parseDesign({
      items: [derived({ source: "it usually works that way" })],
      excluded: [],
    });
    expect(validateDesign(d, FACTS_NO_AC, ALL).join("\n")).toContain("names no criterion");
  });

  it("still wants at least one functional test", () => {
    const d = parseDesign({
      items: [
        derived({
          type: "accessibility",
          technique: "checklist-based",
          source: "agent.test_types (WCAG A/AA)",
        }),
      ],
      excluded: [],
    });
    expect(validateDesign(d, FACTS_NO_AC, ALL).join("\n")).toContain(
      "at least one functional item",
    );
  });

  it("warns the reviewer at the top of the prompt", () => {
    const out = renderApproval([
      { toolName: "aqa.test_design", args: { items: [derived()], excluded: [] } },
    ]);
    expect(out).toContain("THIS STORY HAS NO ACCEPTANCE CRITERIA");
  });
});

describe("a state-transition test proves the action happened", () => {
  it("wants an assertion for the action as well as for the state", async () => {
    const { shapeProblems } = await import("../src/design/test-design.js");
    const item = {
      id: "D1-44",
      covers: "story",
      type: "functional" as const,
      technique: "state-transition" as const,
      conditions: ["signed in"],
      expected: "token cleared",
      source: "story description",
    };
    const onlyTheState = 'await page.click("#logout"); expect(token).toBeNull();';
    expect(shapeProblems(item, onlyTheState).join(" ")).toContain(
      "needs an assertion that the action took effect",
    );
    const both =
      'await page.click("#logout"); await expect(page).toHaveURL(/#\\//); expect(token).toBeNull();';
    expect(shapeProblems(item, both)).toEqual([]);
  });
});

describe("state transition means an action (20261019T155404Z)", () => {
  it("sends back a state-transition test that performs no action (20261019T200105Z)", async () => {
    const { shapeProblems } = await import("../src/design/test-design.js");
    const item = {
      id: "D3",
      covers: "AC-3",
      type: "functional" as const,
      technique: "state-transition" as const,
      conditions: ["Home page is loaded on page 1", "Page 2 button is clicked"],
      expected: "the page 2 control carries the active marker; the page 1 control no longer does",
      source: "AC-3",
    };
    const body = "await page.goto('/'); await expect.poll(async () => isActive(1)).toBe(true);";
    expect(shapeProblems(item, body).join(" ")).toContain("performs no action");
  });

  it("counts navigation as the action when the design names navigation and nothing else (20261024T175506Z)", async () => {
    const { shapeProblems } = await import("../src/design/test-design.js");
    const item = {
      id: "D7",
      covers: "AC-2",
      type: "functional" as const,
      technique: "state-transition" as const,
      conditions: ["User is not signed in", "User navigates directly to the product list URL"],
      expected:
        "The browser is redirected to the sign-in page; an error saying sign-in is needed is shown",
      source: "AC-2",
    };
    const body =
      "await page.goto('/inventory.html'); await expect(page).toHaveURL(/\\/$/); await expect(page.getByText('logged in')).toBeVisible();";
    expect(shapeProblems(item, body)).toEqual([]);
    // Still a gap when the test asserts only one half after the navigation.
    const half = "await page.goto('/inventory.html'); await expect(page).toHaveURL(/\\/$/);";
    expect(shapeProblems(item, half).join(" ")).toContain("needs an assertion");
  });

  it("quotes the design's expectation and never suggests an address check", async () => {
    const { shapeProblems } = await import("../src/design/test-design.js");
    const item = {
      id: "D4",
      covers: "AC-3",
      type: "functional" as const,
      technique: "state-transition" as const,
      conditions: ["page 2 is selected"],
      expected: "The page 2 control is marked as the current page; page 1 control is not",
      source: "AC-3",
    };
    const msg = shapeProblems(
      item,
      "await page2.click(); await expect(activeLi).toBeVisible();",
    ).join(" ");
    expect(msg).toContain(
      '"The page 2 control is marked as the current page; page 1 control is not"',
    );
    expect(msg).not.toMatch(/URL changed/);
  });

  it("asks a state-transition item for the action's effect as well as the end state", async () => {
    const { validateDesign } = await import("../src/design/test-design.js");
    const one = validateDesign(
      {
        items: [
          {
            id: "D2",
            covers: "AC-1",
            type: "functional",
            technique: "state-transition",
            conditions: ["page 2 is clicked"],
            expected:
              "The product list changes to a different set of products after clicking page 2",
            source: "AC-1",
          },
        ],
        excluded: [],
      },
      { acceptanceCriteria: ["AC-1: pages"], bugs: [], tasks: [] },
      ["functional"],
    );
    expect(one.join(" ")).toContain("names two things");
  });

  it("sends back a state-transition item that names no action", async () => {
    const { validateDesign } = await import("../src/design/test-design.js");
    const problems = validateDesign(
      {
        items: [
          {
            id: "D1",
            covers: "AC-1",
            type: "functional",
            technique: "state-transition",
            conditions: ["Home page is loaded", "Product list is visible"],
            expected: "Each product card shows a name, a price, and an image",
            source: "AC-1",
          },
        ],
        excluded: [],
      },
      { acceptanceCriteria: ["AC-1: list"], bugs: [], tasks: [] },
      ["functional"],
    );
    expect(problems.join(" ")).toContain('use "equivalence-partitioning"');
  });
});

describe("a test may not catch its own failure", () => {
  it("flags a try/catch fallback around an action", async () => {
    const { shapeProblems } = await import("../src/design/test-design.js");
    const item = {
      id: "D1-44",
      covers: "story",
      type: "functional" as const,
      technique: "state-transition" as const,
      conditions: ["signed in"],
      expected: "logged out",
      source: "story description",
    };
    const withFallback =
      'try { await link.click(); } catch { await page.goto("/#/logout"); } await expect(page).toHaveURL(/#\\//); expect(token).toBeNull();';
    expect(shapeProblems(item, withFallback).join(" ")).toContain("catches its own failure");
  });
});

describe("expect.poll counts as an assertion (20261019T181040Z)", () => {
  it("does not send back a state-transition test whose checks are expect.poll", async () => {
    const { shapeProblems, assertionsOf } = await import("../src/design/test-design.js");
    const item = {
      id: "D2",
      covers: "AC-2",
      type: "functional" as const,
      technique: "state-transition" as const,
      conditions: ["page 2 is clicked"],
      expected: "the page 2 control becomes active; a different set of products is shown",
      source: "AC-2",
    };
    const body = [
      "await page2Button.click();",
      "await expect",
      "  .poll(async () => isActive())",
      "  .toBe(true);",
      'await expect(page.getByRole("heading", { name: "Combination Pliers" })).toBeHidden();',
    ].join("\n");
    expect(shapeProblems(item, body)).toEqual([]);
    expect(assertionsOf(body)).toHaveLength(2);
  });
});

// 20261209T164224Z-e6041020 (SCRUM-47, Jira): the run was started with only "functional"
// ticked, the model added items for two open bugs, and was sent back six times between
// 'type "confirmation" is not in scope' and 'covers a bug, so its type must be "confirmation"'.
describe("validateDesign — a bug's test when confirmation is not in scope for the run", () => {
  const ONLY_FUNCTIONAL = ["functional"] as const;
  const acs = ["AC-1", "AC-2", "AC-3", "AC-4"].map((ac, i) =>
    item({ id: `D${i + 1}`, covers: ac, source: ac }),
  );
  const forBug = (type: string): Record<string, unknown> =>
    item({
      id: "D5",
      covers: "bug #48",
      type,
      technique: "state-transition",
      conditions: ["log out, then call the API with the old token"],
      expected: "the logout completes; the old token is rejected",
      source: "bug #48",
      expectFail: true,
    });
  const excluded = [
    { what: "bug #49", reason: "not this story" },
    { what: "bug #50", reason: "not this story" },
  ];

  it("says one thing, with the way out, whichever type the item was given", () => {
    for (const type of ["confirmation", "functional"]) {
      const p = validateDesign(
        parseDesign({ items: [...acs, forBug(type)], excluded }),
        FACTS,
        ONLY_FUNCTIONAL,
      );
      expect(p).toHaveLength(1);
      expect(p[0]).toContain("D5: covers bug #48");
      expect(p[0]).toContain('"confirmation" test, which is not in scope for this run');
      expect(p[0]).toContain(
        '{"what": "bug #48", "reason": "confirmation tests are not in scope for this run"}',
      );
      expect(p.join("\n")).not.toContain("so its type must be");
      expect(p.join("\n")).not.toContain("is not in scope for this project");
    }
  });

  it("is satisfied by doing what it says", () => {
    const d = parseDesign({
      items: acs,
      excluded: [
        ...excluded,
        { what: "bug #48", reason: "confirmation tests are not in scope for this run" },
      ],
    });
    expect(validateDesign(d, FACTS, ONLY_FUNCTIONAL)).toEqual([]);
  });

  it("does not offer a test for a bug nobody mentioned, only the exclusion", () => {
    const p = validateDesign(parseDesign({ items: acs, excluded }), FACTS, ONLY_FUNCTIONAL);
    expect(p).toHaveLength(1);
    expect(p[0]).toContain('bug #48 [Active] is not listed in "excluded"');
    expect(p[0]).not.toContain("add an item covering");
  });

  it("changes nothing when confirmation is in scope", () => {
    const p = validateDesign(
      parseDesign({ items: [...acs, forBug("functional")], excluded }),
      FACTS,
      ["functional", "confirmation"],
    ).join("\n");
    expect(p).toContain('covers bug #48, so its type must be "confirmation"');
  });
});
