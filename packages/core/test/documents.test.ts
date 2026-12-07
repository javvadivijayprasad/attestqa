import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectDocuments } from "../src/knowledge/build.js";
import { docxText, zipEntry } from "../src/knowledge/docx.js";
import type { ServeContext } from "../src/serve/api.js";
import {
  documentsBuild,
  documentsPaths,
  documentsSearch,
  documentsView,
} from "../src/serve/documents.js";
import { docxOf, zipOf } from "./docx-fixture.js";

/**
 * Requirement documents (3.1.0): a Word file is read like Markdown, and the
 * page can name the folders, build the index and try the search a run makes.
 */
const RULES = docxOf([
  "# Checkout rules",
  "Rules for the checkout of the shop.",
  "## Postal code",
  "The postal code must be 5 digits &amp; nothing else.",
  "Field | Rule",
  "First name | required, at most 40 characters",
  "## Cart",
  "#1 rule: the badge shows the number of items.",
]);

describe("a Word document is read as its text", () => {
  it("turns headings into # lines, table rows into one line, and decodes entities", () => {
    const read = docxText(RULES);
    if (!("text" in read)) throw new Error(read.problem);
    expect(read.text).toBe(
      [
        "# Checkout rules",
        "",
        "Rules for the checkout of the shop.",
        "",
        "## Postal code",
        "",
        "The postal code must be 5 digits & nothing else.",
        "",
        "| Field | Rule |",
        "| First name | required, at most 40 characters |",
        "",
        "## Cart",
        "",
        // A body line that starts with # must not become a heading of the document.
        "\\#1 rule: the badge shows the number of items.",
        "",
      ].join("\n"),
    );
  });

  it("reads a stored (not deflated) part, and says why a file cannot be read", () => {
    expect(zipEntry(zipOf({ "a.txt": "hello" }, 0), "a.txt").toString()).toBe("hello");
    expect(docxText(Buffer.from("not a zip at all, just some text in a file"))).toEqual({
      problem: "not a Word document that can be read (not a zip file)",
    });
    expect(docxText(zipOf({ "other.xml": "<x/>" }))).toEqual({
      problem: "not a Word document that can be read (no word/document.xml in it)",
    });
    // A deflate stream that is cut short is a damaged file, not a crash.
    const cut = Buffer.from(RULES);
    cut.fill(0xff, 80, 120);
    expect("problem" in docxText(cut)).toBe(true);
  });
});

