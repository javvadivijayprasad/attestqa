import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "@playwright/test";
import { FileApprover } from "../src/runtime/approvers.js";
import {
  approvalsOf,
  checkAdded,
  decide,
  settingsChange,
  settingsView,
  type ServeContext,
} from "../src/serve/api.js";
import { startServer, type Serving } from "../src/serve/server.js";
import { project, RUNNING } from "./serve-fixture.js";

/**
 * A person's own scenarios, from the page (3.2.0, `agent.own_scenarios`).
 *
 * The page checks a scenario with the function the run will call when the
 * answer arrives, and writes into the approval file only scenarios that pass.
 * The editor is on the card only where the run says in the file that it takes
 * them.
 */
const FACTS = { acceptanceCriteria: ["AC-1", "AC-2"], bugs: [], tasks: [] };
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
const LOCKED = {
  covers: "AC-2",
  type: "functional",
  title: "A locked-out user is told why",
  steps: [
    "Given I am on the sign-in page",
    'When I sign in as "locked_out_user"',
    'Then the page displays "Sorry, this user has been locked out."',
  ],
};
const ADDING = { kinds: ["functional"], criteria: ["AC-1", "AC-2"], inScope: ["functional"] };

/** The running run has read its story, and waits for an answer on its design. */
function waiting(ctx: ServeContext, approvalId: string, adding = true) {
  const base = { runId: RUNNING, ts: "2026-12-11T00:00:00Z", prevHash: "", hash: "" };
  const file = join(ctx.ledgerRoot, "runs", RUNNING, "events.jsonl");
  if (!readFileSync(file, "utf8").includes('"story_context"'))
    appendFileSync(
      file,
      [
        {
          ...base,
          eventId: 901,
          kind: "call",
          payload: { server: "aqa", toolName: "story_context", args: {}, startedAt: 0 },
        },
        {
          ...base,
          eventId: 902,
          kind: "observation",
          payload: {
            eventIdOfCall: 901,
            ok: true,
            result: { kind: "preflight", summary: {}, text: "", facts: FACTS },
            artefacts: [],
            durationMs: 1,
          },
        },
      ]
        .map((e) => JSON.stringify(e))
        .join("\n") + "\n",
      "utf8",
    );
  const approver = new FileApprover({
    dir: join(ctx.ledgerRoot, "runs", RUNNING, "approvals"),
    pollMs: 20,
    timeoutMs: 20000,
  });
  const answer = approver.ask({
    approvalId,
    summary: "Approve 1 call: aqa.test_design",
    calls: [{ toolName: "aqa.test_design", args: DESIGN }],
    ...(adding ? { adding: ADDING } : {}),
  });
  return { answer, file: approver.path(approvalId) };
}
const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
};

describe("what the page does with a person's scenarios", () => {
  it("says what the run would make of each, and writes nothing", async () => {
    const ctx = project();
    const { answer, file } = waiting(ctx, "ap-own");
    await until(() => existsSync(file));
    const before = readFileSync(file, "utf8");
    expect(approvalsOf(ctx, RUNNING)[0]?.adding).toEqual(ADDING);
    const noThen = { ...LOCKED, title: "No check", steps: ["Given a page", "When I look"] };
    const r = checkAdded(ctx, RUNNING, "ap-own", [LOCKED, noThen]);
    expect(r.ok && r.scenarios.map((s) => s.id)).toEqual(["D3", undefined]);
    expect(r.ok && r.scenarios[1]?.left).toContain("no Then step");
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(checkAdded(ctx, RUNNING, "ap-own", [{ title: 3 }])).toMatchObject({ ok: false });
    expect(checkAdded(ctx, "..", "ap-own", [LOCKED])).toMatchObject({ ok: false });
    decide(ctx, RUNNING, "ap-own", "denied", undefined);
    await answer;
  });

  it("an approval carries the scenarios to the run; one that would be left out stops the answer", async () => {
    const ctx = project();
    const { answer, file } = waiting(ctx, "ap-own");
    await until(() => existsSync(file));
    const noThen = { ...LOCKED, title: "No check", steps: ["Given a page", "When I look"] };
    const refused = decide(ctx, RUNNING, "ap-own", "approved", undefined, undefined, [noThen]);
    expect(refused).toMatchObject({ ok: false });
    expect(!refused.ok && refused.message).toContain('"No check" cannot be added');
    expect(JSON.parse(readFileSync(file, "utf8")).decision).toBeNull();

    const done = decide(ctx, RUNNING, "ap-own", "approved", undefined, undefined, [
      { ...LOCKED, id: "D3", extra: "not kept" },
    ]);
    expect(done.ok && done.record.added).toEqual([LOCKED]);
    const result = await answer;
    expect(result.decision).toBe("approved");
    expect(result.added).toEqual([LOCKED]);
  });

  it("a run that did not offer it takes none: the answer is refused, a plain approval goes through", async () => {
    const ctx = project();
    const { answer, file } = waiting(ctx, "ap-plain", false);
    await until(() => existsSync(file));
    expect(approvalsOf(ctx, RUNNING)[0]?.adding).toBeUndefined();
    expect(checkAdded(ctx, RUNNING, "ap-plain", [LOCKED])).toMatchObject({
      ok: false,
      message: expect.stringContaining("does not take added scenarios"),
    });
    expect(decide(ctx, RUNNING, "ap-plain", "approved", undefined, undefined, [LOCKED]).ok).toBe(
      false,
    );
    expect(decide(ctx, RUNNING, "ap-plain", "approved", undefined).ok).toBe(true);
    expect((await answer).added).toBeUndefined();
  });

  it("Settings: the tick is written with the one it needs, and goes when that one goes", async () => {
    const ctx = project();
    const view = await settingsView(ctx);
    if (!("values" in view)) throw new Error("no settings");
    expect(view.values.own_scenarios).toBe(false);
    const alone = await settingsChange(ctx, { ...view.values, own_scenarios: true });
    expect(alone).toMatchObject({ ok: false, message: expect.stringContaining("tick that too") });
    const both = await settingsChange(ctx, {
      ...view.values,
      design_scenarios: true,
      own_scenarios: true,
    });
    expect(both.ok && both.after).toContain("own_scenarios: true");
    expect(both.ok && both.after).toContain("design_scenarios: true");
    // A page that does not know the setting leaves the file's value alone.
    const older: Record<string, unknown> = { ...view.values };
    delete older["own_scenarios"];
    const untouched = await settingsChange(ctx, older);
    expect(untouched.ok && untouched.after).not.toContain("own_scenarios");
  });
});

