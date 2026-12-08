import { describe, expect, it } from "vitest";
import { htmlToText, needOf, plainApproval, progressOf, resultsOf } from "../src/serve/plain.js";
import type { AnyRunEvent } from "../src/types.js";

// The requests below are the shapes of real approval files: the user test of 7 Dec 2026
// (runs 20261207T160133Z-bffc0ec3 and 20261207T162209Z-cce04124, where the person approving
// could not tell what was being asked), the Booker runs of 13 Nov and 2 Dec, and the Toolshop
// runs on Jira. Across the 203 recorded approval files there are eight kinds of call.

let nextId = 1;
const ev = (kind: string, payload: Record<string, unknown>): AnyRunEvent =>
  ({
    tool: "attestqa",
    runId: "r",
    eventId: nextId++,
    timestamp: 0,
    kind,
    payload,
  }) as unknown as AnyRunEvent;

describe("an approval in plain words", () => {
  it("a test design is shown as its test cases, with what was left out", () => {
    const p = plainApproval({
      summary: 'Approve 1 call: aqa.test_design(items=[{"id":"D1","covers":"AC-1","type":"f…)',
      calls: [
        {
          toolName: "aqa.test_design",
          args: {
            items: [
              {
                id: "D1",
                covers: "AC-1",
                type: "functional",
                technique: "state-transition",
                conditions: [
                  "On the product list page.",
                  'Choose the sort option "Price (low to high)".',
                ],
                expected:
                  "The first listed product costs $7.99 and the last listed product costs $49.99.",
                source: "AC-1",
              },
              {
                id: "D4",
                covers: "AC-3",
                type: "cross-browser",
                technique: "checklist-based",
                conditions: ["chromium, firefox and webkit."],
                expected: "The price sorting tests run in Chromium, Firefox and WebKit.",
              },
            ],
            excluded: [{ what: "bug #121", reason: "Active bug about product pictures." }],
          },
        },
      ],
    });
    expect(p.title).toBe("Test cases for your approval (2)");
    expect(p.hint).toContain("Deny with a reason");
    expect(p.blocks[0]?.cases).toEqual([
      {
        id: "D1",
        covers: "AC-1",
        kind: "functional",
        technique: "state-transition",
        conditions: ["On the product list page.", 'Choose the sort option "Price (low to high)".'],
        expected: "The first listed product costs $7.99 and the last listed product costs $49.99.",
      },
      {
        id: "D4",
        covers: "AC-3",
        kind: "cross-browser",
        technique: "checklist-based",
        conditions: ["chromium, firefox and webkit."],
        expected: "The price sorting tests run in Chromium, Firefox and WebKit.",
      },
    ]);
    expect(p.blocks[1]).toEqual({
      heading: "Left out of the tests, and why",
      items: ["bug #121: Active bug about product pictures."],
    });
  });

  it("a design item that carries its scenario is shown as that scenario", () => {
    const p = plainApproval({
      summary: "",
      calls: [
        {
          toolName: "aqa.test_design",
          args: {
            items: [
              {
                id: "D1",
                covers: "AC-1",
                type: "functional",
                technique: "state-transition",
                conditions: [],
                expected: "x",
                scenario: {
                  title: "Price low to high lists the cheapest first",
                  steps: ["Given I am on the product list page", 'Then the first price is "$7.99"'],
                },
              },
            ],
          },
        },
      ],
    });
    expect(p.blocks[0]?.cases?.[0]?.title).toBe("Price low to high lists the cheapest first");
    expect(p.blocks[0]?.cases?.[0]?.steps).toEqual([
      "Given I am on the product list page",
      'Then the first price is "$7.99"',
    ]);
  });

  it("running the suite says what runs and that nothing is written to the tracker", () => {
    const p = plainApproval({
      summary: "Approve 1 call: pw.run_tests(spec=tests/epic-106-product-list.spec.ts)",
      calls: [{ toolName: "pw.run_tests", args: { spec: "tests/epic-106-product-list.spec.ts" } }],
    });
    expect(p.title).toBe("Run the tests");
    expect(p.blocks).toEqual([
      { heading: "What would run", items: ["tests/epic-106-product-list.spec.ts"] },
    ]);
    expect(p.hint).toContain("Nothing is written to the tracker");
    const some = plainApproval({
      summary: "",
      calls: [{ toolName: "pw.run_tests", args: { spec: "tests/a.spec.ts", grep: "AC-1" } }],
    });
    expect(some.blocks[0]?.items).toEqual(['tests/a.spec.ts, only the tests matching "AC-1"']);
  });

  it("test cases for Azure DevOps are counted, named and shown step by step", () => {
    const p = plainApproval({
      summary: "Approve 2 calls: ado.testplan_test_case_write(action=create, …)",
      calls: [
        {
          toolName: "ado.testplan_test_case_write",
          args: {
            action: "create",
            title: "AC-1 Contact form phone length boundaries",
            testsWorkItemId: 176,
            steps:
              "1. Open the guest website home page.|The home page is displayed.\n2. Submit an 11-character phone number.|The message is accepted.",
          },
        },
        {
          toolName: "ado.testplan_test_case_write",
          args: { action: "create", title: "AC-2", steps: "" },
        },
      ],
    });
    expect(p.title).toBe("Create 2 test cases in Azure DevOps");
    expect(p.blocks[0]).toEqual({
      heading: "AC-1 Contact form phone length boundaries  (linked to story 176)",
      items: [
        "1. Open the guest website home page. → The home page is displayed.",
        "2. Submit an 11-character phone number. → The message is accepted.",
      ],
    });
  });

  it("a bug for Azure DevOps is named as a bug, with its text read out of the HTML", () => {
    const p = plainApproval({
      summary: "",
      calls: [
        {
          toolName: "ado.wit_work_item_write",
          args: {
            action: "create",
            workItemType: "Bug",
            parentId: 176,
            fields: [
              { name: "System.Title", value: "Contact form scan reports unlabeled message field" },
              {
                name: "Microsoft.VSTS.TCM.ReproSteps",
                format: "Html",
                value:
                  "<p><strong>Test:</strong> AC-story Contact form</p><ol><li>Open the home page.</li><li>Run the scan on <code>#contact</code>.</li></ol><p><strong>ACTUAL:</strong> a &quot;label&quot; violation &amp; nothing else.</p>",
              },
            ],
          },
        },
      ],
    });
    expect(p.title).toBe("File 1 bug in Azure DevOps");
    expect(p.hint).toContain("Approve only if the application really behaves this way");
    expect(p.blocks[0]?.heading).toBe(
      "Bug: Contact form scan reports unlabeled message field  (under story 176)",
    );
    expect(p.blocks[0]?.text).toBe(
      'Test: AC-story Contact form\n\n- Open the home page.\n- Run the scan on #contact.\nACTUAL: a "label" violation & nothing else.',
    );
  });

  it("a run's comment, a Jira record and a Jira bug each say what is written and where", () => {
    expect(
      plainApproval({
        summary: "",
        calls: [
          {
            toolName: "ado.wit_work_item_comment_write",
            args: { action: "add", workItemId: 193, text: "## agentic-qa run\n\n**Suite: green**" },
          },
        ],
      }),
    ).toMatchObject({
      title: "Add a comment to story 193 in Azure DevOps",
      blocks: [{ text: "## agentic-qa run\n\n**Suite: green**" }],
    });
    const record = plainApproval({
      summary: "",
      calls: [
        {
          toolName: "jira.record_qa",
          args: {
            storyKey: "TOOL-6",
            summary: "QA (attestqa): tests for TOOL-6",
            description: [
              { kind: "paragraph", text: "Test cases for TOOL-6." },
              { kind: "table", header: ["ID", "Covers"], rows: [["TOOL-6-D1", "AC-1"]] },
            ],
          },
        },
      ],
    });
    expect(record.title).toBe("Write the test record for TOOL-6 in Jira");
    expect(record.blocks[0]).toEqual({
      heading: "QA (attestqa): tests for TOOL-6",
      text: "Test cases for TOOL-6.\nID | Covers\nTOOL-6-D1 | AC-1",
    });
    const bug = plainApproval({
      summary: "",
      calls: [
        {
          toolName: "jira.create_bug",
          args: {
            storyKey: "TOOL-34",
            summary: "A customer exactly 18 today is refused",
            description: "Registration answers 422.",
            attachments: ["a.png", "trace.zip"],
          },
        },
      ],
    });
    expect(bug.title).toBe("File 1 bug in Jira");
    expect(bug.blocks[0]).toEqual({
      heading: "A customer exactly 18 today is refused  (for story TOOL-34)",
      text: "Registration answers 422.\n\n2 files attached as evidence.",
    });
  });

  it("a locator repair is shown as the line now and the line after", () => {
    const p = plainApproval({
      summary: "",
      note: "LOCATOR REPAIR in pages/guest-home.page.ts\n  Failed selector: getByLabel('Phone number')",
      calls: [
        {
          toolName: "fs.replace_in_file",
          args: {
            path: "pages/guest-home.page.ts",
            old: 'this.phoneInputs = page.getByLabel("Phone number");',
            new: 'this.phoneInputs = page.getByRole("textbox", { name: "Phone" });',
          },
        },
      ],
    });
    expect(p.title).toBe("Change a locator in pages/guest-home.page.ts");
    expect(p.hint).toContain("Deny, and the test stays failing");
    expect(p.blocks[0]?.change).toEqual({
      before: 'this.phoneInputs = page.getByLabel("Phone number");',
      after: 'this.phoneInputs = page.getByRole("textbox", { name: "Phone" });',
    });
  });

  it("pictures for a visual test are named, and the person is told to look first", () => {
    const p = plainApproval({
      summary: "",
      calls: [{ toolName: "pw.approve_snapshots", args: { baselines: ["cart.png"], shown: {} } }],
    });
    expect(p.title).toBe("Accept 1 picture as the approved image");
    expect(p.hint).toContain("Open each picture and look at it first");
    expect(p.blocks[0]?.items).toEqual(["cart.png"]);
  });

  it("a call it does not know is named, never dropped, and mixed requests say each part", () => {
    const unknown = plainApproval({
      summary: "Approve 1 call: git.push(branch=agent/x)",
      calls: [{ toolName: "git.push", args: { branch: "agent/x" } }],
    });
    expect(unknown.title).toBe("Allow 1 action: git.push");
    const mixed = plainApproval({
      summary: "",
      calls: [
        { toolName: "git.push", args: {} },
        { toolName: "pw.run_tests", args: { spec: "tests/a.spec.ts" } },
      ],
    });
    expect(mixed.title).toBe("Run the tests; and Allow 1 action: git.push");
    expect(mixed.blocks.map((b) => b.heading)).toEqual([
      "What would run",
      "Allow 1 action: git.push",
      undefined,
    ]);
    expect(plainApproval({ summary: "Approve nothing", calls: [] }).title).toBe("Approve nothing");
  });

  it("HTML from a tracker field becomes text, and nothing of it stays markup", () => {
    expect(htmlToText("<p>a&nbsp;b</p><ul><li>one</li><li>two &lt;x&gt;</li></ul>")).toBe(
      "a b\n\n- one\n- two <x>",
    );
    expect(htmlToText('<img src=x onerror="alert(1)">text')).toBe("text");
  });
});

