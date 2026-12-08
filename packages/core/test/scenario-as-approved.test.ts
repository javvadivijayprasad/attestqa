import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvedScenarios, strayFromApproved } from "../src/design/scenario.js";
import { storyRefusal } from "../src/skills/story-rules.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * The scenario written to the feature file keeps what a person approved
 * (3.1.0). From run 20261207T231024Z-46030010 (story 211, SauceDemo): the
 * design below was approved, and the feature file written next had no Given
 * step in any scenario, so no test opened the page and all twelve failed.
 */
const item = (id: string, ac: string, title: string, steps: string[]) => ({
  id,
  covers: ac,
  type: "functional",
  technique: "equivalence-partitioning",
  conditions: ["the sign-in page is open"],
  expected: "the customer stays on the sign-in page and a message is shown",
  source: ac,
  scenario: { title, steps },
});
// The approved scenarios of that run, as recorded.
const DESIGN = {
  items: [
    item("D1", "AC-1", "AC-1 password left empty names the missing field", [
      "Given I am on the sign-in page",
      'When I find the Username field and enter "standard_user"',
      "And I leave the Password field empty",
      'And I click "Login"',
      'Then the page displays "Epic sadface: Password is required"',
    ]),
    item("D3", "AC-3", "AC-3 locked account is refused with locked message", [
      "Given I am on the sign-in page",
      'When I find the Username field and enter "locked_out_user"',
      'And I find the Password field and enter "[AQA_APP_PASS]"',
      'And I click "Login"',
      'Then the page displays "Epic sadface: Sorry, this user has been locked out."',
    ]),
  ],
};

/** The same design as it is with `design_scenarios` off. */
const PLAIN = {
  items: DESIGN.items.map((it) => {
    const copy: Record<string, unknown> = { ...it };
    delete copy["scenario"];
    return copy;
  }),
};

const base = { tool: "attestqa", runId: "r", timestamp: 1 };
const designed = (args: Record<string, unknown>): AnyRunEvent[] =>
  [
    {
      ...base,
      eventId: 1,
      kind: "call",
      payload: { server: "aqa", toolName: "test_design", args, startedAt: 0 },
    },
    {
      ...base,
      eventId: 2,
      kind: "observation",
      payload: { eventIdOfCall: 1, ok: true, result: {}, artefacts: [], durationMs: 1 },
    },
  ] as unknown as AnyRunEvent[];

const PATH = "features/epic-105-signing-in.feature";
const TAGS = (n: number, d: string) =>
  `  @story:211 @ac:${n} @design:${d} @type:functional @technique:equivalence-partitioning`;
const feature = (d1: string[], d3: string[], head: string[] = []) =>
  [
    "Feature: Signing in",
    "",
    ...head,
    TAGS(1, "D1"),
    "  Scenario: AC-1 Password left empty names the missing field",
    ...d1.map((s) => `    ${s}`),
    "",
    TAGS(3, "D3"),
    "  Scenario: AC-3 Locked account is refused with a locked message",
    ...d3.map((s) => `    ${s}`),
    "",
  ].join("\n");

// Event 73 of the run: what was written.
const WRITTEN_D1 = [
  'When I find the Username field and enter "standard_user"',
  "And I leave the Password field empty",
  'And I click "Login"',
  "Then the URL does not change",
  'And the page displays "Epic sadface: Password is required"',
];
const WRITTEN_D3 = [
  'When I find the Username field and enter "locked_out_user"',
  'And I find the Password field and enter "AQA_APP_PASS"',
  'And I click "Login"',
  'Then the page displays "Epic sadface: Sorry, this user has been locked out."',
];
// The same with the approved Given, and the steps reworded as the run later reworded them.
const GOOD_D1 = [
  "Given I am on the sign-in page",
  'When I enter "standard_user" into the Username field',
  "And I leave the Password field empty",
  'And I click "Login"',
  'Then the page displays "Epic sadface: Password is required"',
];
const GOOD_D3 = [
  "Given I am on the sign-in page",
  'When I enter "locked_out_user" into the Username field',
  'And I enter "AQA_APP_PASS" into the Password field',
  'And I click "Login"',
  'Then the page displays "Epic sadface: Sorry, this user has been locked out."',
];

const write = (content: string, events = designed(DESIGN), workspaceDir?: string) =>
  storyRefusal(
    { toolName: "fs.write_file", args: { path: PATH, content } },
    events,
    workspaceDir ? { workspaceDir } : {},
  );

