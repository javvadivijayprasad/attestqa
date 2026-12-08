import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentConfigFromObject } from "../src/config.js";
import {
  baselinesNamed,
  browsersNamed,
  browsersNotRun,
  configBrowsers,
  crossBrowserConfigProblems,
  viewportsNamed,
} from "../src/design/kinds.js";
import {
  parseDesign,
  shapeProblems,
  TEST_TYPES,
  validateDesign,
  type DesignItem,
  type StoryFacts,
} from "../src/design/test-design.js";
import { TestDesignTools } from "../src/mcp/adapters/test-design.js";
import { summarise } from "../src/mcp/adapters/pw.js";
import { storyToTestsSkill } from "../src/skills/story-to-tests.js";
import { makeStoryRefusal } from "../src/skills/story-rules.js";
import { browsersNotCovered } from "../src/verify/story-to-tests.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * 3.0.0: three more kinds of test — responsive layout, cross-browser, visual.
 *
 * The rule for a kind: it has its own rules for a valid design item, a source
 * it may cite, and a check that the test does what the kind claims. Each
 * describe block below is one of those three for one kind.
 */
const FACTS: StoryFacts = { acceptanceCriteria: ["AC-1"], bugs: [], tasks: [] };

const functional = {
  id: "D1",
  covers: "AC-1",
  type: "functional",
  technique: "equivalence-partitioning",
  conditions: ["a registered user"],
  expected: "the account page is shown",
  source: "AC-1",
};
const responsive = {
  id: "D2",
  covers: "story",
  type: "responsive",
  technique: "checklist-based",
  conditions: ["viewport 390x844 (phone)", "viewport 1280x800 (desktop)"],
  expected: "the menu button replaces the menu at 390; the page does not scroll sideways",
  source: "agent.test_types",
  rationale: "the navigation collapses into a menu button below 768 px",
};
const crossBrowser = {
  id: "D3",
  covers: "story",
  type: "cross-browser",
  technique: "checklist-based",
  conditions: ["chromium", "firefox", "webkit"],
  expected: "the list of rooms is shown with a name and a price for each",
  source: "agent.test_types",
};
const visual = {
  id: "D4",
  covers: "story",
  type: "visual",
  technique: "checklist-based",
  conditions: ["baseline booking-summary.png — the summary card only", "viewport 1280x800"],
  expected: "the summary card matches its approved image",
  source: "agent.test_types",
};

const design = (...items: Array<Record<string, unknown>>) => parseDesign({ items, excluded: [] });
const problems = (scope: readonly string[], ...items: Array<Record<string, unknown>>): string[] =>
  validateDesign(design(...items), FACTS, scope as never);
const asItem = (o: Record<string, unknown>): DesignItem => design(o).items[0] as DesignItem;

