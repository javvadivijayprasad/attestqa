import { afterAll, beforeAll, expect, it } from "vitest";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { buildIndex } from "../src/knowledge/build.js";
import { startServer, type ServeOptions, type Serving } from "../src/serve/server.js";
import {
  asking,
  CONFIG,
  fixture,
  folder,
  KEY,
  MODEL,
  OLD_POLICY,
  PENDING,
  POLICY,
  put,
  reply,
  Scripted,
  SME_PAGE as S,
  type AskModel,
  type AskSetup,
  type Asking,
  type Reply,
} from "./sme/planned.js";
import { describe } from "vitest";

/**
 * The Domain SME tab (3.3.0, U-01 to U-18, and the page's side of A-13 and
 * A-14): `aqa serve` opened in Chromium, with the model stand-in.
 *
 * Each case has a project and a server of its own, so no case sees another's
 * questions. The element names are in `SME_PAGE` of `sme/planned.ts`.
 */
const HAS_BROWSER = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

const API = [
  "openapi: 3.0.3",
  "info: { title: Motorline API, version: '1' }",
  "paths:",
  "  /policies:",
  "    post:",
  "      operationId: createPolicy",
  "      summary: Create a policy",
  "      responses: { '201': { description: The policy was created. } }",
  "    get:",
  "      summary: List the policies",
  "      responses: { '200': { description: One page of policies. } }",
  "components:",
  "  schemas:",
  "    Policy: { type: object, properties: { number: { type: string } } }",
  "",
].join("\n");
const DOCS = { "policy.md": POLICY, "old/policy-2024.md": OLD_POLICY };
const QUESTION = "Within how many days can a policy be cancelled?";

type Opening = { page: Page; model: Scripted; url: string; requests: string[]; errors: string[] };