describe("where a run is", () => {
  const read = [
    ev("request", { text: "Write tests for AB#193" }),
    ev("call", { server: "ado", toolName: "wit_work_item", args: {} }),
    ev("observation", { ok: true }),
  ];
  const names = (events: AnyRunEvent[], status: string, waiting?: string): string =>
    progressOf(events, status, waiting)
      .steps.map((s) => `${s.name}:${s.state}`)
      .join(" | ");

  it("starts at reading the story and says the model is working", () => {
    const p = progressOf(read, "running");
    expect(p.steps[0]).toEqual({ name: "Read the story", state: "now" });
    expect(p.steps[1]?.state).toBe("todo");
    expect(p.now).toBe("The model is working out the next step. This can take up to a minute.");
  });

  it("reading a Jira story's comments is still reading the story", () => {
    const events = [
      ev("request", { text: "Write tests for SCRUM-42" }),
      ev("policy", { toolName: "jira.list_comments", decision: "execute" }),
      ev("call", { server: "jira", toolName: "list_comments", args: {} }),
      ev("observation", { ok: true }),
    ];
    expect(progressOf(events, "running").steps[0]).toEqual({
      name: "Read the story",
      state: "now",
    });
    const reported = [...events, ev("policy", { toolName: "jira.record_qa", decision: "ask" })];
    expect(progressOf(reported, "running").steps[4]?.state).toBe("now");
  });

  it("names the approval it waits for", () => {
    const events = [
      ...read,
      ev("inference", { toolName: "aqa.test_design", args: {} }),
      ev("policy", { toolName: "aqa.test_design", decision: "ask" }),
      ev("approval_requested", { approvalId: "apr-0001" }),
    ];
    const p = progressOf(events, "running", "Test cases for your approval (4)");
    expect(p.steps[1]).toEqual({ name: "Test cases", state: "now" });
    expect(p.now).toBe("Waiting for you: Test cases for your approval (4).");
  });

  it("says a rule sent the model's step back, and what is running", () => {
    const refused = [
      ...read,
      ev("inference", { toolName: "aqa.test_design", args: {} }),
      ev("policy", { toolName: "aqa.test_design", decision: "refuse", reason: "2 problem(s)" }),
    ];
    expect(progressOf(refused, "running").now).toBe(
      "A rule sent back the model's last step (proposing the test cases); the model is correcting it.",
    );
    const running = [
      ...refused,
      ev("call", { server: "aqa", toolName: "test_design", args: {} }),
      ev("observation", { ok: true }),
      ev("call", { server: "fs", toolName: "write_file", args: {} }),
      ev("observation", { ok: true }),
      ev("call", { server: "pw", toolName: "run_tests", args: {} }),
    ];
    const p = progressOf(running, "running");
    expect(p.now).toBe("Now: running the tests in the browser.");
    expect(p.steps.map((s) => s.state)).toEqual(["done", "done", "done", "now", "todo", "todo"]);
    // A file written after the suite ran is a repair: the run is still at its tests.
    const repair = [
      ...running,
      ev("observation", { ok: true, result: { passed: 1, failed: 1 } }),
      ev("call", { server: "fs", toolName: "replace_in_file", args: {} }),
    ];
    expect(progressOf(repair, "running").steps[3]).toEqual({ name: "Run the tests", state: "now" });
  });

  it("a run that ended done has every step done; a blocked one says what needs a person", () => {
    const body = [
      ...read,
      ev("call", { server: "aqa", toolName: "test_design", args: {} }),
      ev("call", { server: "pw", toolName: "run_tests", args: {} }),
      ev("call", { server: "ado", toolName: "testplan_test_case_write", args: {} }),
    ];
    const done = [...body, ev("end", { status: "done", summary: "All good.", exitCode: 0 })];
    expect(names(done, "done")).toBe(
      "Read the story:done | Test cases:done | Write the tests:done | Run the tests:done | Report:done | Finished:done",
    );
    expect(progressOf(done, "done").now).toBe("The run finished.");
    // Run 20261207T162209Z-cce04124: 24 of 24 passed and the run ended blocked.
    const blocked = [
      ...body,
      ev("verify", {
        done: false,
        gaps: [
          {
            code: "test-does-not-match-its-design",
            message: "the approved design says these tests do something the file does not: D8",
          },
        ],
      }),
      ev("end", { status: "blocked", summary: "verifier gaps remain after retry", exitCode: 2 }),
    ];
    const p = progressOf(blocked, "blocked");
    expect(p.steps[5]).toEqual({ name: "Finished", state: "attention" });
    expect(p.now).toBe(
      "The run finished its work. Its final check left something for a person: see below.",
    );
    expect(p.needs).toEqual([
      "The approved design says these tests do something the file does not: D8",
    ]);
  });

  it("what needs a person is said to a person, not to the model", () => {
    // Run 20261208T011241Z-2add5708 (story 217): the page showed the instruction
    // written for the model, "propose a bug with the tracker's bug tool".
    const message =
      "the suite ran but is not green: 29 passed, 4 failed, 0 skipped. Failing, this story's, " +
      'and with no bug: "AC-3 Back to products returns the customer to the product list". For ' +
      "each: if the test reads the wrong element, reads too early, or asserts something its " +
      "design item does not say, correct the test. If it does what its design item says and " +
      "fails on what the application shows, that is a defect: propose a bug with the tracker's " +
      "bug tool, naming the test, what it expected and what the application did. A person " +
      "decides on it at the end of the run";
    const need = needOf({ code: "suite-not-green", message });
    expect(need).toBe(
      "The tests ran and not all of them pass: 29 passed, 4 failed. Still failing, with no bug " +
        'filed: "AC-3 Back to products returns the customer to the product list". Either the ' +
        "test is wrong or the application is. The test results below say why each one failed. " +
        "Start the run again to have the test corrected, or file a bug if the application is at fault.",
    );
    expect(need).not.toMatch(/tool|design item|For each/);
    expect(
      needOf({
        code: "suite-not-green",
        message:
          'the suite ran but 1 test(s) still have steps bdd2pw left as TODO, which ran empty and checked nothing: "T" (I open it). Implement each of those steps in the spec',
      }),
    ).toMatch(/^1 test\(s\) have a step that was left empty/);
    expect(
      needOf({ code: "suite-not-run", message: "the generated tests were never executed" }),
    ).toBe("The generated tests were never executed");
    // A run that could not go on says so, and gives its own reason.
    const stuck = [
      ...read,
      ev("end", {
        status: "blocked",
        summary: "no progress: the same call(s) were proposed 3 cycles running (fs.read_file).",
        exitCode: 2,
      }),
    ];
    const s = progressOf(stuck, "blocked");
    expect(s.now).toBe("The run stopped before it finished, and needs a person: see below.");
    expect(s.needs).toEqual([
      "No progress: the same call(s) were proposed 3 cycles running (fs.read_file).",
    ]);
  });

  it("a run that stopped at its test cases does not show the tests as run", () => {
    const events = [
      ...read,
      ev("inference", { toolName: "aqa.test_design", args: {} }),
      ev("end", { status: "error", summary: "the model could not be reached", exitCode: 1 }),
    ];
    expect(names(events, "error")).toBe(
      "Read the story:done | Test cases:done | Write the tests:todo | Run the tests:todo | Report:todo | Finished:failed",
    );
    expect(progressOf(events, "error").now).toBe(
      "The run ended (error). the model could not be reached",
    );
  });

  it("a run with the design stage off does not show the test cases as skipped", () => {
    const events = [...read, ev("call", { server: "fs", toolName: "write_file", args: {} })];
    expect(progressOf(events, "running").steps[1]).toEqual({ name: "Test cases", state: "done" });
  });
});

