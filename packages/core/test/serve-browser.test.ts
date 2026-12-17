import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { gunzipSync } from "node:zlib";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser, type Page } from "@playwright/test";
import { startServer, type Serving } from "../src/serve/server.js";
import type { ServeContext } from "../src/serve/api.js";
import { ENDED, FIXTURE, project, RUNNING, waitingApproval } from "./serve-fixture.js";
import { reportRoot } from "../src/serve/evidence.js";

/**
 * The `aqa serve` page in a real browser: a person answers an approval, saves
 * a setting and starts a run, and the files a run reads are what changes.
 *
 * Runs where Playwright's Chromium is installed (`npx playwright install
 * chromium`) and is skipped where it is not, so a machine without a browser
 * still runs every other test.
 */
const HAS_BROWSER = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

describe.skipIf(!HAS_BROWSER)("the page in a browser", () => {
  let browser: Browser;
  let serving: Serving;
  let ctx: ServeContext;
  const spawned: Array<{ args: string[]; child: EventEmitter & { stderr: PassThrough } }> = [];
  const problems: string[] = [];

  async function open(viewport = { width: 1280, height: 900 }): Promise<Page> {
    const page = await browser.newPage({ viewport });
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto(serving.url);
    await page.waitForSelector("nav a");
    return page;
  }

  beforeAll(async () => {
    browser = await chromium.launch();
    ctx = project();
    serving = await startServer({
      ctx,
      version: "9.9.9",
      port: 0,
      spawner: (args) => {
        const child = Object.assign(new EventEmitter(), {
          stdout: new PassThrough(),
          stderr: new PassThrough(),
          kill: () => true,
        });
        spawned.push({ args, child });
        return child as unknown as ChildProcess;
      },
    });
  }, 60000);

  afterAll(async () => {
    await serving?.close();
    await browser?.close();
  }, 60000);

  it("shows every screen, at desktop and phone width, with no error and no sideways scroll", async () => {
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 390, height: 844 },
    ]) {
      const page = await open(viewport);
      for (const [screen, title] of [
        ["runs", "Runs"],
        ["new", "New run"],
        ["documents", "Documents"],
        ["approvals", "Approvals"],
        ["coverage", "Coverage"],
        ["evaluation", "Evaluation"],
        ["memory", "Memory"],
        ["settings", "Settings"],
        ["setup", "Set up"],
      ] as const) {
        await page.goto(`${serving.url}#/${screen}`);
        // Five seconds, not the default one: under the whole suite's load a screen
        // has twice taken longer to draw (9 Dec 2026), and passed alone each time.
        await expect
          .poll(() => page.locator("main h1").first().textContent(), {
            timeout: 5000,
            message: `the heading of #/${screen} at ${viewport.width}px`,
          })
          .toBe(
            title === "Set up"
              ? "Set up this project"
              : title === "Documents"
                ? "Requirement documents"
                : title,
          );
        await expect
          .poll(() => page.locator("nav a[aria-current=page]").textContent(), { timeout: 5000 })
          .toBe(title);
        expect(await page.locator(".msg.bad").count()).toBe(0);
        expect(
          await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"),
        ).toBe(true);
      }
      await page.close();
    }
    expect(problems).toEqual([]);
  }, 60000);

  it("lists the runs and opens a run down to one ledger event", async () => {
    const page = await open();
    await page.goto(`${serving.url}#/runs`);
    await expect.poll(() => page.locator("tbody tr").count()).toBe(2);
    await page.locator("tbody tr").nth(1).locator("a").click();
    await expect.poll(() => page.locator("#events li").count()).toBeGreaterThan(40);
    await page.locator("#events li button").first().click();
    await expect
      .poll(() => page.locator("#events li pre").first().textContent())
      .toContain('"kind": "request"');
    await page.close();
  }, 60000);

  it("a person denies an approval with a reason, and the waiting run is told", async () => {
    const { answer } = waitingApproval(ctx, "ap-browser");
    const page = await open();
    // The popup says a run needs a decision, on whatever screen the person is.
    await page.goto(`${serving.url}#/runs`);
    await page.locator("#popup").waitFor({ timeout: 20000 });
    expect(await page.locator("#popup").textContent()).toContain("needs your decision");
    // The count is on the Approvals tab; the screen lists the question and leads to it.
    await page.locator("#waiting").click();
    await expect.poll(() => page.locator("main h1").textContent()).toBe("Approvals");
    expect(await page.locator("#popup").isVisible()).toBe(false);
    await page.locator("[data-waiting=ap-browser] .decide").click();
    const card = page.locator("[data-approval=ap-browser]");
    await card.waitFor();
    expect(await card.textContent()).toContain("D1 is new; D2 is already tested.");
    await card.locator("textarea").fill("D1 repeats D2");
    await card.getByRole("button", { name: "Deny" }).click();
    const result = await answer;
    expect(result.decision).toBe("denied");
    expect(result.reason).toBe("D1 repeats D2");
    expect(result.by).toMatch(/^web:/);
    await expect.poll(() => page.locator("#waiting").count()).toBe(0);
    await expect.poll(() => page.locator("[data-approval]").count()).toBe(0);
    await page.close();
  }, 60000);

  it("a setting is shown as the change it would make, then saved to the config file", async () => {
    const before = readFileSync(ctx.configFile, "utf8");
    const page = await open();
    await page.goto(`${serving.url}#/settings`);
    await page.locator("#reserve_steps").fill("15");
    await page.getByRole("button", { name: "Review the change" }).click();
    await page.locator("#diff").waitFor();
    expect(await page.locator("#diff .add").allTextContents()).toEqual([
      "+     reserve:",
      "+       heal:",
      "+         steps: 15",
      "+         tokens: 0",
    ]);
    expect(await page.locator("#diff .del").count()).toBe(0);
    expect(readFileSync(ctx.configFile, "utf8")).toBe(before);
    await page.getByRole("button", { name: "Save to the config file" }).click();
    await page.locator(".msg.ok").waitFor();
    const after = readFileSync(ctx.configFile, "utf8");
    expect(after).toContain("steps: 15");
    expect(after).toContain("# The project's settings. This comment must survive a save.");
    await expect.poll(() => page.locator("#reserve_steps").inputValue()).toBe("15");

    // What the loader refuses is said on the page, and nothing is written.
    await page.locator("#reserve_steps").fill("500");
    await page.getByRole("button", { name: "Review the change" }).click();
    await expect
      .poll(() => page.locator("#change .msg.bad").textContent())
      .toContain("leaves nothing of agent.budgets.steps");
    expect(readFileSync(ctx.configFile, "utf8")).toBe(after);
    await page.close();
    // The browser notes the refusal it was sent; that one is expected here.
    expect(problems.every((p) => p.includes("409"))).toBe(true);
    problems.length = 0;
  }, 60000);

  it("starts a run for a story with the kinds ticked, and follows it to its page", async () => {
    const page = await open();
    await page.goto(`${serving.url}#/new`);
    await page.locator("#story").fill("AB#12");
    expect(await page.locator("#request").inputValue()).toBe(
      "Write and run the tests for story AB#12",
    );
    // The config's kinds are ticked; the later ones cannot be.
    expect(await page.locator("input[name=kind]:checked").count()).toBe(2);
    expect(await page.locator("input[name=later]:disabled").count()).toBeGreaterThan(0);
    expect(await page.locator("#budget").textContent()).toContain("15 steps");
    await page.locator("input[name=kind][value=accessibility]").uncheck();
    await page.locator("#more summary").click();
    await page.locator("input[name=server][value=memory]").check();
    await page.getByRole("button", { name: "Start the run" }).click();
    await expect.poll(() => spawned.length).toBe(1);
    const args = spawned[0]!.args;
    expect(args.slice(0, 2)).toEqual(["run", "Write and run the tests for story AB#12"]);
    expect(args.slice(args.indexOf("--kinds"), args.indexOf("--kinds") + 2)).toEqual([
      "--kinds",
      "functional",
    ]);
    expect(args.slice(args.indexOf("--add-servers"))).toEqual(["--add-servers", "memory"]);
    await expect.poll(() => page.locator("main h1").textContent()).toBe("Starting the run");
    // The run names itself; the page goes to it. Here it is the run on disk.
    spawned[0]!.child.stderr.write('aqa run 20261201T100000Z-aaaaaaaa: "x"\n');
    await expect
      .poll(() => page.url(), { timeout: 15000 })
      .toContain("#/run/20261201T100000Z-aaaaaaaa");
    await expect.poll(() => page.locator("#events li").count()).toBeGreaterThan(40);
    await page.close();
    expect(problems).toEqual([]);
  }, 60000);

  it("waits on the run's page while the run it started has not written anything yet", async () => {
    const before = spawned.length;
    const page = await open();
    await page.goto(`${serving.url}#/new`);
    await page.locator("#story").fill("AB#13");
    await page.getByRole("button", { name: "Start the run" }).click();
    await expect.poll(() => spawned.length).toBe(before + 1);
    // The run has its name seconds before its ledger has a line (20261208T162208Z-dd6ddce6).
    const id = "20261203T100000Z-cccccccc";
    spawned[before]!.child.stderr.write(`aqa run ${id}: "x"\n`);
    await expect.poll(() => page.url(), { timeout: 15000 }).toContain(`#/run/${id}`);
    await expect.poll(() => page.locator("main h1").textContent()).toBe("Starting the run");
    await page.waitForTimeout(1500);
    expect(await page.locator(".msg.bad").count()).toBe(0);
    mkdirSync(join(ctx.ledgerRoot, "runs", id), { recursive: true });
    writeFileSync(
      join(ctx.ledgerRoot, "runs", id, "events.jsonl"),
      FIXTURE.join("\n").split(ENDED).join(id) + "\n",
    );
    await expect
      .poll(() => page.locator("#events li").count(), { timeout: 15000 })
      .toBeGreaterThan(40);
    expect(await page.locator("main h1").first().textContent()).not.toBe("Starting the run");
    await page.close();
    // The browser logs each "not yet" answer; nothing else may be there.
    expect(problems.filter((m) => !m.includes("404"))).toEqual([]);
    problems.length = 0;
  }, 60000);

  it("opens a run's Playwright report from the run's screen, at the second address", async () => {
    const report = reportRoot(ctx.ledgerRoot, ENDED);
    mkdirSync(report, { recursive: true });
    writeFileSync(
      join(report, "index.html"),
      "<html><body><h1>Playwright report</h1></body></html>",
    );
    const page = await open();
    await page.goto(`${serving.url}#/run/${ENDED}`);
    await expect.poll(() => page.locator("#report-link").count()).toBe(1);
    const href = (await page.locator("#report-link").getAttribute("href")) ?? "";
    expect(href).toContain(`http://127.0.0.1:${serving.evidencePort}/`);
    const [tab] = await Promise.all([
      page.context().waitForEvent("page"),
      page.locator("#report-link").click(),
    ]);
    await tab.waitForLoadState();
    expect(await tab.locator("h1").textContent()).toBe("Playwright report");
    // A run that never ran the tests has no such link.
    await page.goto(`${serving.url}#/run/${RUNNING}`);
    await expect.poll(() => page.locator("#events li").count()).toBeGreaterThan(0);
    expect(await page.locator("#report-link").count()).toBe(0);
    await tab.close();
    await page.close();
    expect(problems).toEqual([]);
  }, 60000);

  it("names a folder of documents, reads it, tries a search, and New run offers it", async () => {
    mkdirSync(join(ctx.workspace, "docs", "requirements"), { recursive: true });
    writeFileSync(
      join(ctx.workspace, "docs", "requirements", "rules.md"),
      ["# Checkout", "", "## Postal code", "", "The postal code must be 5 digits.", ""].join("\n"),
    );
    writeFileSync(join(ctx.workspace, "docs", "requirements", "scan.pdf"), "%PDF-1.4");
    const page = await open();
    await page.goto(`${serving.url}#/new`);
    await expect.poll(() => page.locator("#docs").textContent()).toContain("None are read yet");
    expect(await page.locator("#use-docs").count()).toBe(0);

    await page.goto(`${serving.url}#/documents`);
    await expect
      .poll(() => page.locator("#doc-index").textContent())
      .toBe("No folder is named yet.");
    await page.getByRole("button", { name: "+ docs/requirements" }).click();
    expect(await page.locator("#doc-paths").inputValue()).toBe("docs/requirements");
    await page.locator("#doc-read").click();
    await expect
      .poll(() => page.locator("#doc-index").textContent())
      .toContain("1 passage from 1 file,");
    expect(await page.locator("#doc-left").textContent()).toContain("scan.pdf — a PDF");
    expect(readFileSync(ctx.configFile, "utf8")).toContain('paths: ["docs/requirements"]');

    await page.locator("#doc-query").fill("postal code digits");
    await page.locator("#doc-search").click();
    await expect
      .poll(() => page.locator("#doc-hits .passage").first().textContent())
      .toContain("The postal code must be 5 digits.");

    // New run now offers them, ticked, and a run started is given the docs server.
    await page.goto(`${serving.url}#/new`);
    await expect.poll(() => page.locator("#use-docs").isChecked()).toBe(true);
    await page.locator("#story").fill("AB#12");
    const before = spawned.length;
    await page.getByRole("button", { name: "Start the run" }).click();
    await expect.poll(() => spawned.length).toBe(before + 1);
    const args = spawned[before]!.args;
    expect(args.slice(args.indexOf("--add-servers"))).toEqual(["--add-servers", "docs"]);
    await page.close();
    expect(problems).toEqual([]);
  }, 60000);
});

