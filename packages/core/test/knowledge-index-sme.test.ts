import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { join } from "node:path";
import { main } from "../src/cli.js";
import {
  buildIndex,
  collectDocuments,
  KNOWLEDGE_DIR,
  PASSAGES_FILE,
} from "../src/knowledge/build.js";
import { DocsTools } from "../src/mcp/adapters/docs.js";
import { zipOf } from "./docx-fixture.js";
import {
  answerModule,
  built,
  CONFIG,
  fixture,
  folder,
  handIndex,
  KEY,
  needs,
  part,
  passage,
  put,
  Scripted,
  textOf,
} from "./sme/planned.js";

/**
 * The index as a whole (3.3.0): R-18 to R-22 and K-05. The cases the test
 * cases list as additions to `knowledge-index.test.ts` are here, so that the
 * pending mark is in one place. R-01 runs today and is in `sme-unchanged.test.ts`.
 */

// ---- Word files with numbered lists (R-22) ------------------------------

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
/** A paragraph: numbered on itself (`num`, `level`), through a style, or plain. */
const p = (text: string, o: { style?: string; num?: number; level?: number } = {}): string =>
  "<w:p><w:pPr>" +
  (o.style ? `<w:pStyle w:val="${o.style}"/>` : "") +
  (o.num ? `<w:numPr><w:ilvl w:val="${o.level ?? 0}"/><w:numId w:val="${o.num}"/></w:numPr>` : "") +
  `</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
/** numId 1 and 3: decimal numbers. numId 2: bullets. numId 4: letters. Each has two levels. */
const NUMBERING =
  `<?xml version="1.0" encoding="UTF-8"?><w:numbering ${W}>` +
  [
    ["0", "decimal"],
    ["1", "bullet"],
    ["2", "lowerLetter"],
  ]
    .map(
      ([id, fmt]) =>
        `<w:abstractNum w:abstractNumId="${id}">` +
        `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/></w:lvl>` +
        `<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/></w:lvl></w:abstractNum>`,
    )
    .join("") +
  '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
  '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>' +
  '<w:num w:numId="3"><w:abstractNumId w:val="0"/></w:num>' +
  '<w:num w:numId="4"><w:abstractNumId w:val="2"/></w:num>' +
  "</w:numbering>";
/** The style "List Number" numbers its paragraphs with numId 1, as Word's own does. */
const STYLES =
  `<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}>` +
  '<w:style w:type="paragraph" w:styleId="ListNumber"><w:name w:val="List Number"/>' +
  '<w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/>' +
  '<w:pPr><w:numPr><w:numId w:val="2"/></w:numPr></w:pPr></w:style>' +
  "</w:styles>";
const word = (...paragraphs: string[]): Buffer =>
  zipOf({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${paragraphs.join("")}</w:body></w:document>`,
    "word/styles.xml": STYLES,
    "word/numbering.xml": NUMBERING,
  });
const lines = (text: string): string[] => text.split("\n").filter((l) => l.trim() !== "");

afterEach(() => vi.restoreAllMocks());