describe("the kinds of test", () => {
  it("are the four there were and the three of 3.0.0", () => {
    expect([...TEST_TYPES]).toEqual([
      "functional",
      "security",
      "accessibility",
      "confirmation",
      "responsive",
      "cross-browser",
      "visual",
    ]);
  });

  it("are accepted in agent.test_types, and anything else is still refused", () => {
    const cfg = (test_types: string[]) =>
      agentConfigFromObject({ agent: { scope: { work_items: ["1"] }, test_types } });
    expect(cfg(["functional", "responsive", "cross-browser", "visual"]).test_types).toHaveLength(4);
    expect(() => cfg(["functional", "performance"])).toThrow('unknown type "performance"');
  });

  it("a project that has not asked for them is told nothing about them", () => {
    const four = ["functional", "security", "accessibility", "confirmation"] as const;
    const before = storyToTestsSkill({ workItem: "1", testTypes: [...four] });
    expect(before.instructions).not.toMatch(/responsive|cross-browser|toHaveScreenshot/);
    expect(before.allowedTools).not.toContain("pw.approve_snapshots");
    const withThem = storyToTestsSkill({
      workItem: "1",
      testTypes: [...four, "responsive", "visual"],
    });
    expect(withThem.instructions).toContain("- responsive: does the page still work");
    expect(withThem.instructions).toContain("YOU NEVER CREATE OR REPLACE AN APPROVED IMAGE");
    expect(withThem.instructions).not.toContain("- cross-browser:");
    expect(withThem.allowedTools).toContain("pw.approve_snapshots");
  });

  it("the design tool offers a later kind only to a project that asks for it", async () => {
    const enumOf = async (scope: string[]) => {
      const tools = await new TestDesignTools(
        { runId: "r", read: () => [] },
        scope as never,
      ).listTools();
      const schema = tools[0]?.inputSchema as {
        properties: { items: { items: { properties: { type: { enum: string[] } } } } };
      };
      return schema.properties.items.items.properties.type.enum;
    };
    expect(await enumOf(["functional", "accessibility"])).toEqual([
      "functional",
      "security",
      "accessibility",
      "confirmation",
    ]);
    expect(await enumOf(["functional", "visual"])).toEqual([
      "functional",
      "security",
      "accessibility",
      "confirmation",
      "visual",
    ]);
  });

  it("may cover the story and cite the config, as accessibility does", () => {
    const scope = ["functional", "responsive", "cross-browser", "visual"];
    expect(problems(scope, functional, responsive, crossBrowser, visual)).toEqual([]);
    // Any other kind still needs a criterion, a bug or a task.
    expect(
      problems(scope, { ...functional, covers: "story" }, responsive, crossBrowser, visual),
    ).toContainEqual(expect.stringContaining('D1: covers "story"'));
    expect(
      problems(
        scope,
        { ...functional, source: "agent.test_types" },
        responsive,
        crossBrowser,
        visual,
      ),
    ).toContainEqual(expect.stringContaining("names no criterion, task, bug or comment"));
  });

  it("do not stand in for the test of a criterion", () => {
    const scope = ["functional", "responsive"];
    const r = problems(scope, { ...responsive, id: "D1", covers: "AC-1" });
    expect(r).toContain("AC-1 has no functional, accessibility or security test in the design");
  });

  it("are owed an item or an exclusion when in scope, like every kind", () => {
    expect(problems(["functional", "visual"], functional)).toContainEqual(
      expect.stringContaining('test type "visual" is in scope but has no item'),
    );
    const excluded = parseDesign({
      items: [functional],
      excluded: [{ what: "cross-browser", reason: "the project runs chromium only" }],
    });
    expect(validateDesign(excluded, FACTS, ["functional", "cross-browser"] as never)).toEqual([]);
  });
});

