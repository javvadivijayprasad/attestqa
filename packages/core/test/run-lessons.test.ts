import { describe, it, expect } from "vitest";
import { classifyFailure, triageRun } from "../src/triage/classify.js";
import { applyRepetition } from "../src/triage/step.js";
import { coverageOf, type TestDesign } from "../src/design/test-design.js";
import { blockedOriginLine, liveLine } from "../src/cli.js";
import { askedFor, rankCandidates } from "../src/heal/locator.js";
import { shapeProblems, testsByTitle, validateDesign } from "../src/design/test-design.js";
import { isKnownBroken } from "../src/design/ids.js";
import { testsPreExisted } from "../src/route/route.js";
import { FsTools, nearest } from "../src/mcp/adapters/fs.js";
import { sameSelectorFailures } from "../src/mcp/adapters/heal.js";
import { withoutBrowserLogs } from "../src/mcp/adapters/pw.js";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendOnlyAfterReroute,
  appendOnlySpec,
  fallbackInATest,
  writesMaskedValue,
  storyRefusal,
  knownBugMarkers,
  lockedScenarios,
  misattributedKnownBug,
} from "../src/skills/story-rules.js";
import type { AnyRunEvent, TriagePayload } from "../src/types.js";

/**
 * Lessons from the first Jira runs against Juice Shop (SCRUM-8, 2026-10-11),
 * each pinned with the failure text the run actually produced.
 */

const HOOK_TIMEOUT = 'Test timeout of 30000ms exceeded while running "beforeEach" hook.';
const BAD_SELECTOR =
  'Error: locator.click: Unexpected token "" while parsing css selector "". Did you mean to CSS.escape it?';