part("index")("a Word numbered list keeps its numbers (R-22)", () => {
  it("T-R-22a: nine steps numbered through the style List Number start 1. to 9.", async () => {
    // The Toolshop guide, as python-docx wrote it: the style carries the numbering.
    const guide = readFileSync(
      join(
        "..",
        "..",
        "TestRunApplication",
        "toolshop",
        "docs",
        "guides",
        "registering-a-customer.docx",
      ),
    );
    const b = await built({ "guide.docx": guide });
    const steps = b.passages.find((x) => x.heading[x.heading.length - 1] === "Steps");
    const got = lines(steps?.text ?? "");
    expect(got).toHaveLength(9);
    got.forEach((line, i) => expect(line.startsWith(`${i + 1}. `)).toBe(true));
    expect(got[0]).toBe("1. Open the registration page.");
    expect(got[7]).toBe('8. Choose "Register".');
  });

  it("T-R-22b: a list numbered on its paragraphs has numbers; a bullet list has none", async () => {
    const b = await built({
      "lists.docx": word(
        p("Lists", { style: "Heading1" }),
        p("Open the cart.", { num: 1 }),
        p("Choose Proceed to checkout.", { num: 1 }),
        p("Choose Confirm.", { num: 1 }),
        p("A hammer", { num: 2 }),
        p("A saw", { style: "ListBullet" }),
      ),
    });
    const got = lines(textOf(b));
    expect(got).toContain("1. Open the cart.");
    expect(got).toContain("2. Choose Proceed to checkout.");
    expect(got).toContain("3. Choose Confirm.");
    expect(got.some((l) => /^\d+\.\s+A hammer/.test(l))).toBe(false);
    expect(got.some((l) => /^\d+\.\s+A saw/.test(l))).toBe(false);
    expect(textOf(b)).toContain("A hammer");
  });

  it("T-R-22c: each list and each level counts from 1; letters are written as numbers", async () => {
    const b = await built({
      "two.docx": word(
        p("Two lists", { style: "Heading1" }),
        p("First list", { style: "Heading2" }),
        p("Alpha.", { num: 1 }),
        p("Beta.", { num: 1 }),
        p("Second list", { style: "Heading2" }),
        p("Gamma.", { num: 3 }),
        p("Inner one.", { num: 3, level: 1 }),
        p("Inner two.", { num: 3, level: 1 }),
        p("Delta.", { num: 3 }),
        p("Lettered", { style: "Heading2" }),
        p("Epsilon.", { num: 4 }),
        p("Zeta.", { num: 4 }),
      ),
    });
    const got = lines(textOf(b)).map((l) => l.trim());
    for (const want of [
      "1. Alpha.",
      "2. Beta.",
      "1. Gamma.",
      "1. Inner one.",
      "2. Inner two.",
      "2. Delta.",
      "1. Epsilon.",
      "2. Zeta.",
    ])
      expect(got).toContain(want);
  });
});

part("index")("what is never read, and what reading never does", () => {
  it("T-R-18a: the record of questions is not read, wherever the ledger root is", async () => {
    const root = folder();
    put(root, {
      "docs/rules.md": "# Rules\n\nPhone must be between 11 and 21 characters.\n",
      "docs/ledger/sme/questions.jsonl": '{"n":1,"question":"RECORDEDWORD"}\n',
      "docs/ledger/sme/answer-notes.md": "# Answers\n\nRECORDEDWORD in a Markdown file.\n",
    });
    const ledgerRoot = join(root, "docs", "ledger");
    const b = await buildIndex({ workspace: root, ledgerRoot, paths: ["docs"], version: "3.3.0" });
    if (!b.ok) throw new Error(b.message);
    expect(b.manifest.files.map((f) => f.file)).toEqual(["docs/rules.md"]);
    expect(readFileSync(join(b.dir, PASSAGES_FILE), "utf8")).not.toContain("RECORDEDWORD");
    expect(b.dir).toBe(join(ledgerRoot, KNOWLEDGE_DIR));
  });

  needs("pdf")("T-R-18b: a PDF under playwright-report or node_modules is not read", async () => {
    const b = await built({
      "rules.md": "# Rules\n\nOne rule.\n",
      "playwright-report/trace.pdf": fixture("text.pdf"),
      "node_modules/pkg/manual.pdf": fixture("text.pdf"),
      "test-results/run/claims.pdf": fixture("text.pdf"),
    });
    expect(b.files.map((f) => f.file)).toEqual(["docs/rules.md"]);
    expect(b.skipped).toEqual([]);
  });

  needs("pdf")("T-R-19a: reading calls no model and makes no network request", async () => {
    const refuse = (): never => {
      throw new Error("a network request was made while reading documents");
    };
    const calls = [
      vi.spyOn(globalThis, "fetch").mockImplementation(refuse),
      vi.spyOn(http, "request").mockImplementation(refuse),
      vi.spyOn(https, "request").mockImplementation(refuse),
    ];
    const api =
      "openapi: 3.0.3\ninfo:\n  title: A\n  version: '1'\npaths:\n  /a:\n    get:\n      summary: Read a\n      responses:\n        '200':\n          description: ok\n";
    const b = await built({
      "rules.md": "# Rules\n\nOne rule.\n",
      "claims.pdf": fixture("text.pdf"),
      "api.yaml": api,
    });
    expect(b.files).toHaveLength(3);
    for (const c of calls) expect(c).not.toHaveBeenCalled();
  });

  needs("pdf")(
    "T-R-21a: reading the same files twice gives the same passages, byte for byte",
    async () => {
      const files = {
        "rules.md": "# Rules\n\nPhone must be between 11 and 21 characters.\n",
        "claims.pdf": fixture("text.pdf"),
        "pricing.pdf": fixture("outline.pdf"),
        "api.yaml":
          "openapi: 3.0.3\ninfo:\n  title: A\n  version: '1'\npaths:\n  /a:\n    get:\n      summary: Read a\n      responses:\n        '200':\n          description: ok\n",
      };
      const one = await built(files);
      // Built again over the same folder, later.
      const again = await buildIndex({
        workspace: one.root,
        ledgerRoot: join(one.root, ".aqa-second"),
        paths: ["docs"],
        version: "3.3.0",
        now: new Date("2027-01-01T00:00:00Z"),
      });
      if (!again.ok) throw new Error(again.message);
      const at = (dir: string): Buffer => readFileSync(join(dir, PASSAGES_FILE));
      expect(at(again.dir).equals(at(join(one.ledgerRoot, KNOWLEDGE_DIR)))).toBe(true);
    },
  );
});

