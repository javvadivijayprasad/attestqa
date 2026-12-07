import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalsOf } from "../src/serve/api.js";
import { scenariosOf, scriptsFor, storyNamed } from "../src/serve/scripts.js";

// The feature file and the spec are cut from what run 20261207T160133Z-bffc0ec3 wrote for
// story 193 (attestqa 3.0.0, live SauceDemo), with one test of another story added.
const FEATURE = `Feature: Product list
  Product list behaviours for epic 106.

  @story:193 @ac:1 @design:D1 @type:functional @technique:state-transition
  Scenario: AC-1 Price low to high lists the cheapest product first and dearest product last
    Given I am on the product list page
    When I select "Price (low to high)" from the sort control
    Then the first product price is "$7.99"
    And the last product price is "$49.99"

  @story:193 @ac:3 @design:D4 @type:cross-browser @technique:checklist-based
  Scenario: AC-3 Product list price sorting works in Chromium Firefox and WebKit
    Given I am on the product list page
    Then the first product price is "$7.99"

  @story:111 @ac:1 @design:D1 @type:functional @technique:boundary-value-analysis
  Scenario Outline: AC-1 A quantity is accepted or refused
    When I enter <quantity>
    Then I see <result>

    Examples:
      | quantity | result   |
      | 1        | accepted |
      | 0        | refused  |
`;

const SPEC = `import { test, expect } from "@playwright/test";
import { ProductListPage } from "../pages/product-list.page";

test.describe("Product list", () => {

  // @story:111
  // @ac:1
  // @design:D1
  // @type:functional
  for (const example of [{ quantity: 1 }, { quantity: 0 }]) {
    test(\`AC-1 A quantity is accepted or refused \${example.quantity}\`, async ({ page }) => {
      await expect(page.getByText("x")).toBeVisible();
    });
  }

  // @story:193
  // @ac:1
  // @design:D1
  // @type:functional
  // @technique:state-transition
  test("AC-1 Price low to high lists the cheapest product first and dearest product last", async ({ page }, testInfo) => {
    const productListPage = new ProductListPage(page);

    await test.step("When I select \\"Price (low to high)\\" from the sort control", async () => {
      const sortControl = page.locator('[data-test="product-sort-container"]');
      await sortControl.selectOption({ label: "Price (low to high)" });
      await expect(sortControl, "action proof: the Price (low to high) option is selected").toHaveValue("lohi");
    });

    await test.step("Then the first product price is \\"$7.99\\"", async () => {
      await expect(page.locator('[data-test="inventory-item-price"]').first()).toHaveText("$7.99");
    });

    await test.step("And the last product price is \\"$49.99\\"", async () => {
      await expect
        .poll(async () => page.locator('[data-test="inventory-item-price"]').last().innerText(), {
          message: "the last price; settles after the sort",
        })
        .toBe("$49.99");
    });
  });

  // @story:193
  // @ac:3
  // @design:D4
  // @type:cross-browser
  test("AC-3 Product list price sorting works in Chromium Firefox and WebKit", async ({ page }) => {
    await page.goto("/");
  });
});
`;

function workspace(): string {
  const ws = mkdtempSync(join(tmpdir(), "aqa-scripts-"));
  mkdirSync(join(ws, "features"));
  mkdirSync(join(ws, "tests"));
  writeFileSync(join(ws, "features", "epic-106-product-list.feature"), FEATURE, "utf8");
  writeFileSync(join(ws, "tests", "epic-106-product-list.spec.ts"), SPEC, "utf8");
  return ws;
}

