import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { withUnimplemented, type TestRunSummary } from "../src/mcp/adapters/pw.js";

// 20261019T171551Z ran "green, 4 passed" with 6 of 10 assertion steps left
// empty by the generator: an empty step passes. Such a test is not a pass.
const SPEC = [
  'import { test, expect } from "@playwright/test";',
  'test.describe("Product catalogue", () => {',
  '  test("AC-1 Home page lists products with name, price and image", async ({ page }) => {',
  '    await test.step("Given I am on the home page", async () => {',
  "      await page.goto('/');",
  "    });",
  '    await test.step("[SKIPPED] Then each product card shows a name", async () => {',
  "      // @bdd2pw lane=todo",
  "      // TODO: No POM field maps to a generic product card name element",
  "    });",
  "  });",
  '  test("AC-3 The current page control is marked as the current page", async ({ page }) => {',
  "    await expect(page.getByRole('button', { name: 'Page-2' })).toBeVisible();",
  "  });",
  "});",
].join("\n");

const summary = (): TestRunSummary => ({
  passed: 2,
  failed: 0,
  skipped: 0,
  flaky: 0,
  green: true,
  failures: [],
  tests: [
    {
      title: "AC-1 Home page lists products with name, price and image",
      file: "e.spec.ts",
      status: "passed",
      durationMs: 1,
    },
    {
      title: "AC-3 The current page control is marked as the current page",
      file: "e.spec.ts",
      status: "passed",
      durationMs: 1,
    },
  ],
  testsOmitted: 0,
  unexpectedPasses: [],
  exitCode: 0,
});

describe("a test with empty TODO steps is not a pass", () => {
  it("marks it unimplemented, does not count it as passed, and the suite is not green", () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-todo-"));
    mkdirSync(join(ws, "tests"));
    writeFileSync(join(ws, "tests", "e.spec.ts"), SPEC);
    const r = withUnimplemented(summary(), ws)!;
    expect(r.green).toBe(false);
    expect(r.passed).toBe(1);
    expect(r.unimplemented).toEqual([
      {
        title: "AC-1 Home page lists products with name, price and image",
        file: "e.spec.ts",
        steps: ["[SKIPPED] Then each product card shows a name"],
      },
    ]);
    expect(r.tests[0]?.status).toBe("unimplemented");
    expect(r.tests[1]?.status).toBe("passed");
  });

  it("leaves a fully implemented suite green", () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-todo-"));
    mkdirSync(join(ws, "tests"));
    writeFileSync(
      join(ws, "tests", "e.spec.ts"),
      SPEC.split("\n")
        .filter((l) => !/SKIPPED|lane=todo|TODO:|^\s{4}\}\);$/.test(l) || /goto/.test(l))
        .join("\n"),
    );
    const r = withUnimplemented(summary(), ws)!;
    expect(r.unimplemented).toBeUndefined();
  });
});

// Run 20261207T231024Z-46030010 (story 211): AC-1 passed in three browsers and
// was reported as not implemented, and 9 passes were shown as 8.
describe("a step that is meant to do nothing", () => {
  const LEFT_EMPTY = [
    'import { test, expect } from "@playwright/test";',
    'test("AC-1 Password left empty names the missing field", async ({ page }) => {',
    '  await test.step("When I enter \\"standard_user\\" into the Username field", async () => {',
    '    await page.getByPlaceholder("Username").fill("standard_user");',
    "  });",
    '  await test.step("And I leave the Password field empty", async () => {',
    "    // @bdd2pw lane=rule rule=rule-44",
    "    // intentionally left empty: Password",
    "  });",
    '  await test.step("Then the page displays \\"Epic sadface: Password is required\\"", async () => {',
    '    await expect(page.getByText("Epic sadface: Password is required")).toBeVisible();',
    "  });",
    "});",
  ].join("\n");
  const three = (): TestRunSummary => ({
    ...summary(),
    passed: 9,
    tests: [
      {
        title: "AC-1 Password left empty names the missing field",
        file: "e.spec.ts",
        status: "passed",
        durationMs: 1,
        browsers: ["chromium", "firefox", "webkit"].map((project) => ({
          project,
          status: "passed" as const,
        })),
      },
    ],
  });
  const run = (spec: string) => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-todo-"));
    mkdirSync(join(ws, "tests"));
    writeFileSync(join(ws, "tests", "e.spec.ts"), spec);
    return withUnimplemented(three(), ws)!;
  };

  it("is a pass: the generator's comment and a title that says the field is left empty", () => {
    const r = run(LEFT_EMPTY);
    expect(r.unimplemented).toBeUndefined();
    expect(r.passed).toBe(9);
  });

  it("the comment on any other empty step changes nothing, and a test is taken out once per browser", () => {
    const r = run(LEFT_EMPTY.replace("And I leave the Password field empty", "And I click Login"));
    expect(r.unimplemented?.[0]?.steps).toEqual(["And I click Login"]);
    expect(r.passed).toBe(6);
  });
});