describe("responsive", () => {
  const scope = ["functional", "responsive"];

  it("reads the viewports a text names, and nothing else as one", () => {
    expect(viewportsNamed("viewport 390x844 (phone); 768 × 1024; and 1280px wide")).toEqual([
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1280 },
    ]);
    expect(viewportsNamed("AC-2, 5 products, bug #1024, 12px font, 99999px")).toEqual([]);
  });

  it("an item names its viewports and says why they matter", () => {
    const noWidth = problems(scope, functional, { ...responsive, conditions: ["on a phone"] });
    expect(noWidth).toHaveLength(1);
    expect(noWidth[0]).toContain("D2: a responsive item names the viewport(s)");
    const noWhy = problems(scope, functional, { ...responsive, rationale: "" });
    expect(noWhy).toHaveLength(1);
    expect(noWhy[0]).toContain('says in "rationale" why these widths matter');
  });

  it("the test sets each width the design names", () => {
    const item = asItem(responsive);
    const both = `await page.setViewportSize({ width: 390, height: 844 });
      await expect(menuButton).toBeVisible();
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(menu).toBeVisible();`;
    expect(shapeProblems(item, both)).toEqual([]);
    const one = shapeProblems(item, "await page.setViewportSize({ width: 390, height: 844 });");
    expect(one).toHaveLength(1);
    expect(one[0]).toContain("never sets a viewport 1280 wide");
    const none = shapeProblems(item, "await page.goto('/'); await expect(menu).toBeVisible();");
    expect(none[0]).toContain(
      "never sets the viewport, so it runs at the project's default size only",
    );
    // A functional test is not asked for a viewport.
    expect(shapeProblems(asItem(functional), "await page.goto('/');")).toEqual([]);
  });

  // Run 20261207T162209Z-cce04124 (story 194, attestqa 3.0.0, 24 passed): the test of the
  // responsive item set both widths from a list, and the run ended blocked on
  // "never sets a viewport 390, 768 wide". The body below is that test as it was written.
  it("a test that sets each width in turn from a list sets them", () => {
    const item = asItem({
      ...responsive,
      conditions: [
        "Viewport 390x844 (phone): the product list uses the phone layout; assert no horizontal scrolling.",
        "Viewport 768x1024 (tablet): the product list uses the tablet width named in AC-1.",
      ],
    });
    const looped = `const productListPage = new ProductListPage(page);
    for (const width of [390, 768]) {
      await test.step(\`Given the viewport is \${width} pixels wide\`, async () => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 1024 });
      });
      await test.step("And I am on the product list page", async () => {
        await productListPage.goto();
      });
      await test.step("Then the product list shows 6 products", async () => {
        await expect(page.locator('[data-test="inventory-item"]')).toHaveCount(6);
      });
    }`;
    expect(shapeProblems(item, looped)).toEqual([]);
    // A list that leaves a width out is still told so.
    const short = shapeProblems(item, looped.replace("[390, 768]", "[390]"));
    expect(short).toHaveLength(1);
    expect(short[0]).toContain("never sets a viewport 768 wide");
    // A width that stands only in a title or a comment is not a width the test sets.
    const titled = `// checked at 390 and 768
      await test.step("Given the viewport is 390 or 768 pixels wide", async () => {
        await page.setViewportSize({ width, height: 844 });
      });`;
    expect(shapeProblems(item, titled)[0]).toContain("never sets a viewport 390, 768 wide");
    // A width written in the call is read as before, whatever else the test holds.
    const named = `const phone = { width: 390, height: 844 };
      await page.setViewportSize(phone);
      await page.setViewportSize({ width: 768, height: 1024 });`;
    expect(shapeProblems(item, named)).toEqual([]);
  });
});