/**
 * A folder attestqa has never been used in, as a person meets it after
 * `npm install attestqa` and `aqa serve` (the full test of 9 Dec 2026).
 */
describe.skipIf(!HAS_BROWSER)("the page in a browser: a project not set up yet", () => {
  let browser: Browser;
  let serving: Serving;
  let dir: string;

  beforeAll(async () => {
    browser = await chromium.launch();
    dir = mkdtempSync(join(tmpdir(), "aqa-first-use-"));
    serving = await startServer({
      ctx: {
        configFile: join(dir, "ai-quality.config.yaml"),
        workspace: dir,
        ledgerRoot: join(dir, ".aqa"),
      },
      version: "9.9.9",
      port: 0,
    });
  }, 60000);

  afterAll(async () => {
    await serving?.close();
    await browser?.close();
  }, 60000);

  it("leads to Set up, points at the field a save needs, and offers the next step once saved", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(serving.url);
    await page.waitForSelector("form#setup");

    // Another screen says why it is closed and leads back here.
    await page.goto(serving.url + "#/documents");
    await page.locator("#to-setup").click();
    await page.waitForSelector("form#setup");

    await page.selectOption("#tracker", "jira");
    await page.fill("#trackerUrl", "https://acme.atlassian.net");
    await page.fill("#email", "qa@acme.example");
    await page.fill("#trackerToken", "tok-SECRET-3");
    await page.selectOption("#model", "openai");
    await page.fill("#modelName", "gpt-5.5");
    await page.fill("#modelKey", "sk-SECRET-2");
    await page.fill("#appUrl", "https://www.saucedemo.com");
    await page.fill("#appUser", "standard_user");
    await page.fill("#appPass", "secret_sauce");

    // One button, and its name promises only a save.
    expect(await page.locator("form#setup button[type=submit]").allTextContents()).toEqual([
      "Save",
    ]);
    expect(await page.locator("#save-start, #save-only").count()).toBe(0);

    // The project key is empty: said at that field, in its own words, and the field has the cursor.
    await page.locator("#save").click();
    const problem = page.locator("#field-problem");
    await problem.waitFor();
    expect(await problem.textContent()).toContain("Jira project key it may work in");
    expect(await page.locator("#scope + #field-problem").count()).toBe(1);
    expect(await page.locator("#scope").getAttribute("aria-invalid")).toBe("true");
    expect(await page.locator("#scope:focus").count()).toBe(1);
    expect(readdirSync(dir)).toEqual([]);

    // Filled in, the save goes through, the note is gone and the next step is offered.
    await page.fill("#scope", "SCRUM");
    await page.locator("#save").click();
    await page.locator("#next-run").waitFor();
    expect(await page.locator(".msg.ok").textContent()).toContain("Wrote");
    expect(await page.locator("#field-problem").count()).toBe(0);
    expect(readFileSync(join(dir, "ai-quality.config.yaml"), "utf8")).toContain(
      'work_items: ["SCRUM-*"]',
    );
    await page.locator("#next-run").click();
    await page.waitForSelector("form#new-run");
    await page.close();
  }, 60000);

  // 9 Dec 2026: back on Set up the form was empty, and a model name changed on it was
  // not saved ("Nothing needed to change"), so the next run used the old model.
  it("opened again, shows what is saved, and a changed model name is saved", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(serving.url + "#/setup");
    await page.waitForSelector("form#setup");
    expect(await page.inputValue("#tracker")).toBe("jira");
    expect(await page.inputValue("#trackerUrl")).toBe("https://acme.atlassian.net");
    expect(await page.inputValue("#scope")).toBe("SCRUM");
    expect(await page.inputValue("#model")).toBe("openai");
    expect(await page.inputValue("#modelName")).toBe("gpt-5.5");
    expect(await page.inputValue("#appUrl")).toBe("https://www.saucedemo.com");
    // A key, a token and a password are never shown again.
    for (const secret of ["#trackerToken", "#modelKey", "#appPass"])
      expect(await page.inputValue(secret)).toBe("");
    expect(await page.content()).not.toMatch(/SECRET|secret_sauce/);

    // Saved as shown: nothing changes.
    const config = join(dir, "ai-quality.config.yaml");
    const before = readFileSync(config, "utf8");
    await page.locator("#save").click();
    await page.locator(".msg.ok").waitFor();
    expect(readFileSync(config, "utf8")).toBe(before);

    // The model name changed: one line of the config changes.
    await page.waitForSelector("form#setup");
    await page.fill("#modelName", "gpt-4o");
    await page.locator("#save").click();
    await page.locator(".msg.ok", { hasText: "gpt-5.5 → gpt-4o" }).waitFor();
    const after = readFileSync(config, "utf8");
    expect(after).toContain("name: gpt-4o");
    expect(after.replace("name: gpt-4o", "name: gpt-5.5")).toBe(before);
    expect(await page.inputValue("#modelName")).toBe("gpt-4o");
    await page.close();
  }, 60000);

  // The run of 9 Dec 2026 that broke its own spec, as its ledger recorded it.
  it("a run that stopped says what a person can do now, and leads to Set up", async () => {
    const run = "20261209T165228Z-1becdb0b";
    mkdirSync(join(dir, ".aqa", "runs", run), { recursive: true });
    writeFileSync(
      join(dir, ".aqa", "runs", run, "events.jsonl"),
      gunzipSync(readFileSync(join(__dirname, "fixtures", "ledgers", `${run}.jsonl.gz`))),
    );
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(serving.url + "#/run/" + run);
    const steps = page.locator("#next-steps li");
    await steps.first().waitFor();
    expect(await steps.count()).toBe(4);
    expect(await steps.nth(0).textContent()).toContain("no longer compiles");
    expect(await steps.nth(3).textContent()).toContain("use a more capable model than gpt-5.5");
    // No test ever ran in it, so there is no result table to qualify.
    expect(await page.locator("#uncompiled").count()).toBe(0);
    await page.locator("#open-setup").click();
    await page.waitForSelector("form#setup");
    await page.close();
  }, 60000);
});