describe("the tests a suite run would run, as they are written", () => {
  it("reads a feature file's scenarios with their tags, steps and example rows", () => {
    const s = scenariosOf(FEATURE);
    expect(s.map((x) => x.title)).toEqual([
      "AC-1 Price low to high lists the cheapest product first and dearest product last",
      "AC-3 Product list price sorting works in Chromium Firefox and WebKit",
      "AC-1 A quantity is accepted or refused",
    ]);
    expect(s[0]?.tags).toContain("@design:D1");
    expect(s[0]?.steps).toEqual([
      "Given I am on the product list page",
      'When I select "Price (low to high)" from the sort control',
      'Then the first product price is "$7.99"',
      'And the last product price is "$49.99"',
    ]);
    expect(s[2]?.steps.slice(-4)).toEqual([
      "Examples:",
      "| quantity | result   |",
      "| 1        | accepted |",
      "| 0        | refused  |",
    ]);
  });

  it("pairs each test with its scenario and lists every check it makes, this story's first", () => {
    const v = scriptsFor(workspace(), "tests/epic-106-product-list.spec.ts", "193");
    expect(v?.feature).toBe("features/epic-106-product-list.feature");
    expect(v?.tests.map((t) => `${t.story} ${t.design} ${t.mine}`)).toEqual([
      "193 D1 true",
      "193 D4 true",
      "111 D1 false",
    ]);
    const first = v?.tests[0];
    expect(first?.kind).toBe("functional");
    expect(first?.steps[0]).toBe("Given I am on the product list page");
    expect(first?.checks).toEqual([
      'expect(sortControl, "action proof: the Price (low to high) option is selected").toHaveValue("lohi")',
      `expect(page.locator('[data-test="inventory-item-price"]').first()).toHaveText("$7.99")`,
      `expect.poll(async () => page.locator('[data-test="inventory-item-price"]').last().innerText(), { message: "the last price; settles after the sort", }).toBe("$49.99")`,
    ]);
    // A test with no check says so by having none: that is what the reviewer must see.
    expect(v?.tests[1]?.checks).toEqual([]);
    expect(v?.tests[1]?.kind).toBe("cross-browser");
    // A test an outline generated is found by its story and design item, with the example rows.
    expect(v?.tests[2]?.steps).toContain("| 0        | refused  |");
  });

  it("reads nothing outside the workspace and nothing that is not a spec", () => {
    const ws = workspace();
    writeFileSync(join(ws, "..", "outside.spec.ts"), SPEC, "utf8");
    expect(scriptsFor(ws, "../outside.spec.ts")).toBeUndefined();
    expect(scriptsFor(ws, "features/epic-106-product-list.feature")).toBeUndefined();
    expect(scriptsFor(ws, "tests/none.spec.ts")).toBeUndefined();
  });

  it("names the story of a request", () => {
    expect(storyNamed("Write and run the tests for story AB#194")).toBe("194");
    expect(storyNamed("Write tests for TOOL-34")).toBe("TOOL-34");
    expect(storyNamed("Build the defect profile")).toBeUndefined();
  });

  it("an open request to run the suite carries them; an answered one does not", () => {
    const ws = workspace();
    const ledgerRoot = join(ws, ".aqa");
    const dir = join(ledgerRoot, "runs", "20261207T160133Z-bffc0ec3");
    mkdirSync(join(dir, "approvals"), { recursive: true });
    const event = (eventId: number, kind: string, payload: unknown): string =>
      JSON.stringify({
        tool: "attestqa",
        runId: "20261207T160133Z-bffc0ec3",
        eventId,
        timestamp: 0,
        kind,
        payload,
      });
    writeFileSync(
      join(dir, "events.jsonl"),
      [
        event(1, "request", { text: "Write and run the tests for story AB#193" }),
        event(2, "approval_requested", { approvalId: "apr-0002" }),
      ].join("\n") + "\n",
      "utf8",
    );
    const request = {
      approvalId: "apr-0002",
      summary: "Approve 1 call: pw.run_tests(spec=tests/epic-106-product-list.spec.ts)",
      calls: [{ toolName: "pw.run_tests", args: { spec: "tests/epic-106-product-list.spec.ts" } }],
      requestedAt: "2026-12-07T16:10:00.000Z",
      decision: null,
    };
    const file = join(dir, "approvals", "apr-0002.json");
    writeFileSync(file, JSON.stringify(request), "utf8");
    const ctx = { configFile: join(ws, "c.yaml"), workspace: ws, ledgerRoot };
    const open = approvalsOf(ctx, "20261207T160133Z-bffc0ec3");
    expect(open[0]?.plain.title).toBe("Run the tests");
    expect(open[0]?.scripts?.[0]?.tests.filter((t) => t.mine)).toHaveLength(2);
    writeFileSync(file, JSON.stringify({ ...request, decision: "approved", by: "web:x" }), "utf8");
    expect(approvalsOf(ctx, "20261207T160133Z-bffc0ec3")[0]?.scripts).toBeUndefined();
  });
});