describe("triage: failures that never reached the product", () => {
  it("calls a setup-hook failure environmental, not a flake that becomes a defect", () => {
    const v = classifyFailure({ testId: "AC-1: logout", message: HOOK_TIMEOUT });
    expect(v.category).toBe("environmental");
    expect(v.confidence).toBeGreaterThanOrEqual(0.9);
    expect(v.rationale).toMatch(/setup hook failed/i);
    // Every test failing in setup means nothing measured the product.
    const run = triageRun([
      { testId: "a", message: HOOK_TIMEOUT },
      { testId: "b", message: HOOK_TIMEOUT },
    ]);
    expect(run.runLevel).toBe("environmental");
  });

  it("calls an invalid selector the test's fault, and keeps it so when it repeats", () => {
    const v = classifyFailure({ testId: "AC-2: home page", message: BAD_SELECTOR });
    expect(v.category).toBe("flake");
    expect(v.rationale).toMatch(/^The test's own code is invalid/);
    const history = [{ verdicts: [v] } as unknown as TriagePayload];
    const [again] = applyRepetition([v], history);
    expect(again?.category).toBe("flake"); // not upgraded to real-defect
  });

  it("calls a page torn down mid-action a stale flake, not a defect (pw-self-heal's stale class)", () => {
    const v = classifyFailure({
      testId: "AC-2: home after logout",
      message:
        "page.evaluate: Execution context was destroyed, most likely because of a navigation",
    });
    expect(v.category).toBe("flake");
    expect(v.confidence).toBeGreaterThanOrEqual(0.85);
    expect(v.rationale).toMatch(/^The page or element was torn down mid-action/);
  });

  it("still upgrades an ordinary repeating timeout to a defect candidate", () => {
    const v = classifyFailure({
      testId: "t",
      message: "locator.click: Timeout 5000ms exceeded. waiting for locator('#x')",
    });
    expect(v.category).toBe("flake");
    const [again] = applyRepetition([v], [{ verdicts: [v] } as unknown as TriagePayload]);
    expect(again?.category).toBe("real-defect");
  });
});

describe("the live line says what triage actually knows", () => {
  const ev = (verdicts: unknown[], quarantined: string[] = []) =>
    ({ kind: "triage", payload: { verdicts, quarantined } }) as unknown as AnyRunEvent;

  it("calls a confident verdict on a test that never passed unproven, not a product defect", () => {
    const line = liveLine(
      ev([{ test: "s › new test", category: "real-defect", confidence: 0.4, rationale: "x" }]),
    );
    expect(line).toMatch(/1 new test failing that has never passed/);
    expect(line).not.toMatch(/product defect/);
  });

  it("does not present a no-pattern default as a product defect", () => {
    const line = liveLine(ev([{ category: "real-defect", confidence: 0.1, rationale: "x" }]));
    expect(line).toMatch(/matched no known failure pattern/);
    expect(line).not.toMatch(/look like a product defect/);
  });

  it("keeps the product-defect wording for a real match, and names test-code faults", () => {
    const line = liveLine(
      ev(
        [
          {
            test: "s › a proven test",
            category: "real-defect",
            confidence: 0.6,
            rationale: "assertion",
          },
          { category: "flake", confidence: 0.9, rationale: "The test's own code is invalid (…)" },
        ],
        ["s › a proven test"],
      ),
    );
    expect(line).toMatch(/1 looks like a product defect/);
    expect(line).toMatch(/1 looks like the test's fault/);
  });
});

describe("coverage: same criterion, different type of test", () => {
  const feature = [
    "Feature: Customer account access",
    "  @story:SCRUM-8 @ac:1 @design:D1 @type:functional",
    "  Scenario: AC-1: Logout offers Login again",
    "    Given x",
  ].join("\n");
  const design = {
    items: [
      {
        id: "D1",
        covers: "AC-1",
        type: "functional",
        technique: "state-transition",
        conditions: [],
        expected: "",
        source: "AC-1",
      },
      {
        id: "D3",
        covers: "AC-1",
        type: "security",
        technique: "state-transition",
        conditions: [],
        expected: "",
        source: "task SCRUM-9",
      },
    ],
    excluded: [],
  } as unknown as TestDesign;

  it("does not report a security item as tested by a functional scenario", () => {
    const c = coverageOf(design, { featureText: feature, story: "SCRUM-8" });
    expect(c.get("D1")?.how).toBe("criterion");
    expect(c.has("D3")).toBe(false);
  });

  it("still matches when the scenario names no type at all", () => {
    const untyped = feature.replace(" @type:functional", "");
    const c = coverageOf(design, { featureText: untyped, story: "SCRUM-8" });
    expect(c.has("D3")).toBe(true);
  });
});

describe("heal: the selector that failed, and a name that differs only in spacing", () => {
  const snapshot = [
    '- heading "Login" [level=1] [ref=e52]',
    '- textbox "Text field for the login email" [ref=e60]',
    '- button "Button to display the password" [ref=e70] [cursor=pointer]',
    '- button "Login" [ref=e77]:',
    "  - generic [ref=e79]: Log in",
    '- button "Open Sidenav" [ref=e8] [cursor=pointer]',
  ].join("\n");

  it("reads role and name from a getByRole selector", () => {
    expect(askedFor("getByRole('button', { name: 'Log in' })")).toEqual({
      role: "button",
      name: "Log in",
    });
    expect(askedFor("getByLabel('Password')")).toEqual({ name: "Password" });
  });

  it("ranks the Login button first for a click that waited on 'Log in'", () => {
    const [best] = rankCandidates(snapshot, "getByRole('button', { name: 'Log in' })");
    expect(best?.role).toBe("button");
    expect(best?.name).toBe("Login");
    expect(best?.score).toBeGreaterThanOrEqual(30);
    expect(best?.why).toMatch(/differ only in spacing/);
  });
});

describe("an In Progress Jira bug is known broken", () => {
  it("treats Jira's In Progress like Azure DevOps Active", () => {
    expect(isKnownBroken("In Progress")).toBe(true);
    expect(isKnownBroken("Active")).toBe(true);
    expect(isKnownBroken("To Do")).toBe(false);
    expect(isKnownBroken("Resolved")).toBe(false);
  });

  it("accepts expectFail for SCRUM-12 in progress, and asks for it when missing", () => {
    const facts = {
      acceptanceCriteria: ["AC-1"],
      bugs: [{ id: "SCRUM-12", state: "In Progress", title: "Session token still accepted" }],
      tasks: [],
      story: { id: "SCRUM-8", title: "Customer signs out" },
    };
    const item = (expectFail?: boolean) => ({
      items: [
        {
          id: "D1",
          covers: "AC-1",
          type: "functional",
          technique: "state-transition",
          conditions: ["x"],
          expected: "Login offered",
          source: "AC-1",
        },
        {
          id: "D2",
          covers: "bug SCRUM-12",
          type: "confirmation",
          technique: "error-guessing",
          conditions: ["token reused after logout"],
          expected: "401",
          source: "bug SCRUM-12",
          ...(expectFail === undefined ? {} : { expectFail }),
        },
      ],
      excluded: [],
    });
    const types = ["functional", "confirmation"] as const;
    expect(
      validateDesign(item(true) as never, facts as never, types).filter((p) => /SCRUM-12/.test(p)),
    ).toEqual([]);
    expect(
      validateDesign(item() as never, facts as never, types).some((p) =>
        /EXPECTED to fail/.test(p),
      ),
    ).toBe(true);
  });
});

describe("a known-bug marker belongs only on that bug's test", () => {
  const spec = (markOn: "token" | "bug") =>
    [
      'import { test, expect } from "@playwright/test";',
      "  // @story:SCRUM-8",
      "  // @ac:1",
      "  // @design:D3",
      '  test("AC-1: After logout the authentication token is removed", async ({ page }) => {',
      markOn === "token"
        ? '    test.fail(true, "Bug #SCRUM-12 Active: Session token is still accepted after logout");'
        : "",
      "    expect(1).toBe(1);",
      "  });",
      "  // @story:SCRUM-8",
      "  // @bug:SCRUM-12",
      "  // @design:D5",
      '  test("bug SCRUM-12: the token is refused after logout", async ({ request }) => {',
      markOn === "bug"
        ? '    test.fail(true, "Bug #SCRUM-12 Active: Session token is still accepted after logout");'
        : "",
      "    expect(1).toBe(1);",
      "  });",
    ].join("\n");

  it("finds each marker with the test it sits in and that test's @bug tags", () => {
    expect(knownBugMarkers(spec("token"))).toEqual([
      {
        test: "AC-1: After logout the authentication token is removed",
        bug: "SCRUM-12",
        bugTags: [],
      },
    ]);
    expect(knownBugMarkers(spec("bug"))[0]?.bugTags).toEqual(["SCRUM-12"]);
  });

  it("refuses the marker on another test, and allows it on the bug's own test", () => {
    const write = (content: string) => ({
      toolName: "fs.write_file",
      args: { path: "tests/epic-scrum-5-customer-account-access.spec.ts", content },
    });
    expect(misattributedKnownBug(write(spec("token")), [])).toMatch(/not that bug's test/);
    expect(misattributedKnownBug(write(spec("bug")), [])).toBeUndefined();
  });
});

describe("completing the design after a re-route: add once, then scaffold", () => {
  const FEATURE = "features/epic-scrum-5-customer-account-access.feature";
  const OLD = [
    "Feature: Customer account access",
    "",
    "  @story:SCRUM-8 @ac:1 @design:D1",
    "  Scenario: AC-1: Logout offers Login again",
    '    When I click "Logout"',
    '    Then the page displays "Login"',
  ].join("\n");
  const D5 = (wording: string) =>
    [
      "",
      "  @story:SCRUM-8 @bug:SCRUM-12 @design:D5 @type:confirmation",
      `  Scenario: D5: ${wording}`,
      '    When I click "Logout"',
      "    Then the server rejects the token",
    ].join("\n");

  let id = 0;
  const base = { tool: "attestqa", runId: "r", timestamp: 1 };
  const route = () =>
    ({
      ...base,
      eventId: ++id,
      kind: "route",
      payload: {
        path: "A2",
        reason: "",
        because: { appendOnly: true, missing: ["D5"], locked: lockedScenarios(OLD) },
        denied: [],
      },
    }) as unknown as AnyRunEvent;
  const call = (toolName: string, args: Record<string, unknown>): AnyRunEvent[] => {
    const callId = ++id;
    const [server, name] = toolName.split(".");
    return [
      {
        ...base,
        eventId: callId,
        kind: "call",
        payload: { server, toolName: name, args, startedAt: 0 },
      },
      {
        ...base,
        eventId: ++id,
        kind: "observation",
        payload: { eventIdOfCall: callId, ok: true, result: {}, artefacts: [], durationMs: 1 },
      },
    ] as unknown as AnyRunEvent[];
  };
  const write = (content: string) => ({
    toolName: "fs.write_file",
    args: { path: FEATURE, content },
  });

  it("allows adding the new item's scenario, and refuses touching one that was there", () => {
    const events = [route()];
    expect(
      appendOnlyAfterReroute(write(OLD + D5("server refuses the token")), events),
    ).toBeUndefined();
    const edited = OLD.replace('"Login"', '"Sign in"') + D5("server refuses the token");
    expect(appendOnlyAfterReroute(write(edited), events)).toMatch(/existed before would change/);
  });

  it("refuses a second scenario for the same new item", () => {
    const two = OLD + D5("server refuses the token") + D5("token is rejected after logout");
    expect(appendOnlyAfterReroute(write(two), [route()])).toMatch(/more than one scenario/);
  });

  it("once the scenario is written, asks for analyze before another edit", () => {
    const written = OLD + D5("server refuses the token");
    const events = [route(), ...call("fs.write_file", { path: FEATURE, content: written })];
    const reword = OLD + D5("the token is refused after logout");
    expect(appendOnlyAfterReroute(write(reword), events)).toMatch(/next step is bdd2pw\.analyze/);
    const analyzed = [...events, ...call("bdd2pw.analyze", { feature: FEATURE, url: "x" })];
    expect(appendOnlyAfterReroute(write(reword), analyzed)).toBeUndefined();
  });
});

describe("append-only completion of the spec", () => {
  const SPEC = "tests/epic-scrum-5-customer-account-access.spec.ts";
  const OLD = [
    "  // @story:SCRUM-8",
    "  // @design:D1",
    '  test("AC-1: Logout offers Login again", async ({ page }) => {',
    '    await page.getByRole("menuitem", { name: "Logout" }).click();',
    '    await expect(page.getByRole("menuitem", { name: "Login" })).toBeVisible();',
    "  });",
  ].join("\n");
  const D5 = [
    "",
    "  // @story:SCRUM-8",
    "  // @bug:SCRUM-12",
    "  // @design:D5",
    '  test("D5: the server refuses the token after logout", async ({ request }) => {',
    '    test.fail(true, "Bug #SCRUM-12 In Progress: session token still accepted");',
    "    expect((await request.get('/rest/basket/1')).status()).toBe(401);",
    "  });",
  ].join("\n");

  let id = 100;
  const base = { tool: "attestqa", runId: "r", timestamp: 1 };
  const events = () => {
    const callId = ++id;
    return [
      {
        ...base,
        eventId: ++id,
        kind: "route",
        payload: {
          path: "A2",
          reason: "",
          because: { from: "B", appendOnly: true, missing: ["D5"], locked: [] },
          denied: [],
        },
      },
      {
        ...base,
        eventId: callId,
        kind: "call",
        payload: {
          server: "fs",
          toolName: "write_file",
          args: { path: SPEC, content: OLD },
          startedAt: 0,
        },
      },
      {
        ...base,
        eventId: ++id,
        kind: "observation",
        payload: { eventIdOfCall: callId, ok: true, result: {}, artefacts: [], durationMs: 1 },
      },
    ] as unknown as AnyRunEvent[];
  };
  const write = (content: string) => ({ toolName: "fs.write_file", args: { path: SPEC, content } });

  it("allows a new test tagged for the item being completed, beside the old ones", () => {
    expect(appendOnlySpec(write(OLD + D5), events())).toBeUndefined();
  });

  it("refuses dropping an assertion from a test that was there", () => {
    const weaker = OLD.replace(/\n.*toBeVisible.*/, "") + D5;
    expect(appendOnlySpec(write(weaker), events())).toMatch(/would lose an assertion/);
  });

  // 20261202T221008Z (Booker #91): the healer's repair of a locator that sits
  // inside an `expect(...)` line was refused five times as a lost assertion,
  // and the run blocked. The rule's own message allows a locator change.
  const reading = (candidate: string, score = 31) => {
    const callId = ++id;
    return [
      {
        ...base,
        eventId: callId,
        kind: "call",
        payload: {
          server: "aqa",
          toolName: "heal_locator",
          args: { test: "AC-1: Logout offers Login again" },
          startedAt: 0,
        },
      },
      {
        ...base,
        eventId: ++id,
        kind: "observation",
        payload: {
          eventIdOfCall: callId,
          ok: true,
          result: {
            test: "AC-1: Logout offers Login again",
            failedSelector: "getByRole('menuitem', { name: 'Login' })",
            candidates: [
              {
                role: "menuitem",
                name: candidate,
                expression: `page.getByRole("menuitem", { name: "${candidate}" })`,
                why: "",
                score,
              },
            ],
            controlOnPage: score >= 10,
          },
          artefacts: [],
          durationMs: 1,
        },
      },
    ] as unknown as AnyRunEvent[];
  };
  const REPAIRED = OLD.replace(
    '{ name: "Login" })).toBeVisible',
    '{ name: "Log in" })).toBeVisible',
  );

  it("allows a locator inside an assertion line to be repaired from a heal reading", () => {
    expect(appendOnlySpec(write(REPAIRED), [...events(), ...reading("Log in")])).toBeUndefined();
  });

  it("still refuses that change when no reading is about the locator", () => {
    expect(appendOnlySpec(write(REPAIRED), events())).toMatch(/would lose an assertion/);
  });

  it("still refuses it when the reading found no matching control", () => {
    expect(appendOnlySpec(write(REPAIRED), [...events(), ...reading("Log in", 1)])).toMatch(
      /would lose an assertion/,
    );
  });

  it("still refuses it when the new locator is not a candidate of the reading", () => {
    expect(appendOnlySpec(write(REPAIRED), [...events(), ...reading("Sign in")])).toMatch(
      /would lose an assertion/,
    );
  });

  it("still refuses it when what the line asserts changes with the locator", () => {
    const softer = REPAIRED.replace(
      '{ name: "Log in" })).toBeVisible()',
      '{ name: "Log in" })).toBeAttached()',
    );
    expect(appendOnlySpec(write(softer), [...events(), ...reading("Log in")])).toMatch(
      /would lose an assertion/,
    );
  });

  it("refuses a new test with no @design tag for the item", () => {
    const untagged = OLD + D5.replace("  // @design:D5\n", "");
    expect(appendOnlySpec(write(untagged), events())).toMatch(/carry no @design tag/);
  });
});

describe("a step is not a test", () => {
  it("reads tests, not test.step or test.describe, and keeps each test's whole body", () => {
    const spec = [
      'test.describe("Customer account access", () => {',
      '  test("AC-1: token removed", async ({ page }) => {',
      '    await test.step("When I log in", async () => {});',
      '    await test.step("Then the token is present", async () => {',
      "      expect(token).not.toBeNull();",
      "    });",
      "  });",
      '  test.fixme("AC-2: home page", async () => {});',
      "});",
    ].join("\n");
    const tests = testsByTitle(spec);
    expect([...tests.keys()]).toEqual(["AC-1: token removed", "AC-2: home page"]);
    expect(tests.get("AC-1: token removed")).toContain("expect(token).not.toBeNull()");
  });
});

describe("a wait or an assertion may not catch its own failure", () => {
  const PATH = "tests/epic-scrum-5-customer-account-access.spec.ts";
  const spec = (tail: string) =>
    [
      'import { test, expect } from "@playwright/test";',
      "  // @story:SCRUM-8",
      "  // @design:D3",
      '  test("AC-1: After logout the authentication token is removed", async ({ page }) => {',
      "    await page.waitForFunction(",
      '      () => window.localStorage.getItem("token") !== null,',
      "      { timeout: 5000 }",
      `    )${tail};`,
      '    const token = await page.evaluate(() => window.localStorage.getItem("token"));',
      "    expect(token).not.toBeNull();",
      "  });",
    ].join("\n");
  const write = (content: string) => ({ toolName: "fs.write_file", args: { path: PATH, content } });
  const ledger = (content: string): AnyRunEvent[] =>
    [
      {
        eventId: 1,
        kind: "call",
        payload: {
          server: "fs",
          toolName: "write_file",
          args: { path: PATH, content },
          startedAt: 0,
        },
      },
      {
        eventId: 2,
        kind: "observation",
        payload: { eventIdOfCall: 1, ok: true, result: {}, artefacts: [], durationMs: 1 },
      },
    ] as unknown as AnyRunEvent[];

  it("refuses the .catch(() => {}) the D3 fix put on its wait (20261012T144711Z)", () => {
    expect(fallbackInATest(write(spec(".catch(() => {})")), [])).toMatch(/drop the \.catch/);
  });

  it("allows the wait without the catch", () => {
    expect(fallbackInATest(write(spec("")), [])).toBeUndefined();
  });

  it("allows rewriting a test that already had a fallback (removing one is the repair)", () => {
    const old = spec(".catch(() => {})");
    expect(fallbackInATest(write(old + "\n// touched"), ledger(old))).toBeUndefined();
  });

  it("ignores files that are not specs", () => {
    expect(
      fallbackInATest(
        {
          toolName: "fs.write_file",
          args: { path: "pages/login.page.ts", content: "x.catch(() => {})" },
        },
        [],
      ),
    ).toBeUndefined();
  });
});

describe("the verifier names the line that swallows a failure", () => {
  it("quotes the .catch line so the fix is one edit (20261012T153713Z)", () => {
    const body = [
      "await page.waitForFunction(",
      '  () => window.localStorage.getItem("token") !== null,',
      "  { timeout: 5000 }",
      ").catch(() => {});",
    ].join("\n");
    const item = { id: "D3", covers: "AC-1", type: "functional", technique: "state-transition" };
    const [first] = shapeProblems(item as never, body);
    expect(first).toContain("`).catch(() => {});`");
    expect(first).toMatch(/A green suite does not settle this/);
  });
});

describe("appending another story's scenarios to a shared feature (20261012T185716Z)", () => {
  const PATH = "features/epic-scrum-5-customer-account-access.feature";
  const ORIGINAL = [
    "@epic:SCRUM-5",
    "Feature: Customer account access",
    "  @story:SCRUM-8 @design:D1",
    "  Scenario: Logout",
    '    When I find the Email field and enter "user@email.com"',
    "    Then the session token is rejected by the server after logout",
    "",
  ].join("\n");
  const ledger = [
    {
      eventId: 1,
      kind: "call",
      payload: { server: "fs", toolName: "read_file", args: { path: PATH }, startedAt: 0 },
    },
    {
      eventId: 2,
      kind: "observation",
      payload: {
        eventIdOfCall: 1,
        ok: true,
        result: { path: PATH, content: ORIGINAL },
        artefacts: [],
        durationMs: 1,
      },
    },
  ] as unknown as AnyRunEvent[];
  const write = (content: string) => ({ toolName: "fs.write_file", args: { path: PATH, content } });

  it("refuses a whole-file write that puts the read mask back into the file", () => {
    const masked = ORIGINAL.replace("user@email.com", "[EMAIL]");
    expect(writesMaskedValue(write(masked), ledger)).toMatch(/Those are masks/);
  });

  it("refuses new scenarios written with a mask for a value", () => {
    const added = ORIGINAL + '  Scenario: Sign in\n    When I enter "[PASSWORD]"\n';
    expect(writesMaskedValue(write(added), ledger)).toMatch(/\[PASSWORD\]/);
  });

  it("does not count a comment banner as a step of the scenario above it", () => {
    const facts = [
      {
        eventId: 3,
        kind: "call",
        payload: { server: "aqa", toolName: "story_context", args: {}, startedAt: 0 },
      },
      {
        eventId: 4,
        kind: "observation",
        payload: {
          eventIdOfCall: 3,
          ok: true,
          result: {
            facts: {
              story: { id: "SCRUM-6", title: "Sign in" },
              acceptanceCriteria: [],
              bugs: [],
              tasks: [],
            },
          },
          artefacts: [],
          durationMs: 1,
        },
      },
    ] as unknown as AnyRunEvent[];
    const added =
      ORIGINAL +
      "\n  # ---- SCRUM-6 ----\n  @story:SCRUM-6 @design:D1\n  Scenario: Sign in\n    When I sign in\n";
    expect(storyRefusal(write(added), [...facts, ...ledger]) ?? "").not.toMatch(/rewords/);
  });

  it("allows an append that keeps every byte of the file", () => {
    const added =
      ORIGINAL +
      "\n  # ---- SCRUM-6 ----\n  @story:SCRUM-6 @design:D1\n  Scenario: Sign in\n    When I sign in\n";
    expect(writesMaskedValue(write(added), ledger)).toBeUndefined();
  });
});

describe("a new story in a spec other stories already fill (20261012T192216Z)", () => {
  it("counts as tests pre-existing, so scaffold-first does not apply", () => {
    const route = (because: Record<string, unknown>) =>
      [{ kind: "route", payload: { path: "A2", because } }] as unknown as AnyRunEvent[];
    expect(testsPreExisted(route({ story: "SCRUM-6", sharedSpec: true, sharedTests: 5 }))).toBe(
      true,
    );
    expect(testsPreExisted(route({ story: "SCRUM-6", storyScenarios: 0 }))).toBe(false);
  });

  it("asks a new test to carry this story's tag and a design id, and keeps the others' tests", () => {
    const PATH = "tests/epic-scrum-5-customer-account-access.spec.ts";
    const OLD = [
      "  // @story:SCRUM-8",
      "  // @design:D1",
      '  test("Logout", async ({ page }) => {',
      "    expect(1).toBe(1);",
      "  });",
    ].join("\n");
    const events = [
      {
        kind: "route",
        payload: { path: "A2", because: { story: "SCRUM-6", sharedSpec: true, sharedTests: 1 } },
      },
      {
        eventId: 1,
        kind: "call",
        payload: { server: "fs", toolName: "read_file", args: { path: PATH }, startedAt: 0 },
      },
      {
        eventId: 2,
        kind: "observation",
        payload: {
          eventIdOfCall: 1,
          ok: true,
          result: { path: PATH, content: OLD },
          artefacts: [],
          durationMs: 1,
        },
      },
    ] as unknown as AnyRunEvent[];
    const write = (content: string) => ({
      toolName: "fs.write_file",
      args: { path: PATH, content },
    });
    const added = (tags: string) =>
      OLD + `\n${tags}\n  test("Sign in", async ({ page }) => {\n    expect(2).toBe(2);\n  });`;
    expect(
      appendOnlySpec(write(added("  // @story:SCRUM-6\n  // @design:D6")), events),
    ).toBeUndefined();
    expect(appendOnlySpec(write(added("  // @design:D6")), events)).toMatch(/@story:SCRUM-6/);
    expect(appendOnlySpec(write(OLD.replace("    expect(1).toBe(1);\n", "")), events)).toMatch(
      /lose an assertion/,
    );
    // 20261024T124403Z: the run's own new test may be corrected; the old one may not.
    const mine = added("  // @story:SCRUM-6\n  // @design:D6");
    const withMine = [
      ...events,
      {
        eventId: 3,
        kind: "call",
        payload: {
          server: "fs",
          toolName: "write_file",
          args: { path: PATH, content: mine },
          startedAt: 0,
        },
      },
      {
        eventId: 4,
        kind: "observation",
        payload: { eventIdOfCall: 3, ok: true, result: {}, artefacts: [], durationMs: 1 },
      },
    ] as unknown as AnyRunEvent[];
    expect(
      appendOnlySpec(write(mine.replace("expect(2).toBe(2)", "expect(3).toBe(3)")), withMine),
    ).toBeUndefined();
    expect(appendOnlySpec(write(mine.replace("    expect(1).toBe(1);\n", "")), withMine)).toMatch(
      /lose an assertion/,
    );
    // 20261027T013412Z: the spec was first read after this run's scaffold had
    // added its tests, so the read says nothing about the run's start. A test
    // tagged with this story and an item designed in this run is still the
    // run's own, and may be corrected; the older test still may not.
    const readAfterScaffold = [
      events[0],
      {
        eventId: 5,
        kind: "call",
        payload: {
          server: "aqa",
          toolName: "test_design",
          args: { items: [{ id: "D6", covers: "AC-1", type: "functional" }] },
          startedAt: 0,
        },
      },
      {
        eventId: 6,
        kind: "observation",
        payload: { eventIdOfCall: 5, ok: true, result: {}, artefacts: [], durationMs: 1 },
      },
      {
        eventId: 7,
        kind: "call",
        payload: { server: "fs", toolName: "read_file", args: { path: PATH }, startedAt: 0 },
      },
      {
        eventId: 8,
        kind: "observation",
        payload: {
          eventIdOfCall: 7,
          ok: true,
          result: { path: PATH, content: mine },
          artefacts: [],
          durationMs: 1,
        },
      },
    ] as unknown as AnyRunEvent[];
    expect(
      appendOnlySpec(
        write(mine.replace("expect(2).toBe(2)", "expect(3).toBe(3)")),
        readAfterScaffold,
      ),
    ).toBeUndefined();
    expect(
      appendOnlySpec(write(mine.replace("    expect(1).toBe(1);\n", "")), readAfterScaffold),
    ).toMatch(/lose an assertion/);
  });
});

describe("one broken selector, five tests (20261012T205658Z)", () => {
  const NOT_FOUND = [
    "Error: expect(locator).toBeDisabled() failed",
    "Locator: getByRole('button', { name: 'Log in' })",
    "Error: element(s) not found",
    "Call log:",
    "  - waiting for getByRole('button', { name: 'Log in' })",
  ].join("\n");

  it("triages an assertion whose locator matched nothing as a test problem, not a defect", () => {
    const v = classifyFailure({ testId: "AC-3a", message: NOT_FOUND });
    expect(v.category).toBe("flake");
  });

  it("names every test the last run lost to the same selector", () => {
    const events = [
      {
        eventId: 1,
        kind: "call",
        payload: { server: "pw", toolName: "run_tests", args: {}, startedAt: 0 },
      },
      {
        eventId: 2,
        kind: "observation",
        payload: {
          eventIdOfCall: 1,
          ok: true,
          result: {
            failures: [
              { title: "AC-3a", message: NOT_FOUND },
              { title: "AC-3b", message: NOT_FOUND },
              { title: "AC-2", message: "expect(received).toBe(expected)" },
            ],
          },
          artefacts: [],
          durationMs: 1,
        },
      },
    ] as unknown as AnyRunEvent[];
    expect(
      sameSelectorFailures(events, "getByRole('button', { name: 'Log in' })", "AC-3a"),
    ).toEqual(["AC-3b"]);
  });

  it("replaces every occurrence in one call with all: true", async () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-fs-"));
    mkdirSync(join(ws, "tests"));
    const spec =
      'a(getByRole("button", { name: "Log in" }));\nb(getByRole("button", { name: "Log in" }));\n';
    writeFileSync(join(ws, "tests", "x.spec.ts"), spec);
    const fs = new FsTools(ws);
    const one = await fs.call("fs", "replace_in_file", {
      path: "tests/x.spec.ts",
      old: 'name: "Log in" }',
      new: 'name: "Login" }',
    });
    expect(one.ok).toBe(false);
    const all = await fs.call("fs", "replace_in_file", {
      path: "tests/x.spec.ts",
      old: 'name: "Log in" }',
      new: 'name: "Login" }',
      all: true,
    });
    expect(all.ok).toBe(true);
    expect((all.result as Record<string, unknown>)["replaced"]).toBe(2);
    expect(readFileSync(join(ws, "tests", "x.spec.ts"), "utf8")).not.toContain("Log in");
  });

  it("points a missed edit at the closest real line, and at escaped quotes", () => {
    const text = '    await test.step("And I click Log in", async () => {\n      x();\n';
    const hint = nearest(text, '    await test.step(\\"And I click Log in\\", async () => {');
    expect(hint).toMatch(/escapes quotes/);
    expect(hint).toMatch(/closest line is 1/);
  });
});

describe("a quarantined test's locator may be healed inside its assertion (20261012T220131Z)", () => {
  const PATH = "tests/epic.spec.ts";
  const TITLE = "AC-3d: Log in button is enabled when both fields are filled";
  const SPEC = [
    `  test("${TITLE}", async ({ page }) => {`,
    '    await expect(page.getByRole("button", { name: "Log in" })).toBeEnabled();',
    "  });",
  ].join("\n");
  const call = (id: number, server: string, toolName: string, args: unknown, result: unknown) => [
    { eventId: id, kind: "call", payload: { server, toolName, args, startedAt: 0 } },
    {
      eventId: id + 1,
      kind: "observation",
      payload: { eventIdOfCall: id, ok: true, result, artefacts: [], durationMs: 1 },
    },
  ];
  const events = [
    { eventId: 0, kind: "route", payload: { path: "B", because: {} } },
    ...call(1, "fs", "read_file", { path: PATH }, { path: PATH, content: SPEC }),
    {
      eventId: 3,
      kind: "triage",
      payload: {
        verdicts: [{ test: `epic.spec.ts › ${TITLE}`, category: "real-defect" }],
        quarantined: [`epic.spec.ts › ${TITLE}`],
      },
    },
    ...call(
      4,
      "aqa",
      "heal_locator",
      { test: TITLE },
      {
        candidates: [
          {
            role: "button",
            name: "Login",
            expression: 'page.getByRole("button", { name: "Login" })',
          },
        ],
      },
    ),
  ] as unknown as AnyRunEvent[];
  const write = (content: string) => ({ toolName: "fs.write_file", args: { path: PATH, content } });

  it("allows the locator the heal tool offered", () => {
    expect(storyRefusal(write(SPEC.replace('"Log in"', '"Login"')), events) ?? "").not.toMatch(
      /quarantined/,
    );
  });

  it("still refuses a softened matcher, and a locator nobody offered", () => {
    expect(
      storyRefusal(
        write(SPEC.replace('"Log in" })).toBeEnabled', '"Login" })).toBeVisible')),
        events,
      ),
    ).toMatch(/quarantined/);
    expect(
      storyRefusal(write(SPEC.replace('"Log in"', '"Forgot your password?"')), events),
    ).toMatch(/quarantined/);
  });
});

describe("items sharing a criterion each find their own scenario (20261012T220131Z)", () => {
  it("does not report four AC-3 items as all tested by AC-3a", () => {
    const feature = ["a", "b", "c", "d"]
      .map(
        (x, i) =>
          `  @story:SCRUM-6 @ac:3 @design:D${
            8 + i
          } @type:functional\n  Scenario: AC-3${x}: case ${x}\n    Then x`,
      )
      .join("\n");
    const spec = ["a", "b", "c", "d"]
      .map((x) => `test("AC-3${x}: case ${x}", async () => {});`)
      .join("\n");
    const item = (id: string) => ({
      id,
      covers: "AC-3",
      type: "functional" as const,
      technique: "boundary-value-analysis" as const,
      conditions: ["x"],
      expected: "y",
      source: "AC-3",
    });
    const design = {
      items: ["D8", "D9", "D10", "D11"].map(item),
      excluded: [],
    } as unknown as TestDesign;
    const m = coverageOf(design, { featureText: feature, specText: spec, story: "SCRUM-6" });
    expect([...m.values()].map((v) => v.scenario)).toEqual([
      "AC-3a: case a",
      "AC-3b: case b",
      "AC-3c: case c",
      "AC-3d: case d",
    ]);
  });
});

describe("an in-place edit changes the file (20261013T011552Z)", () => {
  const PATH = "tests/x.spec.ts";
  const ORIGINAL =
    'test("a", async ({ page }) => {\n  await page.getByLabel("Email").fill(x);\n  expect(1).toBe(1);\n});';
  let n = 0;
  const call = (toolName: string, args: Record<string, unknown>, result: unknown) => {
    const id = ++n;
    const [server, name] = toolName.split(".");
    return [
      { eventId: id, kind: "call", payload: { server, toolName: name, args, startedAt: 0 } },
      {
        eventId: ++n,
        kind: "observation",
        payload: { eventIdOfCall: id, ok: true, result, artefacts: [], durationMs: 1 },
      },
    ];
  };
  const events = [
    { eventId: 0, kind: "route", payload: { path: "B", because: {} } },
    ...call(
      "fs.read_file",
      { path: PATH, fromLine: 1, toLine: 4 },
      { path: PATH, content: ORIGINAL, lines: 4, fromLine: 1, toLine: 4 },
    ),
    ...call(
      "fs.replace_in_file",
      { path: PATH, old: '"Email"', new: '"Email address field"' },
      { replaced: 1 },
    ),
  ] as unknown as AnyRunEvent[];

  it("lets the agent re-read lines it has just edited", () => {
    const again = storyRefusal(
      { toolName: "fs.read_file", args: { path: PATH, fromLine: 1, toLine: 4 } },
      events,
    );
    expect(again ?? "").not.toMatch(/already read/);
  });

  it("judges the next edit against the file as edited, not as first read", () => {
    // Applies only to the edited text; against the stale view "Email address field" would not exist.
    const next = storyRefusal(
      {
        toolName: "fs.replace_in_file",
        args: { path: PATH, old: '"Email address field"', new: '"Email address"' },
      },
      events,
    );
    expect(next ?? "").not.toMatch(/lose an assertion|quarantined/);
  });
});

describe("an installed Chrome's launch log does not hide the stuck locator (20261013T024302Z)", () => {
  it("drops the Browser logs block and keeps the Call log", () => {
    const msg = [
      "Error: locator.click: Test timeout of 30000ms exceeded.",
      "Browser logs:",
      "",
      "<launching> C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe --disable-field-trial-config " +
        "--disable-background-networking ".repeat(30),
      "<launched> pid=1234",
      "Call log:",
      "  - waiting for locator('mat-select')",
    ].join("\n");
    const out = withoutBrowserLogs(msg);
    expect(out).not.toMatch(/Browser logs|chrome\.exe/);
    expect(out).toMatch(/waiting for locator\('mat-select'\)/);
    expect(out.length).toBeLessThan(200);
  });
});

describe("an ambiguous locator is the test's fault (20261013T145349Z)", () => {
  const STRICT = [
    "Error: expect(locator).not.toBeVisible() failed",
    "Locator: getByText('password')",
    "Error: strict mode violation: getByText('password') resolved to 4 elements:",
  ].join("\n");

  it("is classified as test code, and stays so when it repeats", () => {
    const v = classifyFailure({ testId: "D19", message: STRICT });
    expect(v.category).toBe("flake");
    expect(v.rationale).toMatch(/^The test's own code is invalid \(an ambiguous locator/);
    const [again] = applyRepetition([v], [{ verdicts: [v] } as unknown as TriagePayload]);
    expect(again?.category).toBe("flake");
  });
});

describe("on the execute path an assertion is a claim, even when it names a locator (20261013T160220Z)", () => {
  const PATH = "tests/x.spec.ts";
  const BEFORE = [
    'test("a", async ({ page }) => {',
    '  await expect(page.getByText("Email must be unique")).toBeVisible();',
    '  await expect(page.getByText("password")).not.toBeVisible();',
    "});",
  ].join("\n");
  const events = [
    { eventId: 0, kind: "route", payload: { path: "B", because: {} } },
    {
      eventId: 1,
      kind: "call",
      payload: { server: "fs", toolName: "read_file", args: { path: PATH }, startedAt: 0 },
    },
    {
      eventId: 2,
      kind: "observation",
      payload: {
        eventIdOfCall: 1,
        ok: true,
        result: { path: PATH, content: BEFORE },
        artefacts: [],
        durationMs: 1,
      },
    },
  ] as unknown as AnyRunEvent[];
  const write = (content: string) => ({ toolName: "fs.write_file", args: { path: PATH, content } });

  it("refuses deleting an assertion that happens to contain a locator", () => {
    const after = BEFORE.replace(
      '  await expect(page.getByText("password")).not.toBeVisible();\n',
      "",
    );
    expect(storyRefusal(write(after), events)).toMatch(/execute path/);
  });

  it("refuses rewriting what an assertion claims", () => {
    const after = BEFORE.replace(
      'await expect(page.getByText("password")).not.toBeVisible();',
      'expect(await page.getByText("Email must be unique").textContent()).not.toMatch(/password/i);',
    );
    expect(storyRefusal(write(after), events)).toMatch(/execute path/);
  });

  it("still allows moving the locator inside an assertion, while it names the same text", () => {
    const after = BEFORE.replace(
      'getByText("Email must be unique")',
      'locator(".error", { hasText: "Email must be unique" })',
    );
    expect(storyRefusal(write(after), events) ?? "").not.toMatch(/execute path/);
    // Without the text it is a check that some error is shown, not that this
    // one is (20261113T232526Z).
    const anyError = BEFORE.replace('getByText("Email must be unique")', 'locator(".error")');
    expect(storyRefusal(write(anyError), events)).toMatch(/execute path/);
  });
});

describe("an API origin outside scope.urls is reported once, to the person", () => {
  // Run 20261017T163249Z: Toolshop's UI on :4200 could not reach its API on :8091.
  const obs = (result: unknown) =>
    ({
      tool: "attestqa",
      runId: "r",
      eventId: 1,
      timestamp: 1,
      kind: "observation",
      payload: { eventIdOfCall: 0, ok: true, result, artefacts: [], durationMs: 1 },
    }) as unknown as Parameters<typeof blockedOriginLine>[0];
  const text =
    "### Result\n[ERROR] Failed to load resource: net::ERR_BLOCKED_BY_CLIENT.Inspector @ http://localhost:8091/users/me:0\n" +
    "[ERROR] Failed to load resource: net::ERR_BLOCKED_BY_CLIENT.Inspector @ http://localhost:8091/products:0";

  it("names the blocked origin and the fix, then stays quiet about it", () => {
    const seen = new Set<string>();
    const first = blockedOriginLine(obs(text), seen);
    expect(first).toContain("refused requests to http://localhost:8091");
    expect(first).toContain("add it to scope.urls");
    expect(first.split("\n").filter(Boolean)).toHaveLength(1);
    expect(blockedOriginLine(obs(text), seen)).toBe("");
  });

  it("says nothing when nothing was blocked", () => {
    expect(blockedOriginLine(obs("### Page\n- Console: 0 errors"), new Set())).toBe("");
  });
});

describe("an edit may name a masked value by its token (20261024T182800Z)", () => {
  it("resolves [EMAIL] in old against the address in the file, and keeps it through new", async () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-fs-"));
    mkdirSync(join(ws, "features"));
    const feature =
      'Scenario: A\n  When I enter "jim@juice-sh.op"\n  Then x\n\nScenario: B\n  When I enter "jim@juice-sh.op"\n  Then y\n';
    writeFileSync(join(ws, "features", "f.feature"), feature);
    const fs = new FsTools(ws);
    const r = await fs.call("fs", "replace_in_file", {
      path: "features/f.feature",
      old: 'Scenario: B\n  When I enter "[EMAIL]"\n  Then y\n',
      new: 'Scenario: B\n  When I enter "[EMAIL]"\n  Then z\n',
    });
    expect(r.ok).toBe(true);
    const now = readFileSync(join(ws, "features", "f.feature"), "utf8");
    expect(now).toContain('When I enter "jim@juice-sh.op"\n  Then z');
    expect(now).not.toContain("[EMAIL]");
    // Ambiguous: the token alone matches both scenarios.
    const amb = await fs.call("fs", "replace_in_file", {
      path: "features/f.feature",
      old: 'When I enter "[EMAIL]"',
      new: "When I enter nothing",
    });
    expect(amb.ok).toBe(false);
  });
});