describe("cross-browser", () => {
  const scope = ["functional", "cross-browser"];
  const THREE = `export default defineConfig({
    projects: [
      { name: "chromium", use: { ...devices["Desktop Chrome"] } },
      { name: "firefox", use: { ...devices["Desktop Firefox"] } },
      { name: "webkit", use: { ...devices["Desktop Safari"] } },
    ],
  });`;
  const ONE = `export default defineConfig({
    projects: [
      { name: "chromium", use: { ...devices["Desktop Chrome"] } },
      // { name: "firefox", use: { ...devices["Desktop Firefox"] } },
      /* { name: "webkit", use: { ...devices["Desktop Safari"] } }, */
    ],
  });`;

  it("reads the browsers a text names", () => {
    expect(browsersNamed("Chrome, Safari")).toEqual(["chromium", "webkit"]);
    expect(browsersNamed("firefox and WebKit and chromium")).toEqual([
      "chromium",
      "firefox",
      "webkit",
    ]);
    expect(browsersNamed("every browser")).toEqual([]);
  });

  it("an item names at least two browsers", () => {
    const r = problems(scope, functional, { ...crossBrowser, conditions: ["chromium"] });
    expect(r).toHaveLength(1);
    expect(r[0]).toContain("at least two of chromium, firefox, webkit. It names only chromium");
  });

  it("reads which browsers a Playwright config runs, leaving out projects that are commented out", () => {
    expect(configBrowsers(THREE)).toEqual(["chromium", "firefox", "webkit"]);
    expect(configBrowsers(ONE)).toEqual(["chromium"]);
    expect(configBrowsers("export default defineConfig({ testDir: './tests' });")).toEqual([
      "chromium",
    ]);
    expect(
      configBrowsers(
        'projects: [{ name: "mobile", use: { ...devices["iPhone 13"] } }, { use: { browserName: "firefox" } }]',
      ),
    ).toEqual(["firefox", "webkit"]);
    expect(configBrowsers(undefined)).toBeUndefined();
  });

  it("this repository's own example projects are read as they are", () => {
    for (const [app, want] of [
      ["booker", "chromium"],
      ["saucedemo", "chromium"],
      ["toolshop", "chromium"],
    ] as const) {
      const file = join("..", "..", "TestRunApplication", app, "playwright.config.ts");
      if (!existsSync(file)) continue;
      expect(configBrowsers(readFileSync(file, "utf8")), app).toContain(want);
    }
  });

  it("a design may only name browsers the project's config runs", () => {
    const items = design(functional, crossBrowser).items;
    expect(crossBrowserConfigProblems(items, THREE)).toEqual([]);
    const r = crossBrowserConfigProblems(items, ONE);
    expect(r).toHaveLength(1);
    expect(r[0]).toContain(
      "D3: names firefox and webkit, but this project's Playwright config runs its tests in chromium only",
    );
    expect(r[0]).toContain('"reason": "the project runs chromium only"');
    // No config to read: nothing is claimed about it.
    expect(crossBrowserConfigProblems(items, undefined)).toEqual([]);
  });

  it("the design is refused before a reviewer sees it, from the workspace's own config", () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-kinds-"));
    writeFileSync(join(ws, "playwright.config.ts"), ONE, "utf8");
    mkdirSync(join(ws, "tests"));
    const base = { tool: "attestqa", runId: "r", timestamp: 1 };
    const events = [
      {
        ...base,
        eventId: 1,
        kind: "call",
        payload: { server: "aqa", toolName: "story_context", args: {}, policyClass: "read" },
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
    const refuse = makeStoryRefusal({
      testTypes: ["functional", "cross-browser"],
      workspaceDir: ws,
    } as never);
    const call = {
      toolName: "aqa.test_design",
      args: { items: [functional, crossBrowser], excluded: [] },
    };
    const said = refuse(call, events) ?? "";
    expect(said).toContain("the test design has 1 problem(s)");
    expect(said).toContain("runs its tests in chromium only");
    writeFileSync(join(ws, "playwright.config.ts"), THREE, "utf8");
    expect(refuse(call, events)).toBeUndefined();
  });

  it("the test does not branch on the browser or skip itself", () => {
    const item = asItem(crossBrowser);
    expect(shapeProblems(item, "await page.goto('/'); await expect(done).toBeVisible();")).toEqual(
      [],
    );
    for (const body of [
      "test.skip(browserName === 'webkit', 'flaky');",
      "if (browserName === 'firefox') { await page.waitForTimeout(500); }",
    ]) {
      const r = shapeProblems(item, body);
      expect(r).toHaveLength(1);
      expect(r[0]).toContain("reads browserName or skips itself");
    }
  });

  it("a run reports each test per browser, and the worst result is the test's result", () => {
    const test = (projectName: string, status: string, result: string) => ({
      projectName,
      status,
      expectedStatus: "passed",
      results: [
        {
          status: result,
          duration: 10,
          error: result === "failed" ? { message: "boom" } : undefined,
        },
      ],
    });
    const report = {
      stats: { expected: 4, unexpected: 1, skipped: 1, flaky: 0 },
      suites: [
        {
          file: "a.spec.ts",
          specs: [
            {
              title: "books a room",
              ok: false,
              tests: [
                test("chromium", "expected", "passed"),
                test("firefox", "unexpected", "failed"),
                test("webkit", "expected", "passed"),
              ],
            },
            {
              title: "shows the rooms",
              ok: true,
              tests: [
                test("chromium", "expected", "passed"),
                test("firefox", "expected", "passed"),
                test("webkit", "skipped", "skipped"),
              ],
            },
          ],
        },
      ],
    };
    const s = summarise(JSON.stringify(report), 1);
    expect(s?.projects).toEqual(["chromium", "firefox", "webkit"]);
    expect(s?.tests[0]).toMatchObject({
      title: "books a room",
      status: "failed",
      browsers: [
        { project: "chromium", status: "passed" },
        { project: "firefox", status: "failed" },
        { project: "webkit", status: "passed" },
      ],
    });
    // Passed in the first project, skipped in the last: before 3.0.0 this row said "passed".
    expect(s?.tests[1]?.status).toBe("skipped");
    expect(s?.failures).toHaveLength(1);
    expect(s?.failures[0]).toMatchObject({ title: "books a room", projects: ["firefox"] });
    expect(s?.green).toBe(false);

    // The spec's own `ok` is not relied on: with it saying true (the first
    // project's result), the failure in firefox still has its message.
    report.suites[0]!.specs[0]!.ok = true;
    const merged = summarise(JSON.stringify(report), 1);
    expect(merged?.tests[0]?.status).toBe("failed");
    expect(merged?.failures).toHaveLength(1);
    expect(merged?.failures[0]).toMatchObject({
      title: "books a room",
      projects: ["firefox"],
      message: "boom",
    });
  });

  it("a suite with one project reports exactly as it did", () => {
    const report = {
      stats: { expected: 1, unexpected: 0, skipped: 0, flaky: 0 },
      suites: [
        {
          file: "a.spec.ts",
          specs: [
            {
              title: "t",
              ok: true,
              tests: [
                {
                  projectName: "chromium",
                  status: "expected",
                  results: [{ status: "passed", duration: 5 }],
                },
              ],
            },
          ],
        },
      ],
    };
    const s = summarise(JSON.stringify(report), 0);
    expect(s?.tests).toEqual([{ title: "t", file: "a.spec.ts", status: "passed", durationMs: 5 }]);
    expect(s && "projects" in s).toBe(false);
    expect(s && "snapshots" in s).toBe(false);
  });

  it("says which browsers a test was not run in", () => {
    const item = asItem(crossBrowser);
    expect(browsersNotRun(item, ["chromium", "firefox", "webkit"])).toEqual([]);
    expect(browsersNotRun(item, ["chromium", "Mobile Safari"])).toEqual(["firefox"]);
    // One project records no per-browser result: it is one browser.
    expect(browsersNotRun(item, undefined)).toEqual(["firefox", "webkit"]);
    expect(browsersNotRun(asItem(functional), undefined)).toEqual([]);
  });

  it("the reviewer is told when a cross-browser test did not run in a browser it names", () => {
    const feature = `Feature: Booking
  @story:1 @ac:1 @design:D1 @type:functional @technique:equivalence-partitioning
  Scenario: a registered user sees the account page
    Given I open the site

  @story:1 @design:D3 @type:cross-browser @technique:checklist-based
  Scenario: the booking form submits
    Given I open the site
`;
    const d = design(functional, crossBrowser);
    const row = (browsers?: string[]) => ({
      tests: [
        {
          title: "the booking form submits",
          status: "passed",
          ...(browsers
            ? { browsers: browsers.map((project) => ({ project, status: "passed" })) }
            : {}),
        },
      ],
    });
    expect(
      browsersNotCovered(d, [{ text: feature }], row(["chromium", "firefox", "webkit"]), {
        story: 1,
      }),
    ).toEqual([]);
    const two = browsersNotCovered(d, [{ text: feature }], row(["chromium", "firefox"]), {
      story: 1,
    });
    expect(two).toHaveLength(1);
    expect(two[0]).toContain(
      "D3 is a cross-browser test for webkit as well, and the suite ran it in chromium, firefox",
    );
    const one = browsersNotCovered(d, [{ text: feature }], row(), { story: 1 });
    expect(one[0]).toContain("for firefox and webkit as well");
    expect(one[0]).toContain("one browser only");
    expect(browsersNotCovered(d, [{ text: feature }], undefined, { story: 1 })).toEqual([]);
  });
});

describe("visual", () => {
  const scope = ["functional", "visual"];

  it("reads the image names a text gives", () => {
    expect(baselinesNamed("baseline booking-summary.png — the card; and home_hero.v2.png")).toEqual(
      ["booking-summary.png", "home_hero.v2.png"],
    );
    expect(baselinesNamed("a picture of the page")).toEqual([]);
  });

  it("an item names the approved image it compares against", () => {
    const r = problems(scope, functional, { ...visual, conditions: ["the summary card"] });
    expect(r).toHaveLength(1);
    expect(r[0]).toContain("D4: a visual item names, in its conditions, the approved image");
  });

  it("the test compares against that image", () => {
    const item = asItem(visual);
    expect(
      shapeProblems(
        item,
        'await expect(page.getByTestId("summary")).toHaveScreenshot("booking-summary.png");',
      ),
    ).toEqual([]);
    expect(shapeProblems(item, "await expect(card).toBeVisible();")[0]).toContain(
      "has no such comparison",
    );
    expect(shapeProblems(item, 'await expect(page).toHaveScreenshot("other.png");')[0]).toContain(
      "the design names the approved image booking-summary.png",
    );
  });

  it("a tolerance the approved design does not state is not allowed", () => {
    const body = (opt: string) =>
      `await expect(page).toHaveScreenshot("booking-summary.png", { ${opt} });`;
    const r = shapeProblems(asItem(visual), body("maxDiffPixelRatio: 1"));
    expect(r).toHaveLength(1);
    expect(r[0]).toContain(
      "allows a difference (maxDiffPixelRatio: 1) that the approved design does not state",
    );
    expect(shapeProblems(asItem(visual), body("threshold: 0.9"))).toHaveLength(1);
    // Stated in the design, it is what the reviewer approved.
    const stated = asItem({
      ...visual,
      conditions: [...visual.conditions, "anti-aliasing tolerance maxDiffPixelRatio 0.01"],
    });
    expect(shapeProblems(stated, body("maxDiffPixelRatio: 0.01"))).toEqual([]);
    expect(shapeProblems(stated, body("maxDiffPixelRatio: 0.1"))).toHaveLength(1);
  });

  it("a tolerance is stated by its name and its number, and written as a number", () => {
    const body = (opt: string) =>
      `await expect(page).toHaveScreenshot("booking-summary.png", { ${opt} });`;
    // A digit somewhere in the conditions states nothing: "1" is in "step-1".
    const digit = asItem({ ...visual, conditions: [...visual.conditions, "after step-1 of 2"] });
    expect(
      shapeProblems(digit, body("maxDiffPixelRatio: 1")).some((m) =>
        m.includes("that the approved design does not state"),
      ),
    ).toBe(true);
    // Another tolerance's number is not this one's.
    const other = asItem({ ...visual, conditions: [...visual.conditions, "maxDiffPixels 1"] });
    expect(shapeProblems(other, body("maxDiffPixelRatio: 1"))).toHaveLength(1);
    // A name or a shorthand property cannot be read, so it is not accepted.
    const stated = asItem({
      ...visual,
      conditions: [...visual.conditions, "tolerance maxDiffPixelRatio 0.01"],
    });
    for (const opt of ["maxDiffPixelRatio: TOLERANCE", "maxDiffPixelRatio", "threshold: t * 2"]) {
      const r = shapeProblems(stated, body(opt));
      expect(r).toHaveLength(1);
      expect(r[0]).toContain("from something other than a number written in the call");
    }
    // The word in a sentence of the test is not an option of the comparison.
    expect(
      shapeProblems(stated, `// below the threshold\n${body("maxDiffPixelRatio: 0.010")}`),
    ).toEqual([]);
  });

  it("the test never sets an update mode", () => {
    const r = shapeProblems(
      asItem(visual),
      'test.use({ updateSnapshots: "all" }); await expect(page).toHaveScreenshot("booking-summary.png");',
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toContain("the test sets updateSnapshots");
  });
});