part("index")("an index an older attestqa left behind (R-20)", () => {
  // Passages as 3.2.0 wrote them: no class, no page.
  const old = (): ReturnType<typeof handIndex> => {
    const made = passage(
      "docs/rules.md",
      ["Contact form", "Phone"],
      "Phone must be between 11 and 21 characters.",
    );
    delete made.class;
    const root = folder();
    put(root, { "ai-quality.config.yaml": CONFIG, ".env": `OPENAI_API_KEY=${KEY}\n` });
    return handIndex([made], { root, version: "3.2.0" });
  };

  it("T-R-20a: docs.search still returns its passages in a run", async () => {
    const b = old();
    const found = await new DocsTools(b.root, b.ledgerRoot).call("docs", "search", {
      query: "phone length characters",
    });
    expect(found.ok).toBe(true);
    expect(JSON.stringify(found)).toContain("between 11 and 21 characters");
  });

  needs("answer")("T-R-20b: a question is refused until the documents are read again", async () => {
    const b = old();
    const { ask } = await answerModule();
    const model = new Scripted([]);
    const outcome = await ask({
      workspace: b.root,
      ledgerRoot: b.ledgerRoot,
      configFile: join(b.root, "ai-quality.config.yaml"),
      question: "How long can a phone number be?",
      version: "3.3.0",
      model: model.make,
    });
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.message).toContain("read the documents again");
    expect(model.requests).toHaveLength(0);
  });
});

part("index")("aqa index (K-05)", () => {
  needs("pdf")(
    "T-K-05a: prints the files read by kind and the ones left out, and exits 0",
    async () => {
      const root = folder();
      put(root, {
        "ai-quality.config.yaml": CONFIG,
        "docs/rules.md": "# Rules\n\nOne rule.\n",
        "docs/claims.pdf": fixture("text.pdf"),
        "docs/acceptance.pdf": fixture("scans.pdf"),
        "docs/locked.pdf": fixture("password.pdf"),
        "docs/api.yaml":
          "openapi: 3.0.3\ninfo:\n  title: A\n  version: '1'\npaths:\n  /a:\n    get:\n      summary: Read a\n      responses:\n        '200':\n          description: ok\ncomponents:\n  schemas:\n    A:\n      type: object\n",
      });
      let out = "";
      let err = "";
      const code = await main(
        [
          "index",
          "--config",
          join(root, "ai-quality.config.yaml"),
          "--workspace",
          root,
          "--ledger",
          join(root, ".aqa"),
        ],
        { out: (s) => (out += s), err: (s) => (err += s) },
      );
      expect(err).toBe("");
      expect(code).toBe(0);
      expect(out).toContain("docs/rules.md");
      expect(out).toContain("docs/claims.pdf");
      expect(out).toMatch(/docs\/api\.yaml.*1 operation.*1 schema/);
      expect(out).toMatch(/docs\/acceptance\.pdf.*pages 2 to 3 have no text/);
      expect(out).toMatch(/docs\/locked\.pdf.*password/);
      expect(out).not.toContain("which this version does not read");
      expect(collectDocuments(root, ["docs"], join(root, ".aqa")).problems).toEqual([]);
    },
  );
});