const HAS_BROWSER = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

describe.skipIf(!HAS_BROWSER)("in a browser", () => {
  let browser: Browser;
  let serving: Serving;
  let ctx: ServeContext;
  const problems: string[] = [];

  beforeAll(async () => {
    browser = await chromium.launch();
    ctx = project();
    serving = await startServer({ ctx, version: "9.9.9", port: 0 });
  }, 60000);
  afterAll(async () => {
    await serving?.close();
    await browser?.close();
  }, 60000);

  it("a person writes a scenario, is told what is wrong with it, corrects it, and approves", async () => {
    const { answer } = waiting(ctx, "ap-own");
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto(`${serving.url}#/run/${RUNNING}`);
    const card = page.locator("[data-approval=ap-own]");
    await card.waitFor({ timeout: 20000 });
    await card.locator(".add-own").click();
    await card.locator("#own-covers-ap-own").selectOption("AC-2");
    await card.locator("#own-title-ap-own").fill(LOCKED.title);
    await card.locator("#own-steps-ap-own").fill(LOCKED.steps.slice(0, 2).join("\n"));

    // Approve with a scenario still in the editor: said, nothing sent.
    await card.getByRole("button", { name: "Approve" }).click();
    await expect
      .poll(() => card.locator(".msg.bad").last().textContent())
      .toContain("not added yet");

    // No Then step: the run's own rule, in the page, before anything is written.
    await card.locator(".check-own").click();
    await expect.poll(() => card.locator(".own .msg.bad").textContent()).toContain("no Then step");
    // What was typed is still there after the screen redraws itself.
    await page.waitForTimeout(3500);
    expect(await card.locator("#own-title-ap-own").inputValue()).toBe(LOCKED.title);

    await card.locator("#own-steps-ap-own").fill(LOCKED.steps.join("\n"));
    await card.locator(".check-own").click();
    const added = card.locator("[data-added=D3]");
    await added.waitFor();
    expect(await added.textContent()).toContain("D3 · added by you");
    expect(await added.textContent()).toContain(LOCKED.title);

    await card.getByRole("button", { name: "Approve" }).click();
    const result = await answer;
    expect(result.decision).toBe("approved");
    expect(result.added).toEqual([LOCKED]);
    await page.close();
    expect(problems).toEqual([]);
  }, 60000);

  it("a design the run takes no scenarios for has no editor", async () => {
    const { answer } = waiting(ctx, "ap-plain", false);
    const page = await browser.newPage();
    await page.goto(`${serving.url}#/run/${RUNNING}`);
    const card = page.locator("[data-approval=ap-plain]");
    await card.waitFor({ timeout: 20000 });
    expect(await card.locator(".own").count()).toBe(0);
    await card.getByRole("button", { name: "Deny" }).click();
    expect((await answer).decision).toBe("denied");
    await page.close();
  }, 60000);
});