describe.skipIf(PENDING.page || !HAS_BROWSER)("the Domain SME tab", () => {
  let browser: Browser;
  const servers: Serving[] = [];

  beforeAll(async () => {
    browser = await chromium.launch();
  }, 60000);
  afterAll(async () => {
    for (const s of servers) await s.close();
    await browser?.close();
  }, 60000);

  /** A server over this project, and a page on it. `replies` are what the model will say, in order. */
  const open = async (
    project: { root: string; ledgerRoot: string; configFile: string },
    replies: Array<string | Error> = [],
    at = "#/sme",
    view: { width: number; height: number; dark?: boolean } = { width: 1280, height: 900 },
  ): Promise<Opening> => {
    const model = new Scripted(replies);
    mkdirSync(join(project.ledgerRoot, "runs"), { recursive: true });
    const options: ServeOptions & { askModel: (setup: AskSetup) => AskModel } = {
      ctx: {
        configFile: project.configFile,
        workspace: project.root,
        ledgerRoot: project.ledgerRoot,
      },
      version: "3.3.0",
      port: 0,
      envFile: join(project.root, ".env"),
      askModel: model.make,
    };
    const serving = await startServer(options);
    servers.push(serving);
    const page = await browser.newPage({
      viewport: { width: view.width, height: view.height },
      colorScheme: view.dark ? "dark" : "light",
    });
    const requests: string[] = [];
    const errors: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${serving.url}${at}`);
    return { page, model, url: serving.url, requests, errors };
  };
  const send = async (o: Opening, question = QUESTION): Promise<void> => {
    await o.page.locator(S.question).fill(question);
    await o.page.locator(S.question).press("Enter");
    await o.page.locator(S.answer).first().waitFor({ timeout: 20000 });
  };
  const cancelling = (a: Asking): string => a.id("Cancelling", "policy.md");
  const answer = (a: Asking, ...sentences: Reply["sentences"]): string =>
    reply({
      result: "answered",
      sentences:
        sentences.length > 0
          ? sentences
          : [
              {
                text: "A policy can be cancelled within 30 days of its start.",
                citations: [
                  { passage: cancelling(a), quote: "cancelled within 30 days of its start" },
                ],
              },
            ],
    });
  /** A project whose config names a folder and whose documents are not read. */
  const unread = (config = CONFIG, env = `OPENAI_API_KEY=${KEY}\n`) => {
    const root = folder();
    put(root, { "ai-quality.config.yaml": config, ".env": env, "docs/policy.md": POLICY });
    return {
      root,
      ledgerRoot: join(root, ".aqa"),
      configFile: join(root, "ai-quality.config.yaml"),
    };
  };

  // ---- the menu and the two parts (U-01, U-02) --------------------------

  it("T-U-01a: the menu has Domain SME and no Documents", async () => {
    const o = await open(await asking(DOCS));
    const menu = await o.page.locator("nav a").allTextContents();
    expect(menu).toContain("Domain SME");
    expect(menu).not.toContain("Documents");
    await o.page.locator(S.menu).click();
    await o.page.locator(S.ask).waitFor();
  }, 60000);

  it("T-U-01b: the address #/documents opens the Sources part", async () => {
    const o = await open(await asking(DOCS), [], "#/documents");
    await o.page.locator(S.sources).waitFor();
    expect(await o.page.locator(S.sources).isVisible()).toBe(true);
    expect(await o.page.locator("#doc-paths").inputValue()).toBe("docs");
    expect(await o.page.locator(S.tabSources).getAttribute("aria-selected")).toBe("true");
  }, 60000);

  it("T-U-02a: with documents read, Ask is shown first", async () => {
    const o = await open(await asking(DOCS));
    await o.page.locator(S.question).waitFor();
    expect(await o.page.locator(S.tabAsk).getAttribute("aria-selected")).toBe("true");
    expect(await o.page.locator(S.sources).isVisible()).toBe(false);
    await o.page.locator(S.tabSources).click();
    await o.page.locator("#doc-paths").waitFor();
  }, 60000);

  it("T-U-02b: with nothing read, Sources is shown first", async () => {
    const o = await open(unread());
    await o.page.locator("#doc-read").waitFor();
    expect(await o.page.locator(S.tabSources).getAttribute("aria-selected")).toBe("true");
  }, 60000);

  // ---- Sources (U-03 to U-05) -------------------------------------------

  it("T-U-03a: Sources does what the Documents screen did: folders, Save and read, read, left out, search", async () => {
    const p = unread();
    put(p.root, { "docs/notes.doc": "an old Word file" });
    const o = await open(p, [], "#/documents");
    await expect.poll(() => o.page.locator("#doc-index").textContent()).toContain("not been read");
    expect(await o.page.locator("#doc-paths").inputValue()).toBe("docs");
    await o.page.locator("#doc-read").click();
    await expect.poll(() => o.page.locator("#doc-index").textContent()).toContain("passage");
    expect(await o.page.locator("#doc-files").textContent()).toContain("docs/policy.md");
    expect(await o.page.locator("#doc-left").textContent()).toContain("notes.doc");
    await o.page.locator("#doc-query").fill("cancelled days");
    await o.page.locator("#doc-search").click();
    await expect
      .poll(() => o.page.locator("#doc-hits .passage").first().textContent())
      .toContain("cancelled within 30 days");
    // Now that they are read, Ask has its field.
    await o.page.locator(S.tabAsk).click();
    await o.page.locator(S.question).waitFor();
    expect(o.errors).toEqual([]);
  }, 60000);

  it("T-U-04a: what was read is listed by kind, each with its class; the API row gives operations and schemas", async () => {
    const a = await asking({ ...DOCS, "claims.pdf": fixture("text.pdf"), "api.yaml": API });
    const o = await open(a, [], "#/documents");
    await o.page.locator(S.kinds).first().waitFor();
    const rows = await o.page.locator(S.kinds).allTextContents();
    expect(rows).toHaveLength(3);
    const row = (word: string): string => rows.find((r) => r.includes(word)) ?? "";
    expect(row("Specification files")).toMatch(/2 files/);
    expect(row("PDF")).toMatch(/1 file/);
    expect(row("API documents")).toMatch(/2 operations/);
    expect(row("API documents")).toMatch(/1 schema/);
    for (const r of rows) expect(r).toContain("specified");
  }, 60000);

  it("T-U-05a: a scanned PDF is listed under Left out with its pages, and no sentence says a PDF is not read", async () => {
    const a = await asking({ ...DOCS, "acceptance.pdf": fixture("scans.pdf") });
    const o = await open(a, [], "#/documents");
    await expect.poll(() => o.page.locator("#doc-left").textContent()).toContain("acceptance.pdf");
    expect(await o.page.locator("#doc-left").textContent()).toContain("pages 2 to 3 have no text");
    const all = (await o.page.locator("main").textContent()) ?? "";
    expect(all).not.toContain("A PDF is not read");
    expect(all).not.toContain("does not read");
  }, 60000);

  // ---- asking (U-06 to U-08) --------------------------------------------

  it("T-U-06a: Enter sends the question; the button is off and the page says it is working until the answer", async () => {
    const a = await asking(DOCS);
    const o = await open(a, [answer(a)]);
    await o.page.locator(S.question).waitFor();
    expect(await o.page.locator(`${S.ask} input, ${S.ask} textarea`).count()).toBe(1);
    // Hold the answer back, so that the waiting state can be seen.
    let release: () => void = () => {};
    await o.page.route("**/sme/ask", async (route) => {
      await new Promise<void>((r) => (release = r));
      await route.continue();
    });
    await o.page.locator(S.question).fill(QUESTION);
    await o.page.locator(S.question).press("Enter");
    await expect.poll(() => o.page.locator(S.send).isDisabled()).toBe(true);
    expect(await o.page.locator(S.working).isVisible()).toBe(true);
    expect(await o.page.locator(S.answer).count()).toBe(0);
    release();
    await o.page.locator(S.answer).waitFor({ timeout: 20000 });
    expect(await o.page.locator(S.send).isDisabled()).toBe(false);
    expect(await o.page.locator(S.working).isVisible()).toBe(false);
    expect(o.model.requests).toHaveLength(1);
  }, 60000);

  it("T-U-07a: before the first question the note names the model and says the passages are sent to it", async () => {
    const a = await asking(DOCS);
    const o = await open(a, [answer(a)]);
    const note = (await o.page.locator(S.first).textContent()) ?? "";
    expect(note).toContain(MODEL);
    expect(note).toMatch(/passages/);
    expect(note).toMatch(/sent/);
    await send(o);
    await o.page.reload();
    await o.page.locator(S.question).waitFor();
    expect(await o.page.locator(S.first).count()).toBe(0);
  }, 60000);

  it("T-U-08a: with no folder named there is no field: what is missing, and a link to Sources", async () => {
    const o = await open(unread(CONFIG.replace('  knowledge:\n    paths: ["docs"]\n', "")));
    await o.page.locator(S.tabAsk).click();
    await o.page.locator(S.missing).waitFor();
    expect(await o.page.locator(S.question).count()).toBe(0);
    expect(await o.page.locator(S.missing).textContent()).toMatch(/folder/);
    await o.page.locator(`${S.missing} a`).click();
    await o.page.locator("#doc-paths").waitFor();
  }, 60000);

  it("T-U-08b: with no model key there is no field: it says so, and links to Set up", async () => {
    const a = await asking(DOCS, "# no key\n");
    const o = await open(a);
    await o.page.locator(S.missing).waitFor();
    expect(await o.page.locator(S.question).count()).toBe(0);
    expect(await o.page.locator(S.missing).textContent()).toMatch(/key/);
    expect(await o.page.locator(`${S.missing} a`).getAttribute("href")).toBe("#/setup");
  }, 60000);

  // ---- an answer (U-09 to U-12, U-15) -----------------------------------

  it("T-U-09a: three sentences, each followed by the numbers of its passages", async () => {
    const a = await asking(DOCS);
    const id = cancelling(a);
    const o = await open(a, [
      answer(
        a,
        {
          text: "A policy can be cancelled within 30 days of its start.",
          citations: [{ passage: id, quote: "cancelled within 30 days of its start" }],
        },
        {
          text: "After that the customer pays a fee.",
          citations: [{ passage: id, quote: "After that the customer pays a fee." }],
        },
        {
          text: "The old text gave less time.",
          citations: [
            {
              passage: a.id("Cancelling", "policy-2024.md"),
              quote: "A policy can be cancelled within 14 days of its start.",
            },
            { passage: id, quote: "A policy can be cancelled within 30 days" },
          ],
        },
      ),
    ]);
    await send(o);
    const sentences = o.page.locator(S.sentence);
    expect(await sentences.count()).toBe(3);
    expect(await sentences.nth(0).textContent()).toContain("within 30 days of its start.");
    expect(await sentences.nth(0).locator(S.cite).allTextContents()).toEqual(["1"]);
    expect(await sentences.nth(1).locator(S.cite).allTextContents()).toEqual(["1"]);
    expect(await sentences.nth(2).locator(S.cite).allTextContents()).toEqual(["2", "1"]);
    expect(await o.page.locator(S.verdict).getAttribute("data-result")).toBe("answered");
  }, 60000);

  it("T-U-09b: an answer of steps is a numbered list", async () => {
    const list = Array.from(
      { length: 4 },
      (_, i) => `${i + 1}. Do part ${i + 1} of sending the form in.`,
    );
    const a = await asking({ "sending.md": `# Sending\n\n## Steps\n\n${list.join("\n")}\n` });
    const o = await open(a, [
      reply({
        result: "answered",
        sentences: list.map((l) => ({
          text: l.slice(3),
          step: true,
          citations: [{ passage: a.id("Steps"), quote: l.slice(3) }],
        })),
      }),
    ]);
    await send(o, "Give me the steps to send the form in");
    const steps = o.page.locator(S.steps);
    expect(await steps.count()).toBe(4);
    expect(await steps.nth(3).textContent()).toContain("Do part 4 of sending the form in.");
  }, 60000);

  it("T-U-10a: each cited passage shows number, file, heading path, lines or page, date, class, and the quoted words marked", async () => {
    const a = await asking({ ...DOCS, "claims.pdf": fixture("text.pdf") });
    const paid = a.passages.find((p) => p.text.includes("paid within 30 days"));
    const o = await open(a, [
      answer(
        a,
        {
          text: "A policy can be cancelled within 30 days of its start.",
          citations: [{ passage: cancelling(a), quote: "cancelled within 30 days of its start" }],
        },
        {
          text: "An accepted claim is paid within 30 days.",
          citations: [
            { passage: paid?.id ?? "", quote: "A claim that is accepted is paid within 30 days." },
          ],
        },
      ),
    ]);
    await send(o, "When is a claim paid, and within how many days can a policy be cancelled?");
    const first = o.page.locator(`${S.passage}[data-n="1"]`);
    const where = (await first.locator(S.where).textContent()) ?? "";
    expect(where).toContain("docs/policy.md");
    expect(where).toContain("Motorline policies › Cancelling");
    expect(where).toMatch(/lines? 5/);
    expect(where).toMatch(/20\d\d/);
    expect(await first.locator(".cls").textContent()).toBe("specified");
    expect(await first.locator("mark").allTextContents()).toEqual([
      "cancelled within 30 days of its start",
    ]);
    const second = o.page.locator(`${S.passage}[data-n="2"]`);
    const pdf = (await second.locator(S.where).textContent()) ?? "";
    expect(pdf).toContain("docs/claims.pdf");
    // It starts on page 2, and the sentence is on page 3 (R-03).
    expect(pdf).toContain("pages 2-3");
    expect(pdf).not.toMatch(/lines?/);
    expect(await second.locator("mark").textContent()).toBe(
      "A claim that is accepted is paid within 30 days.",
    );
  }, 60000);

  it("T-U-11a: choosing a number brings its passage into view and outlines it", async () => {
    const a = await asking(DOCS);
    const o = await open(a, [answer(a)], "#/sme", { width: 1280, height: 420 });
    await send(o);
    await o.page.locator(S.sentence).first().locator(S.cite).click();
    const sel = JSON.stringify(`${S.passage}[data-n="1"]`);
    await expect
      .poll(() => o.page.evaluate(`document.querySelector(${sel}).classList.contains("on")`))
      .toBe(true);
    await expect
      .poll(() =>
        o.page.evaluate(
          `(() => { const r = document.querySelector(${sel}).getBoundingClientRect(); return r.top >= 0 && r.top < window.innerHeight; })()`,
        ),
      )
      .toBe(true);
    expect(
      await o.page.evaluate(`getComputedStyle(document.querySelector(${sel})).outlineStyle`),
    ).not.toBe("none");
  }, 60000);

  it("U-11, U-16: on a narrow screen neither a passage nor an opened answer ends under the header", async () => {
    const a = await asking(DOCS);
    const o = await open(a, [answer(a)], "#/sme", { width: 360, height: 700 });
    await send(o);
    const clear = (sel: string): Promise<unknown> =>
      o.page.evaluate(
        `(() => { const r = document.querySelector(${JSON.stringify(
          sel,
        )}).getBoundingClientRect(); return r.top >= document.querySelector("header").getBoundingClientRect().bottom && r.top < window.innerHeight; })()`,
      );
    await o.page.evaluate("window.scrollTo(0, document.body.scrollHeight)");
    await o.page.locator(S.asked).first().click();
    await expect.poll(() => clear(S.answer)).toBe(true);
    await o.page.locator(S.cite).first().click();
    await expect.poll(() => clear(`${S.passage}[data-n="1"]`)).toBe(true);
  }, 60000);

  it("T-U-12a: the passages that were sent and not quoted are listed, folded", async () => {
    const rules = Array.from(
      { length: 18 },
      (_, i) =>
        `## Rule ${i + 1}\n\nRule ${i + 1}: a policy of group ${i + 1} can be cancelled within ${i + 10} days.\n`,
    );
    const a = await asking({ "rules.md": `# Rules\n\n${rules.join("\n")}` });
    const cite = (n: number) => ({
      text: `A policy of group ${n} can be cancelled within ${n + 9} days.`,
      citations: [
        {
          passage: a.id(`Rule ${n}`),
          quote: `a policy of group ${n} can be cancelled within ${n + 9} days`,
        },
      ],
    });
    const o = await open(a, [answer(a, cite(1), cite(2), cite(3))]);
    await send(o, "Within how many days can a policy of a group be cancelled?");
    const folded = o.page.locator(S.unquoted);
    expect(await folded.locator("summary").textContent()).toContain(
      "15 more passages were sent and not quoted",
    );
    expect(await folded.getAttribute("open")).toBeNull();
    await folded.locator("summary").click();
    expect(await folded.locator("li").count()).toBe(15);
    expect(await o.page.locator(S.passage).count()).toBe(3);
  }, 60000);

  it("T-U-15a: under an answer: verified, dropped, passages sent, tokens, cost", async () => {
    const a = await asking(DOCS);
    const id = cancelling(a);
    const o = await open(a, [
      answer(
        a,
        {
          text: "A policy can be cancelled within 30 days of its start.",
          citations: [{ passage: id, quote: "cancelled within 30 days of its start" }],
        },
        {
          text: "After that the customer pays a fee.",
          citations: [{ passage: id, quote: "After that the customer pays a fee." }],
        },
        {
          text: "Cancelling is free in the first week.",
          citations: [{ passage: id, quote: "Cancelling costs nothing in the first week." }],
        },
      ),
    ]);
    await send(o);
    const checks = (await o.page.locator(S.checks).textContent()) ?? "";
    expect(checks).toContain("2 verified, 1 dropped");
    expect(checks).toMatch(/\d+ passages? sent/);
    expect(checks).toContain("1,200");
    expect(checks).toContain("90");
    expect(checks).toContain("$0.0087");
    // The dropped sentence is shown struck through, under its own label.
    const droppedText = (await o.page.locator(S.dropped).textContent()) ?? "";
    expect(droppedText).toContain("dropped by the check");
    expect(droppedText).toContain("Cancelling is free in the first week.");
    const struck = JSON.stringify(`${S.dropped} s, ${S.dropped} del`);
    expect(
      await o.page.evaluate(
        `getComputedStyle(document.querySelector(${struck})).textDecorationLine`,
      ),
    ).toContain("line-through");
    expect(await o.page.locator(S.sentence).count()).toBe(2);
  }, 60000);

  it("T-U-15b: a model with no price shows tokens and no cost", async () => {
    const a = await asking(DOCS);
    writeFileSync(a.configFile, CONFIG.replace(MODEL, "a-model-with-no-price"));
    const o = await open(a, [answer(a)]);
    await send(o);
    const checks = (await o.page.locator(S.checks).textContent()) ?? "";
    expect(checks).toContain("1,200");
    expect(checks).not.toContain("$");
  }, 60000);

  // ---- the other results (U-13, U-14, A-13, A-14) -----------------------

  it("T-U-13a: not covered, with no model call: its own mark, the nearest passages, and that no model was called", async () => {
    const rules = Array.from(
      { length: 30 },
      (_, i) =>
        `## Note ${i + 1}\n\nNote ${i + 1}: a policy has a number, and the policy number is printed on the policy.\n`,
    );
    const a = await asking({ "notes.md": `# Notes\n\n${rules.join("\n")}` });
    const o = await open(a);
    await send(o, "Does a policy cover zeppelin moorings overnight?");
    expect(await o.page.locator(S.verdict).getAttribute("data-result")).toBe("not_covered");
    expect(await o.page.locator(S.verdict).textContent()).toContain("Not covered");
    const card = (await o.page.locator(S.answer).textContent()) ?? "";
    expect(card).toContain("No model was called");
    expect(card).toContain("nearest passages");
    expect(await o.page.locator(S.passage).count()).toBeGreaterThan(0);
    expect(await o.page.locator(S.sentence).count()).toBe(0);
    expect(o.model.requests).toHaveLength(0);
  }, 60000);

  it("T-U-14a: the documents disagree: its own mark, both sentences, and the note on the story's value", async () => {
    const a = await asking(DOCS);
    const o = await open(a, [
      reply({
        result: "disagree",
        sentences: [
          {
            text: "One document says a policy can be cancelled within 30 days.",
            citations: [{ passage: cancelling(a), quote: "cancelled within 30 days of its start" }],
          },
          {
            text: "Another says within 14 days.",
            citations: [
              {
                passage: a.id("Cancelling", "policy-2024.md"),
                quote: "cancelled within 14 days of its start",
              },
            ],
          },
        ],
      }),
    ]);
    await send(o);
    expect(await o.page.locator(S.verdict).getAttribute("data-result")).toBe("disagree");
    expect(await o.page.locator(S.verdict).textContent()).toContain("The documents disagree");
    expect(await o.page.locator(S.sentence).count()).toBe(2);
    expect(await o.page.locator(S.passage).count()).toBe(2);
    const card = (await o.page.locator(S.answer).textContent()) ?? "";
    expect(card).toMatch(/in a run.*the story's value is used/i);
    // Neither is named as the right one.
    expect(card).not.toMatch(/correct|the right one|current value is/i);
  }, 60000);

  it("T-A-13d: the provider refuses the key: the plain message, and no answer card", async () => {
    const a = await asking(DOCS);
    const o = await open(a, [
      Object.assign(new Error("Incorrect API key provided: sk-test-****0001."), { status: 401 }),
    ]);
    await o.page.locator(S.question).fill(QUESTION);
    await o.page.locator(S.send).click();
    await o.page.locator(S.problem).waitFor({ timeout: 20000 });
    expect(await o.page.locator(S.problem).textContent()).toMatch(/key/i);
    expect(await o.page.locator(S.problem).textContent()).not.toContain("sk-test");
    expect(await o.page.locator(S.answer).count()).toBe(0);
    expect(await o.page.locator(S.send).isDisabled()).toBe(false);
  }, 60000);

  it("T-A-14d: 501 characters typed: the page refuses before sending", async () => {
    const a = await asking(DOCS);
    const o = await open(a, [answer(a)]);
    await o.page.locator(S.question).fill("p".repeat(501));
    await o.page.locator(S.question).press("Enter");
    await o.page.locator(S.problem).waitFor();
    expect(await o.page.locator(S.problem).textContent()).toContain("500");
    expect(o.requests.filter((u) => u.includes("/sme/ask"))).toEqual([]);
    expect(o.model.requests).toHaveLength(0);
    // 500 is sent.
    await o.page.locator(S.question).fill((QUESTION + " " + "x".repeat(500)).slice(0, 500));
    await o.page.locator(S.question).press("Enter");
    await o.page.locator(S.answer).waitFor({ timeout: 20000 });
  }, 60000);

  // ---- questions asked (U-16) -------------------------------------------

  it("T-U-16a: four questions are four rows, newest first; a row opens its answer", async () => {
    const a = await asking(DOCS);
    const o = await open(a, [
      answer(a),
      reply({ result: "not_covered", sentences: [] }),
      answer(a),
    ]);
    await send(o, "First: within how many days can a policy be cancelled?");
    await send(o, "Second: what is the fee for a policy cancelled late?");
    await send(o, "Third: zeppelin moorings overnight?");
    await send(o, "Fourth: within how many days can a policy be cancelled?");
    await expect.poll(() => o.page.locator(S.asked).count()).toBe(4);
    const rows = await o.page.locator(S.asked).allTextContents();
    expect(rows.map((r) => /First|Second|Third|Fourth/.exec(r)?.[0])).toEqual([
      "Fourth",
      "Third",
      "Second",
      "First",
    ]);
    expect(rows[3]).toMatch(/answered/i);
    expect(rows[3]).toContain("1 sentence");
    expect(rows[3]).toContain("$0.0087");
    expect(rows[1]).toMatch(/not covered/i);
    await o.page.locator(S.asked).nth(3).click();
    await expect
      .poll(() => o.page.locator(S.answer).first().textContent())
      .toContain("First: within how many days");
    expect(await o.page.locator(S.sentence).first().textContent()).toContain(
      "within 30 days of its start.",
    );
    // Opening a row asks nothing again.
    expect(o.model.requests).toHaveLength(3);
  }, 90000);

  it("T-U-16b: after a document is changed and read again, the old row shows the passage as it was", async () => {
    const a = await asking(DOCS);
    const o = await open(a, [answer(a)]);
    await send(o);
    writeFileSync(
      join(a.root, "docs", "policy.md"),
      POLICY.replace("within 30 days", "within 60 days"),
    );
    const again = await buildIndex({
      workspace: a.root,
      ledgerRoot: a.ledgerRoot,
      paths: ["docs"],
      version: "3.3.0",
    });
    expect(again.ok).toBe(true);
    await o.page.reload();
    await o.page.locator(S.asked).first().click();
    await o.page.locator(S.passage).first().waitFor();
    const shown = (await o.page.locator(S.passage).first().textContent()) ?? "";
    expect(shown).toContain("within 30 days");
    expect(shown).not.toContain("within 60 days");
    expect(await o.page.locator(`${S.passage} mark`).first().textContent()).toBe(
      "cancelled within 30 days of its start",
    );
  }, 60000);

  // ---- text is text; the page is of this computer (U-17) ----------------

  it("T-U-17a: markup in a passage, a question and a reply is shown as text; no script runs; nothing is fetched from outside", async () => {
    const evil = '<img src=x onerror="window.__sme_hit=1">';
    const a = await asking({
      "policy.md": `# Motorline\n\n## Cancelling\n\nA policy ${evil} can be cancelled within 30 days of its start.\n`,
    });
    const o = await open(a, [
      answer(a, {
        text: `A policy ${evil} can be cancelled within 30 days.`,
        citations: [
          {
            passage: a.id("Cancelling"),
            quote: `A policy ${evil} can be cancelled within 30 days`,
          },
        ],
      }),
    ]);
    await send(o, `Within how many days ${evil} can a policy be cancelled?`);
    await o.page.locator(S.tabSources).click();
    await o.page.locator("#doc-query").fill("cancelled days");
    await o.page.locator("#doc-search").click();
    await o.page.locator("#doc-hits .passage").first().waitFor();
    await o.page.locator(S.tabAsk).click();
    await o.page.locator(S.asked).first().waitFor();
    expect(await o.page.evaluate("window.__sme_hit")).toBeUndefined();
    expect(await o.page.locator("main img").count()).toBe(0);
    expect(await o.page.locator(S.sentence).first().textContent()).toContain(evil);
    expect(await o.page.locator(S.passage).first().textContent()).toContain(evil);
    expect(await o.page.locator(S.asked).first().textContent()).toContain("<img");
    const outside = o.requests.filter(
      (u) => !u.startsWith(o.url) && !u.startsWith("data:") && !u.startsWith("about:"),
    );
    expect(outside).toEqual([]);
    expect(o.errors).toEqual([]);
  }, 60000);

  // ---- narrow, and dark (U-18) ------------------------------------------

  it("T-U-18a: at 360 pixels the page does not scroll sideways, on Ask or on Sources", async () => {
    const a = await asking({ ...DOCS, "api.yaml": API });
    const o = await open(a, [answer(a)], "#/sme", { width: 360, height: 740 });
    const fits = (): Promise<boolean> =>
      o.page.evaluate(
        "document.documentElement.scrollWidth <= window.innerWidth + 1",
      ) as Promise<boolean>;
    await o.page.locator(S.question).waitFor();
    expect(await fits()).toBe(true);
    await send(o);
    expect(await fits()).toBe(true);
    await o.page.locator(S.tabSources).click();
    await o.page.locator("#doc-paths").waitFor();
    expect(await fits()).toBe(true);
  }, 60000);

  it("T-U-18b: in the dark colours, text and marks have a contrast of 4.5 to 1 or more", async () => {
    const a = await asking(DOCS);
    const o = await open(a, [answer(a)], "#/sme", { width: 1280, height: 900, dark: true });
    await send(o);
    const selectors = [
      S.sentence,
      S.verdict,
      `${S.passage} mark`,
      `${S.passage} .cls`,
      S.checks,
      `${S.passage} ${S.where}`,
      S.cite,
    ];
    // Runs in the page: the contrast of each element's text against the first
    // background up the tree that is not transparent (WCAG's formula).
    const ratios = (await o.page.evaluate(`(() => {
      const rgb = (c) => (c.match(/[0-9.]+/g) || []).slice(0, 4).map(Number);
      const lum = (c) => {
        const [r, g, b] = c.map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const back = (el) => {
        for (let e = el; e; e = e.parentElement) {
          const c = rgb(getComputedStyle(e).backgroundColor);
          if (c.length >= 3 && (c[3] === undefined || c[3] > 0.5)) return c;
        }
        return [255, 255, 255];
      };
      return ${JSON.stringify(selectors)}.map((sel) => {
        const el = document.querySelector(sel);
        if (!el) return { sel, ratio: 0 };
        const a = lum(rgb(getComputedStyle(el).color));
        const b = lum(back(el));
        return { sel, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
      });
    })()`)) as Array<{ sel: string; ratio: number }>;
    // The page really is dark: the body's background is.
    const body = await o.page.evaluate("getComputedStyle(document.body).backgroundColor");
    expect(String(body)).not.toBe("rgb(255, 255, 255)");
    for (const r of ratios) expect(r.ratio, r.sel).toBeGreaterThanOrEqual(4.5);
  }, 60000);
});