describe("the results of the suite", () => {
  it("there is none before the suite has run", () => {
    expect(resultsOf([ev("request", { text: "x" })])).toBeUndefined();
  });

  it("the last run of the suite, one row per test, with each browser and the reason of a failure", () => {
    const first = ev("call", { server: "pw", toolName: "run_tests", args: {} });
    const second = ev("call", { server: "pw", toolName: "run_tests", args: {} });
    const other = ev("call", { server: "fs", toolName: "read_file", args: {} });
    const r = resultsOf([
      first,
      ev("observation", {
        eventIdOfCall: first.eventId,
        ok: true,
        result: { passed: 0, failed: 1, skipped: 0, green: false, failures: [], tests: [] },
      }),
      other,
      ev("observation", { eventIdOfCall: other.eventId, ok: true, result: { passed: 99 } }),
      second,
      ev("observation", {
        eventIdOfCall: second.eventId,
        ok: true,
        result: {
          passed: 1,
          failed: 1,
          skipped: 0,
          green: false,
          failures: [
            {
              title: "AC-2 sorts",
              file: "a.spec.ts",
              message: "Error: expected $49.99\n    at a.spec.ts:9",
            },
          ],
          tests: [
            {
              title: "AC-1 sorts",
              file: "a.spec.ts",
              status: "passed",
              browsers: [
                { project: "chromium", status: "passed" },
                { project: "webkit", status: "passed" },
              ],
            },
            {
              title: "AC-2 sorts",
              file: "a.spec.ts",
              status: "failed",
              browsers: [
                { project: "chromium", status: "passed" },
                { project: "webkit", status: "failed" },
              ],
            },
          ],
        },
      }),
    ]);
    expect(r).toMatchObject({ passed: 1, failed: 1, green: false, runs: 2 });
    expect(r?.rows).toEqual([
      {
        title: "AC-1 sorts",
        file: "a.spec.ts",
        status: "passed",
        browsers: [
          { name: "chromium", status: "passed" },
          { name: "webkit", status: "passed" },
        ],
      },
      {
        title: "AC-2 sorts",
        file: "a.spec.ts",
        status: "failed",
        browsers: [
          { name: "chromium", status: "passed" },
          { name: "webkit", status: "failed" },
        ],
        message: "Error: expected $49.99",
      },
    ]);
  });

  it("an older record that lists only failures still gives its failing rows", () => {
    const call = ev("call", { server: "pw", toolName: "run_tests", args: {} });
    const r = resultsOf([
      call,
      ev("observation", {
        eventIdOfCall: call.eventId,
        ok: true,
        result: {
          passed: 0,
          failed: 1,
          skipped: 3,
          green: false,
          failures: [{ title: "Story: scan", file: "e.spec.ts", message: "Error: axe violations" }],
        },
      }),
    ]);
    expect(r?.rows).toEqual([
      {
        title: "Story: scan",
        file: "e.spec.ts",
        status: "failed",
        browsers: [],
        message: "Error: axe violations",
      },
    ]);
  });
});