describe("the Documents screen's server side", () => {
  let root: string;
  let ctx: ServeContext;
  const CONFIG = [
    "agent:",
    "  # the model",
    "  model: claude-sonnet-4-6",
    '  servers: ["ado", "playwright"]',
    "  scope:",
    '    work_items: ["AB#1-AB#99"]',
    '    paths: ["tests/**"]',
    "  budgets:",
    "    steps: 15",
    "    tokens: 100000",
    "",
  ].join("\n");

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "aqa-docs-"));
    mkdirSync(join(root, "docs", "requirements"), { recursive: true });
    writeFileSync(join(root, "docs", "requirements", "checkout.docx"), RULES);
    writeFileSync(
      join(root, "docs", "requirements", "login.md"),
      "# Login\n\nA locked out user sees the message: Sorry, this user has been locked out.\n",
    );
    writeFileSync(join(root, "docs", "requirements", "old-spec.pdf"), "%PDF-1.4 …");
    writeFileSync(join(root, "docs", "requirements", "~$eckout.docx"), "lock");
    writeFileSync(join(root, "ai-quality.config.yaml"), CONFIG, "utf8");
    ctx = {
      configFile: join(root, "ai-quality.config.yaml"),
      workspace: root,
      ledgerRoot: join(root, ".aqa"),
    };
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("collects Word beside Markdown, lists a PDF as left out, and passes a lock file over", () => {
    const got = collectDocuments(root, ["docs/requirements"], ctx.ledgerRoot);
    expect(got.documents.map((d) => d.file)).toEqual([
      "docs/requirements/checkout.docx",
      "docs/requirements/login.md",
    ]);
    expect(got.skipped).toEqual([
      {
        file: "docs/requirements/old-spec.pdf",
        why: "a PDF, which this version does not read: save it as Word (.docx), Markdown or text",
      },
    ]);
    expect(got.problems).toEqual([]);
  });

  it("before anything is set: offers the folder that holds documents and says nothing is read", async () => {
    const v = await documentsView(ctx);
    expect(v.paths).toEqual([]);
    expect(v.folders).toEqual(["docs/requirements"]);
    expect(v.index).toBeUndefined();
    expect(v.noIndex).toBe("No folder is named yet.");
    expect(documentsSearch(ctx, "postal code")).toEqual({
      ok: false,
      message: "The documents have not been read yet.",
    });
  });

  it("names the folder in the config, touching nothing else, then reads and searches it", async () => {
    expect(await documentsPaths(ctx, ["docs\\requirements\\"])).toEqual({
      ok: true,
      paths: ["docs/requirements"],
    });
    const text = readFileSync(ctx.configFile, "utf8");
    expect(text).toContain("  # the model\n  model: claude-sonnet-4-6\n");
    expect(text).toContain('  knowledge:\n    paths: ["docs/requirements"]\n');
    expect(text.replace('  knowledge:\n    paths: ["docs/requirements"]\n', "")).toBe(CONFIG);

    const built = await documentsBuild(ctx, "9.9.9", () => new Date("2026-12-07T10:00:00Z"));
    expect(built).toMatchObject({ ok: true, files: 2, leftOut: 1 });

    const v = await documentsView(ctx);
    expect(v.index).toMatchObject({
      files: 2,
      version: "9.9.9",
      built: "2026-12-07T10:00:00.000Z",
    });
    expect(v.outOfDate).toBeUndefined();
    expect(v.files.map((f) => f.file)).toEqual([
      "docs/requirements/checkout.docx",
      "docs/requirements/login.md",
    ]);
    expect(v.leftOut.map((f) => f.file)).toEqual(["docs/requirements/old-spec.pdf"]);

    // A story's title and criteria as the words: the Word file's passage is found.
    const found = documentsSearch(ctx, "Checkout: the postal code is checked before the order");
    if (!found.ok) throw new Error(found.message);
    expect(found.passages[0]).toMatchObject({
      file: "docs/requirements/checkout.docx",
      heading: "Checkout rules > Postal code",
    });
    expect(found.passages[0]?.text).toContain("must be 5 digits");

    // A document changed after the build is said, here and at the search.
    writeFileSync(join(root, "docs", "requirements", "login.md"), "# Login\n\nChanged.\n");
    expect((await documentsView(ctx)).outOfDate).toContain("1 changed");
    const again = documentsSearch(ctx, "postal code");
    expect(again.ok && again.outOfDate).toBe(
      "The documents have changed since they were last read.",
    );
  });

  it("refuses a folder outside the project, one that is not there, and leaves the file alone", async () => {
    for (const [paths, why] of [
      [["C:\\Users\\me\\Documents"], "must be relative to the workspace"],
      [["../elsewhere"], "must stay inside the workspace"],
      [["docs/none"], "is not in"],
      [["node_modules/x"], "never indexed"],
    ] as const) {
      const r = await documentsPaths(ctx, [...paths]);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.message).toContain(why);
    }
    expect(readFileSync(ctx.configFile, "utf8")).toBe(CONFIG);
    expect(await documentsBuild(ctx, "9.9.9")).toEqual({
      ok: false,
      message: "Name a folder first.",
    });
  });

  it("an empty list takes agent.knowledge out again", async () => {
    await documentsPaths(ctx, ["docs/requirements"]);
    expect(await documentsPaths(ctx, [])).toEqual({ ok: true, paths: [] });
    expect(readFileSync(ctx.configFile, "utf8")).toBe(CONFIG);
  });
});