describe("the approved scenarios are read from the ledger", () => {
  it("by design item, and none when the design has no scenarios", () => {
    const got = approvedScenarios(designed(DESIGN));
    expect([...got.keys()]).toEqual(["D1", "D3"]);
    expect(got.get("D1")?.steps[0]).toBe("Given I am on the sign-in page");
    expect(approvedScenarios(designed(PLAIN)).size).toBe(0);
    expect(approvedScenarios([]).size).toBe(0);
  });

  it("from the design a route carried over, when this run approved none", () => {
    const route = {
      ...base,
      eventId: 1,
      kind: "route",
      payload: { because: { carriedDesign: { runId: "earlier", fingerprint: "f", args: DESIGN } } },
    } as unknown as AnyRunEvent;
    expect(approvedScenarios([route]).get("D3")?.steps).toHaveLength(5);
  });
});

describe("a feature write is held to the approved scenario", () => {
  it("the write the run made, without the approved Given, is refused and told the steps", () => {
    const said = write(feature(WRITTEN_D1, WRITTEN_D3));
    expect(said).toContain(
      '"AC-1 Password left empty names the missing field" is not the scenario that was approved for D1',
    );
    expect(said).toContain('it has no Given step (approved: "Given I am on the sign-in page")');
    expect(said).toContain(
      "    Given I am on the sign-in page\n    When I find the Username field",
    );
    expect(said).toContain("submit the design again");
  });

  it("with the Given kept it is allowed: steps reworded, a check added, the password's name without brackets", () => {
    expect(write(feature(GOOD_D1, GOOD_D3))).toBeUndefined();
    expect(
      write(feature([...GOOD_D1, 'And the page displays "Swag Labs"'], GOOD_D3)),
    ).toBeUndefined();
  });

  it("a Given in the feature's Background counts for every scenario", () => {
    const head = ["  Background:", "    Given I am on the sign-in page", ""];
    expect(write(feature(WRITTEN_D1, WRITTEN_D3, head))).toBeUndefined();
  });

  it("a changed value is refused", () => {
    const other = GOOD_D1.map((s) => s.replace("standard_user", "problem_user"));
    expect(write(feature(other, GOOD_D3))).toContain(
      'it does not have the approved value "standard_user"',
    );
  });

  it("a dropped check is refused", () => {
    const two = {
      items: [
        {
          ...DESIGN.items[0],
          scenario: {
            title: "t",
            steps: [...(DESIGN.items[0]?.scenario.steps ?? []), "And the Username field is red"],
          },
        },
        DESIGN.items[1],
      ],
    };
    expect(write(feature(GOOD_D1, GOOD_D3), designed(two))).toContain(
      "it has 1 Then step(s) where 2 were approved",
    );
  });

  it("is silent when the design carries no scenarios (design_scenarios off)", () => {
    expect(write(feature(WRITTEN_D1, WRITTEN_D3), designed(PLAIN))).toBeUndefined();
  });

  it("a scenario already in the file as it stands is not judged again", () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-asapproved-"));
    mkdirSync(join(ws, "features"), { recursive: true });
    // On disk from before: D1 without its Given. This write changes only D3.
    writeFileSync(join(ws, PATH), feature(WRITTEN_D1, WRITTEN_D3));
    expect(write(feature(WRITTEN_D1, GOOD_D3), designed(DESIGN), ws)).toBeUndefined();
    expect(write(feature(WRITTEN_D1, WRITTEN_D3.slice(0, 3)), designed(DESIGN), ws)).toContain(
      "approved for D3",
    );
  });
});

describe("what counts as lost", () => {
  const approved = { title: "t", steps: DESIGN.items[0]?.scenario.steps ?? [] };
  it("nothing, when every part and value is there", () => {
    expect(strayFromApproved(approved, GOOD_D1)).toEqual([]);
  });
  it("a missing part, said with the approved step", () => {
    expect(strayFromApproved(approved, WRITTEN_D1)).toEqual([
      'it has no Given step (approved: "Given I am on the sign-in page")',
    ]);
  });
  it("an And is counted with the step before it", () => {
    const thens = { title: "t", steps: ["When I look", "Then a is shown", "And b is shown"] };
    expect(strayFromApproved(thens, ["When I look", "Then a is shown"])).toEqual([
      "it has 1 Then step(s) where 2 were approved",
    ]);
  });
});