// Run 20261207T174202Z-2cb9bf31 (story 195, live SauceDemo): the second of three locator
// changes the agent made without asking. The test passed after it.
describe("a locator change that finds less exactly says so", () => {
  it("the first match on the page in place of the named product's own button", async () => {
    const { weakerLocator, plainApproval: plain } = await import("../src/serve/plain.js");
    const before = '  await item.getByRole("button", { name: "Remove" }).click();';
    const after = '  await page.getByRole("button", { name: "Remove" }).first().click();';
    expect(weakerLocator(before, after)).toContain("takes the first match on the page");
    const p = plain({
      summary: "Approve 1 call",
      note: "LOCATOR REPAIR",
      calls: [
        {
          toolName: "fs.replace_in_file",
          args: { path: "tests/epic-107-cart-and-checkout.spec.ts", old: before, new: after },
        },
      ],
    });
    expect(p.title).toBe("Change a locator in tests/epic-107-cart-and-checkout.spec.ts");
    expect(p.blocks[0]?.warning).toContain("Weaker than before");
  });

  it("a dropped condition, or the whole page in place of one part of it", async () => {
    const { weakerLocator } = await import("../src/serve/plain.js");
    expect(
      weakerLocator(
        `page.locator('[data-test="cart-item"]').filter({ hasText: "Sauce Labs Bike Light" })`,
        `page.locator('[data-test="inventory-item"]')`,
      ),
    ).toContain("drops a condition");
    expect(weakerLocator(`row.locator(".price")`, `page.locator(".price")`)).toContain(
      "looks at the whole page",
    );
  });

  it("says nothing of a change that is as exact as before", async () => {
    const { weakerLocator } = await import("../src/serve/plain.js");
    // The first and the third change of the same run: another way to the same named element.
    expect(
      weakerLocator(
        `page.locator('[data-test="cart-item"]').filter({ hasText: productName })`,
        'page.getByRole("button", { name: `View details for ${productName}` })',
      ),
    ).toBeUndefined();
    expect(weakerLocator(`page.getByText("Log in")`, `page.getByText("Login")`)).toBeUndefined();
    expect(
      weakerLocator(`page.locator("li").first()`, `page.locator("li.item").first()`),
    ).toBeUndefined();
  });
});
