import { expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { searchKeywords } from "../src/knowledge/bm25.js";
import {
  asked,
  asking,
  built,
  handIndex,
  needs,
  part,
  passage,
  reply,
  retrieveModule,
  type Retrieved,
  type SmePassage,
  type Taken,
} from "./sme/planned.js";

/**
 * Finding passages for a question (3.3.0, S-01 to S-09). S-10, what a run's
 * own search gives, runs today and is in `sme-unchanged.test.ts`.
 *
 * Most cases use an index written by hand, so that a case says exactly which
 * passages there are. Motorline is a made-up car insurer.
 */
const taken = (r: Retrieved): Taken[] => {
  if (!r.covered) throw new Error(`not covered: ${r.why}`);
  return r.taken;
};
const ids = (r: Retrieved): string[] => taken(r).map((t) => t.passage.id);
const sentence = (n: number, about: string): string =>
  `Sentence ${n} about ${about} says a little more about it, in words that fill the line.`;
const long = (about: string, chars: number): string => {
  let out = "";
  for (let n = 1; out.length < chars; n++) out += sentence(n, about) + " ";
  return out.trim();
};
const steps = (from: number, to: number): string =>
  Array.from(
    { length: to - from + 1 },
    (_, i) => `${from + i}. Step ${from + i}: do part ${from + i} of the work.`,
  ).join("\n");
const other = (n: number): SmePassage =>
  passage("docs/other.md", ["Other", `Part ${n}`], `Part ${n} is about the weather in the hills.`);

part("retrieve")("a question is matched by its words (S-01, S-02)", () => {
  it("T-S-01a: the passages come in the order the keyword search gives", async () => {
    const { retrieve, ASK_PASSAGES } = await retrieveModule();
    const b = handIndex([
      passage(
        "docs/a.md",
        ["Claims"],
        "A claim is reported by phone. A claim is checked by a surveyor.",
      ),
      passage("docs/b.md", ["Payment"], "A claim that is accepted is paid within 30 days."),
      passage(
        "docs/c.md",
        ["Prices"],
        "The price of a policy is the base price and its surcharges.",
      ),
      passage(
        "docs/d.md",
        ["Surveyor"],
        "The surveyor visits the garage within a week of the claim.",
      ),
    ]);
    const question = "When is a claim paid?";
    const want = searchKeywords(b.index.keywords, question, ASK_PASSAGES).map((h) => h.id);
    expect(want.length).toBeGreaterThan(1);
    expect(ids(retrieve(b.index, question))).toEqual(want);
    for (const t of taken(retrieve(b.index, question))) expect(t.why).toBe("words");
  });

  it("T-S-01b: a word that is only in the heading finds the passage under it", async () => {
    const { retrieve } = await retrieveModule();
    const under = passage(
      "docs/a.md",
      ["Motorline", "Refunds"],
      "Money is paid back within 14 days of the cancellation.",
    );
    const b = handIndex([under, other(1), other(2)]);
    expect(under.text).not.toMatch(/refund/i);
    expect(ids(retrieve(b.index, "How long do refunds take?"))[0]).toBe(under.id);
  });

  it("T-S-02a: of 60 passages that hold the word, 20 are taken", async () => {
    const { retrieve, ASK_PASSAGES } = await retrieveModule();
    expect(ASK_PASSAGES).toBe(20);
    const b = handIndex(
      Array.from({ length: 60 }, (_, i) =>
        passage(
          "docs/many.md",
          ["Many", `Rule ${i + 1}`],
          `Rule ${i + 1}: a surcharge applies to drivers of group ${i + 1}.`,
        ),
      ),
    );
    expect(taken(retrieve(b.index, "Which surcharge applies?"))).toHaveLength(20);
  });
});

part("retrieve")("a list, a table or a short section is taken whole (S-03, S-04)", () => {
  it("T-S-03a: a procedure of 12 steps cut in three is taken whole, in the document's order", async () => {
    const { retrieve } = await retrieveModule();
    // The section is over 6,000 characters, so only S-03 can bring the pieces.
    const pieces = [
      passage("docs/claims.md", ["Claims", "Opening a claim"], steps(1, 4), { lines: [10, 13] }),
      passage(
        "docs/claims.md",
        ["Claims", "Opening a claim"],
        steps(5, 8) + "\nThe surveyor is called at this step.",
        { lines: [14, 18] },
      ),
      passage("docs/claims.md", ["Claims", "Opening a claim"], steps(9, 12), { lines: [19, 22] }),
    ];
    const padding = Array.from({ length: 7 }, (_, i) =>
      passage(
        "docs/claims.md",
        ["Claims", "Opening a claim"],
        long(`the history of claims, part ${i + 1}`, 1100),
        {
          lines: [30 + i * 10, 39 + i * 10],
        },
      ),
    );
    const b = handIndex([...pieces, ...padding, other(1)]);
    const got = taken(retrieve(b.index, "When is the surveyor called?"));
    const three = got.filter((t) => pieces.some((p) => p.id === t.passage.id));
    expect(three.map((t) => t.passage.id)).toEqual(pieces.map((p) => p.id));
    expect(three.filter((t) => t.why === "pieces")).toHaveLength(2);
    // The rest of the long section did not come with it.
    expect(got.some((t) => t.why === "section")).toBe(false);
  });

  it("T-S-03b: a table cut in two is taken whole when one row matches", async () => {
    const { retrieve } = await retrieveModule();
    const head = "| Car group | Base price a year |\n";
    const first = passage(
      "docs/prices.md",
      ["Prices", "Base prices"],
      head + "| Group A | 310 euro |\n| Group B | 365 euro |",
      { lines: [5, 7] },
    );
    const second = passage(
      "docs/prices.md",
      ["Prices", "Base prices"],
      head + "| Group C | 420 euro |\n| Group Zebra | 495 euro |",
      { lines: [8, 9] },
    );
    const b = handIndex([first, second, other(1), other(2)]);
    expect(ids(retrieve(b.index, "What does group Zebra cost?"))).toEqual([first.id, second.id]);
  });

  it("T-S-04a: a section of 3,000 characters with a numbered list is taken whole", async () => {
    const { retrieve, SECTION_CHARS } = await retrieveModule();
    expect(SECTION_CHARS).toBe(6000);
    const heading = ["Policies", "Creating a policy"];
    const intro = passage(
      "docs/policy.md",
      heading,
      "A policy is created by an underwriter after the quotation is accepted. " +
        long("underwriting", 900),
      { lines: [3, 5] },
    );
    const list = passage("docs/policy.md", heading, steps(1, 6), { lines: [7, 12] });
    const after = passage("docs/policy.md", heading, long("what happens afterwards", 900), {
      lines: [14, 16],
    });
    const elsewhere = passage(
      "docs/policy.md",
      ["Policies", "Cancelling"],
      "A policy can be cancelled within 30 days.",
      { lines: [20, 20] },
    );
    const b = handIndex([intro, list, after, elsewhere, other(1)]);
    const got = taken(retrieve(b.index, "What does the underwriter do after the quotation?"));
    expect(got.slice(0, 3).map((t) => t.passage.id)).toEqual([intro.id, list.id, after.id]);
    expect(got.filter((t) => t.why === "section").map((t) => t.passage.id)).toEqual([
      list.id,
      after.id,
    ]);
  });

  it("T-S-04b: a section of 9,000 characters is not: the matched passage and the pieces of its list only", async () => {
    const { retrieve } = await retrieveModule();
    const heading = ["Policies", "Creating a policy"];
    const first = passage(
      "docs/policy.md",
      heading,
      steps(1, 5) + "\nThe underwriter signs here.",
      { lines: [3, 8] },
    );
    const second = passage("docs/policy.md", heading, steps(6, 10), { lines: [9, 13] });
    const rest = Array.from({ length: 8 }, (_, i) =>
      passage("docs/policy.md", heading, long(`the archive, part ${i + 1}`, 1100), {
        lines: [20 + i * 10, 29 + i * 10],
      }),
    );
    const b = handIndex([first, second, ...rest]);
    expect(ids(retrieve(b.index, "Where does the underwriter sign?"))).toEqual([
      first.id,
      second.id,
    ]);
  });

  it("T-S-04c: a section with no numbered list is not: the matched passage only", async () => {
    const { retrieve } = await retrieveModule();
    const heading = ["Policies", "About"];
    const hit = passage(
      "docs/policy.md",
      heading,
      "The underwriter decides whether a risk is taken.",
      { lines: [3, 3] },
    );
    const beside = passage("docs/policy.md", heading, long("the company", 600), { lines: [5, 6] });
    const b = handIndex([hit, beside, other(1)]);
    expect(ids(retrieve(b.index, "Who decides whether a risk is taken? The underwriter?"))).toEqual(
      [hit.id],
    );
  });
});

part("retrieve")("an operation asked for by name comes first (S-05)", () => {
  const api = async () =>
    built({
      "api.yaml": [
        "openapi: 3.0.3",
        "info: { title: Shop, version: '1' }",
        "paths:",
        "  /products:",
        "    get:",
        "      operationId: listProducts",
        "      summary: List the products. Products are returned one page of products at a time.",
        "      responses: { '200': { description: One page of products. } }",
        "    post:",
        "      operationId: createProduct",
        "      summary: Create one",
        "      responses: { '201': { description: Created. } }",
        "",
      ].join("\n"),
      "products.md":
        "# Products\n\nWhat does a product return? A product page returns the products that are related.\n",
    });

  it("T-S-05a: a method and a path", async () => {
    const { retrieve } = await retrieveModule();
    const b = await api();
    const got = taken(retrieve(b.index, "What does POST /products return?"));
    expect(got[0]?.passage.heading.at(-1)).toBe("POST /products (createProduct)");
    expect(got[0]?.why).toBe("operation");
  });

  it("T-S-05b: an operationId", async () => {
    const { retrieve } = await retrieveModule();
    const b = await api();
    const got = taken(retrieve(b.index, "what does createProduct need"));
    expect(got[0]?.passage.heading.at(-1)).toBe("POST /products (createProduct)");
  });

  it("T-S-05c: a method and path that no document has: no error, ranking by words only", async () => {
    const { retrieve } = await retrieveModule();
    const b = await api();
    const got = retrieve(b.index, "What do products return from GET /nothing-like-this ?");
    for (const t of taken(got)) expect(t.why).toBe("words");
  });
});

part("retrieve")("not covered, with no model call (S-06, S-07)", () => {
  needs("answer")("T-S-06a: no word of the question is in any passage", async () => {
    const a = await asking();
    const { outcome, model, record } = await asked(a, "Zeppelin moorings overnight?", []);
    expect(outcome.ok).toBe(true);
    expect(record.result).toBe("not_covered");
    expect(record.calls).toBe(0);
    expect(model.requests).toHaveLength(0);
    expect(record.passages).toEqual([]);
  });

  it("T-S-07a: one passage matched by a single common word, below the floor", async () => {
    const { retrieve, SCORE_FLOOR } = await retrieveModule();
    expect(SCORE_FLOOR).toBeGreaterThan(0);
    // "policy" is in every passage, so it says nothing about any of them.
    const b = handIndex(
      Array.from({ length: 30 }, (_, i) =>
        passage(
          "docs/p.md",
          ["Policies", `Note ${i + 1}`],
          `Note ${i + 1}: a policy has a number, and the policy number is printed on the policy.`,
        ),
      ),
    );
    const got = retrieve(b.index, "Does a policy cover zeppelin moorings overnight?");
    expect(got.covered).toBe(false);
    expect(!got.covered && got.nearest.length).toBeGreaterThan(0);
    for (const t of got.covered ? [] : got.nearest) expect(t.score).toBeLessThan(SCORE_FLOOR);
  });

  needs("answer")(
    "T-S-07b: the floor is one number in the code; no setting changes it",
    async () => {
      const { SCORE_FLOOR } = await retrieveModule();
      const before = SCORE_FLOOR;
      const a = await asking();
      writeFileSync(
        a.configFile,
        [
          "agent:",
          "  model: { provider: openai, name: gpt-5.5 }",
          "  knowledge:",
          '    paths: ["docs"]',
          "    floor: 0",
          "    score_floor: 0",
          "    min_score: 0",
          "",
        ].join("\n"),
      );
      // A key the config does not know is refused, as every unknown key is; it is never read as a floor.
      const { outcome, model } = await asked(a, "Zeppelin moorings overnight?", []);
      expect(model.requests).toHaveLength(0);
      if (outcome.ok) expect(outcome.record.result).toBe("not_covered");
      expect((await retrieveModule()).SCORE_FLOOR).toBe(before);
    },
  );
});

part("retrieve")("what was taken is recorded, and stale documents are said (S-08, S-09)", () => {
  const good = (id: string): string =>
    reply({
      result: "answered",
      sentences: [
        {
          text: "A policy can be cancelled within 30 days of its start.",
          citations: [{ passage: id, quote: "cancelled within 30 days of its start" }],
        },
      ],
    });

  needs("answer")(
    "T-S-08a: an answered question records the passages taken, in order, with scores",
    async () => {
      const { retrieve } = await retrieveModule();
      const a = await asking();
      const question = "Within how many days can a policy be cancelled?";
      const { record } = await asked(a, question, [good(a.id("Cancelling", "policy.md"))]);
      const want = taken(retrieve(a.index, question));
      expect(record.passages.map((p) => p.id)).toEqual(want.map((t) => t.passage.id));
      expect(record.passages.map((p) => p.score)).toEqual(want.map((t) => t.score));
      const policy = record.passages.find((p) => p.id === a.id("Cancelling", "policy.md"));
      expect(policy?.text).toContain("cancelled within 30 days");
      expect(policy?.class).toBe("specified");
    },
  );

  needs("answer")(
    "T-S-08b: a question that is not covered records the nearest passages and their scores",
    async () => {
      const b = handIndex(
        Array.from({ length: 30 }, (_, i) =>
          passage(
            "docs/p.md",
            ["Policies", `Note ${i + 1}`],
            `Note ${i + 1}: a policy has a number, and the policy number is printed on the policy.`,
          ),
        ),
      );
      const a = await asking();
      // The same project, with the hand index in place of its own.
      const hand = handIndex(b.passages, { root: a.root });
      const { record, model } = await asked(
        { ...a, ...hand, id: a.id, configFile: a.configFile },
        "Does a policy cover zeppelin moorings overnight?",
        [],
      );
      expect(record.result).toBe("not_covered");
      expect(model.requests).toHaveLength(0);
      expect(record.passages.length).toBeGreaterThan(0);
      for (const p of record.passages) expect(typeof p.score).toBe("number");
    },
  );

  needs("answer")(
    "T-S-09a: a file changed after the build: answered from what was read, and said",
    async () => {
      const a = await asking();
      const id = a.id("Cancelling", "policy.md");
      writeFileSync(
        join(a.root, "docs", "policy.md"),
        "# Motorline policies\n\n## Cancelling\n\nA policy can be cancelled within 60 days.\n",
      );
      const { record } = await asked(a, "Within how many days can a policy be cancelled?", [
        good(id),
      ]);
      expect(record.result).toBe("answered");
      expect(record.sentences[0]?.kept).toBe(true);
      expect(record.passages.find((p) => p.id === id)?.text).toContain("30 days");
      expect(record.outOfDate).toContain("have changed since they were read");
    },
  );
});

part("retrieve")("what the listed cases do not say", () => {
  it("S-07: words that every passage has are still a question the documents may answer", async () => {
    const { retrieve, SCORE_FLOOR } = await retrieveModule();
    const b = handIndex(
      Array.from({ length: 30 }, (_, i) =>
        passage("docs/c.md", ["Claims", `Note ${i + 1}`], `Note ${i + 1}: a claim has a number.`),
      ),
    );
    const got = taken(retrieve(b.index, "What is a claim?"));
    expect(got[0]?.score).toBeLessThan(SCORE_FLOOR);
    expect(got).toHaveLength(20);
  });

  it("S-07: a word that only asks is no sign that the documents do not cover it", async () => {
    const { retrieve, SCORE_FLOOR } = await retrieveModule();
    const b = handIndex(
      Array.from({ length: 30 }, (_, i) =>
        passage(
          "docs/r.md",
          ["Rules", `Rule ${i + 1}`],
          `Rule ${i + 1}: a policy can be cancelled within ${i + 10} days.`,
        ),
      ),
    );
    const got = taken(
      retrieve(b.index, "Please tell me: within how many days can a policy be cancelled?"),
    );
    expect(got[0]?.score).toBeLessThan(SCORE_FLOOR);
    // A word that names something else still refuses it.
    expect(retrieve(b.index, "How many policy zeppelins?").covered).toBe(false);
  });

  it("S-07: a project with a single passage can be asked", async () => {
    const { retrieve } = await retrieveModule();
    const b = handIndex([passage("docs/a.md", ["Fees"], "The fee is 25 euro.")]);
    expect(retrieve(b.index, "Is there a fee for zeppelins?").covered).toBe(true);
  });

  it("S-02, S-03: a list of 30 pieces is taken around the matched one, 20 in all", async () => {
    const { retrieve } = await retrieveModule();
    const pieces = Array.from({ length: 30 }, (_, i) =>
      passage(
        "docs/long.md",
        ["Long"],
        `${i + 1}. ${long(`part ${i + 1}`, 400)}${i === 24 ? " Zebra." : ""}`,
        { lines: [i + 1, i + 1] },
      ),
    );
    const b = handIndex(pieces);
    const got = ids(retrieve(b.index, "zebra"));
    expect(got).toEqual(pieces.slice(10).map((p) => p.id));
  });

  it("S-03: two tables one after the other are not one table", async () => {
    const { retrieve } = await retrieveModule();
    const one = passage("docs/t.md", ["T"], "| A | B |\n| --- | --- |\n| zebra | 1 |");
    const two = passage("docs/t.md", ["T"], "| C | D |\n| --- | --- |\n| horse | 2 |");
    const b = handIndex([one, two, other(1)]);
    expect(ids(retrieve(b.index, "zebra"))).toEqual([one.id]);
  });

  it("S-05: a path with another name for its parameter, or with a value, is the same operation", async () => {
    const { retrieve } = await retrieveModule();
    const b = await built({
      "api.yaml": [
        "openapi: 3.0.3",
        "info: { title: Shop, version: '1' }",
        "paths:",
        "  /products/search:",
        "    get: { summary: Find, responses: { '200': { description: ok } } }",
        "  /products/{productId}:",
        "    get: { summary: Read one, responses: { '200': { description: ok } } }",
        "",
      ].join("\n"),
    });
    const first = (q: string): string | undefined =>
      taken(retrieve(b.index, q))[0]?.passage.heading[0];
    expect(first("What does GET /products/{id} return?")).toBe("GET /products/{productId}");
    expect(first("What does get /products/42 return?")).toBe("GET /products/{productId}");
    expect(first("What does GET /products/search return?")).toBe("GET /products/search");
  });
});
