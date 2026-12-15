import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DocsTools, MAX_PASSAGES } from "../src/mcp/adapters/docs.js";
import { PASSAGE_CHARS } from "../src/knowledge/passages.js";
import { EVENT_KINDS } from "../src/types.js";
import { built, FIXTURES, handIndex, passage } from "./sme/planned.js";
import { UNCHANGED_DOCS, UNCHANGED_QUERIES } from "./sme/unchanged-docs.js";

/**
 * What 3.3.0 must not change (R-01, S-10, N-02, N-05).
 *
 * These cases are NOT pending: they pass on 3.2.0, where the record they
 * compare with was written, and must go on passing while 3.3.0 is built.
 *
 * Proved by tests that were already here, and so not repeated:
 *  - T-N-03a (the kept ledgers are judged as they were): `rule-interactions.test.ts`
 *    and the other tests that read `test/fixtures/ledgers`.
 *  - T-N-04a, T-N-04b (a carried design that cites a document is reused while
 *    every passage it cites is still in the index, and designed again when the
 *    document changed): `design-citations.test.ts`.
 * Owed, and marked `todo` below: T-N-01a. It needs the run's wiring (the config
 * hash, the instructions and the tool list of a project with no document
 * folder, recorded from 3.2.0), and is written with the first code change that
 * touches a run.
 */
interface Recorded {
  ids: string[];
  searches: Record<string, Array<{ id: string; text: string }>>;
  docsTools: unknown;
  eventKinds: string[];
}
const recorded = JSON.parse(
  readFileSync(join(FIXTURES, "recorded-3.2.0.json"), "utf8"),
) as Recorded;

describe("Markdown, text and Word are read as 3.2.0 read them", () => {
  it("T-R-01a: the same passage ids, one for one", async () => {
    const b = await built(UNCHANGED_DOCS);
    expect(b.passages.map((p) => p.id)).toEqual(recorded.ids);
  });

  it("T-S-10a: docs.search gives the same passages, in the same order, with the same text", async () => {
    const b = await built(UNCHANGED_DOCS);
    for (const query of UNCHANGED_QUERIES) {
      const r = await new DocsTools(b.root, b.ledgerRoot).call("docs", "search", { query });
      const got = (r as { result?: { passages?: Array<{ id: string; text: string }> } }).result;
      expect(
        (got?.passages ?? []).map((p) => ({ id: p.id, text: p.text })),
        query,
      ).toEqual(recorded.searches[query]);
    }
  });

  it("T-S-10b: docs.search gives the matched piece only: five passages at most, 1,200 characters each", async () => {
    // A procedure cut into three passages. A question would be given all three
    // (S-03); a run's search is given the piece that matched.
    const pieces = [1, 2, 3].map((n) =>
      passage(
        "docs/claims.md",
        ["Claims", "Opening a claim"],
        Array.from(
          { length: 4 },
          (_, i) => `${(n - 1) * 4 + i + 1}. Step ${(n - 1) * 4 + i + 1} of opening a claim.`,
        ).join("\n") + (n === 2 ? "\nThe surveyor visits the garage." : ""),
        { lines: [n * 10, n * 10 + 4] },
      ),
    );
    const others = Array.from({ length: 8 }, (_, i) =>
      passage(
        "docs/other.md",
        ["Other", `Part ${i + 1}`],
        `Part ${i + 1} is about the garage and its opening hours.`,
      ),
    );
    const b = handIndex([...pieces, ...others]);
    const r = await new DocsTools(b.root, b.ledgerRoot).call("docs", "search", {
      query: "surveyor visits",
    });
    const got =
      (r as { result?: { passages?: Array<{ id: string; text: string }> } }).result?.passages ?? [];
    expect(got.map((p) => p.id)).toEqual([pieces[1]?.id]);
    const many = await new DocsTools(b.root, b.ledgerRoot).call("docs", "search", {
      query: "garage",
    });
    const all =
      (many as { result?: { passages?: Array<{ text: string }> } }).result?.passages ?? [];
    expect(all.length).toBeLessThanOrEqual(MAX_PASSAGES);
    expect(MAX_PASSAGES).toBe(5);
    for (const p of all) expect(p.text.length).toBeLessThanOrEqual(PASSAGE_CHARS);
    expect(PASSAGE_CHARS).toBe(1200);
  });
});

describe("the contract of a run is as it was", () => {
  it.todo(
    "T-N-01a: with no document folder, the config hash, the instructions and the tools are those of 3.2.0",
  );

  it("T-N-05a: the event kinds are those of 3.2.0", () => {
    expect([...EVENT_KINDS]).toEqual(recorded.eventKinds);
  });

  it("T-N-05a: docs.search is described to the model as it was, with the same arguments", async () => {
    const b = await built(UNCHANGED_DOCS);
    expect(await new DocsTools(b.root, b.ledgerRoot).listTools()).toEqual(recorded.docsTools);
  });

  it("T-N-05b: a passage with no class and no page is accepted wherever a passage is read", async () => {
    const old = passage(
      "docs/rules.md",
      ["Contact form", "Phone"],
      "Phone must be between 11 and 21 characters.",
    );
    delete old.class;
    const b = handIndex([old], { version: "3.2.0" });
    expect(b.index.passages[0]).toEqual(old);
    const r = await new DocsTools(b.root, b.ledgerRoot).call("docs", "search", {
      query: "phone characters",
    });
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r)).toContain(old.id);
  });
});
