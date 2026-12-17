/**
 * Writes `test/fixtures/sme/recorded-3.2.0.json`: what attestqa 3.2.0 gives
 * for the documents of `unchanged-docs.ts`. Run once, with the 3.2.0 code:
 *
 *   npx tsx test/sme/record-3.2.0.ts
 *
 * Do not run it again with later code: the file is the record of 3.2.0, and
 * a test that compares the code with its own output proves nothing.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildIndex, readIndex } from "../../src/knowledge/build.js";
import { DocsTools } from "../../src/mcp/adapters/docs.js";
import { EVENT_KINDS } from "../../src/types.js";
import { UNCHANGED_DOCS, UNCHANGED_QUERIES } from "./unchanged-docs.js";

// Not through `planned.ts`: that file is for tests and needs the test runner.
const FIXTURES = join("test", "fixtures", "sme");
const root = mkdtempSync(join(tmpdir(), "aqa-sme-record-"));
const ledgerRoot = join(root, ".aqa");
mkdirSync(join(root, "docs"));
for (const [name, body] of Object.entries(UNCHANGED_DOCS))
  writeFileSync(join(root, "docs", name), body);
const made = await buildIndex({ workspace: root, ledgerRoot, paths: ["docs"], version: "3.2.0" });
if (!made.ok) throw new Error(made.message);
const index = readIndex(ledgerRoot);
if (!index.ok) throw new Error(index.message);
const b = { root, ledgerRoot, passages: index.passages };
const searches: Record<string, unknown> = {};
for (const query of UNCHANGED_QUERIES) {
  const r = await new DocsTools(b.root, b.ledgerRoot).call("docs", "search", { query });
  const result = (r as { result?: { passages?: Array<Record<string, unknown>> } }).result;
  searches[query] = (result?.passages ?? []).map((p) => ({ id: p["id"], text: p["text"] }));
}
const tools = await new DocsTools(b.root, b.ledgerRoot).listTools();
writeFileSync(
  join(FIXTURES, "recorded-3.2.0.json"),
  JSON.stringify(
    {
      recorded: "2026-12-14, attestqa 3.2.0",
      ids: b.passages.map((p) => p.id),
      searches,
      docsTools: tools,
      eventKinds: EVENT_KINDS,
    },
    null,
    2,
  ) + "\n",
  "utf8",
);
console.log(b.passages.length, "passages;", Object.keys(searches).length, "searches");
