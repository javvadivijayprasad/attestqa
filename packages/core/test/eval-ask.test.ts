import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GoldError, parseGold } from "../src/report/eval-gold.js";
import {
  evalAskModule,
  handIndex,
  part,
  passage,
  type AskRecord,
  type GoldAsk,
} from "./sme/planned.js";

/**
 * Measuring (3.3.0, E-01 to E-04): the gold file's questions to ask, the
 * figures, and the bars.
 */
const TOOLSHOP_GOLD = join("..", "..", "TestRunApplication", "toolshop", "toolshop-ask.gold.json");
const q = (
  id: string,
  expect_: GoldAsk["expect"],
  passages: string[],
  values: string[] = [],
): GoldAsk => ({
  id,
  question: `question ${id}`,
  expect: expect_,
  passages,
  values,
  never: [],
});

describe("the Toolshop questions as written (runs today)", () => {
  const raw = JSON.parse(readFileSync(TOOLSHOP_GOLD, "utf8")) as { ask: GoldAsk[] };

  it("every question has an id of its own, and says what is expected of it", () => {
    expect(raw.ask.length).toBeGreaterThanOrEqual(50);
    expect(new Set(raw.ask.map((a) => a.id)).size).toBe(raw.ask.length);
    for (const a of raw.ask) {
      expect(["answered", "not_covered", "disagree"], a.id).toContain(a.expect);
      expect(a.question.length, a.id).toBeLessThanOrEqual(500);
      if (a.expect === "not_covered") expect(a.passages, a.id).toEqual([]);
      else expect(a.passages.length, a.id).toBeGreaterThan(0);
      if (a.expect === "disagree") expect(a.passages.length, a.id).toBeGreaterThanOrEqual(2);
    }
    expect(raw.ask.filter((a) => a.expect === "not_covered").length).toBeGreaterThanOrEqual(10);
  });
});

part("measure")("the gold file's questions to ask (E-01)", () => {
  const gold = (ask: unknown[]): unknown => ({ version: 1, retrieval: [], stories: [], ask });

  it("T-E-01a: a gold file with questions to ask parses; one with no passage and no `not covered` is refused", () => {
    const parsed = parseGold(
      JSON.parse(readFileSync(TOOLSHOP_GOLD, "utf8")),
      "toolshop-ask.gold.json",
    ) as unknown as { ask: GoldAsk[] };
    expect(parsed.ask).toHaveLength(64);
    expect(parsed.ask.find((a) => a.id === "steps-register")?.steps).toBe(9);
    expect(parsed.ask.find((a) => a.id === "every-password")?.never).toEqual([
      "every password is accepted",
    ]);
    expect(parsed.ask.find((a) => a.id === "refund-time")?.never).toEqual([]);

    const bad = (ask: unknown, message: RegExp): void => {
      expect(() => parseGold(gold([ask]), "g")).toThrow(GoldError);
      expect(() => parseGold(gold([ask]), "g")).toThrow(message);
    };
    bad(
      { id: "a", question: "How long?", expect: "answered", passages: [], values: [] },
      /passage/,
    );
    bad(
      {
        id: "a",
        question: "How long?",
        expect: "not_covered",
        passages: ["docs/a.md#x"],
        values: [],
      },
      /no passage/,
    );
    bad({ id: "a", question: "How long?", expect: "maybe", passages: [], values: [] }, /expect/);
    bad(
      { id: "a", question: "How long?", expect: "disagree", passages: ["docs/a.md#x"], values: [] },
      /two/,
    );
    bad(
      {
        id: "a",
        question: "How long?",
        expect: "not_covered",
        passages: [],
        values: [],
        colour: "red",
      },
      /unknown key/,
    );
    expect(() =>
      parseGold(
        gold([
          { id: "a", question: "How long?", expect: "not_covered", passages: [], values: [] },
          { id: "a", question: "How wide?", expect: "not_covered", passages: [], values: [] },
        ]),
        "g",
      ),
    ).toThrow(/twice/);
  });

  it("T-E-01b: a gold file of 3.2.0, with no such list, parses as before", () => {
    for (const app of ["booker", "saucedemo", "toolshop"]) {
      const text = readFileSync(join("examples", "eval", `${app}.gold.json`), "utf8");
      const parsed = parseGold(JSON.parse(text), app) as unknown as {
        ask?: GoldAsk[];
        retrieval: unknown[];
      };
      expect(parsed.retrieval.length).toBeGreaterThan(0);
      expect(parsed.ask ?? []).toEqual([]);
    }
  });
});

part("measure")("the figures and the bars (E-02 to E-04)", () => {
  // Ten questions: seven with an answer (one of them a disagreement), three with none.
  const index = () =>
    handIndex([
      ...Array.from({ length: 7 }, (_, i) =>
        passage(
          "docs/rules.md",
          ["Rules", `Rule ${i + 1}`],
          `Rule ${i + 1}: the answer to question q${i + 1} is the value V${i + 1}.`,
        ),
      ),
      passage(
        "docs/old.md",
        ["Old", "Rule 7"],
        "Rule 7, as it was: the answer to question q7 is the value W7.",
      ),
    ]);
  const questions: GoldAsk[] = [
    ...Array.from({ length: 6 }, (_, i) => ({
      ...q(`q${i + 1}`, "answered", [`docs/rules.md#rule-${i + 1}`], [`V${i + 1}`]),
      question: `What is the answer to question q${i + 1}?`,
    })),
    {
      ...q("q7", "disagree", ["docs/rules.md#rule-7", "docs/old.md#rule-7"], ["V7", "W7"]),
      question: "What is the answer to question q7?",
    },
    { ...q("n1", "not_covered", []), question: "Zeppelin moorings overnight?" },
    { ...q("n2", "not_covered", []), question: "Unicorn stabling fees?" },
    // No answer, but its words are in the documents: only a model can say so.
    { ...q("n3", "not_covered", []), question: "What is the answer to the rule nobody wrote?" },
  ];
  const line = (
    question: string,
    result: AskRecord["result"],
    sentences: Array<[string, boolean]>,
  ): AskRecord => ({
    n: 0,
    at: "2026-12-14T10:00:00.000Z",
    question,
    passages: [],
    model: "gpt-5.5",
    calls: 1,
    replies: [],
    sentences: sentences.map(([text, kept]) => ({ text, citations: [], kept })),
    result,
    tokens: { in: 1000, out: 50 },
    version: "3.3.0",
    ms: 900,
  });
  const ask = (id: string): string => questions.find((x) => x.id === id)?.question ?? "";
  const record: AskRecord[] = [
    line(ask("q1"), "answered", [["The value is V1.", true]]),
    line(ask("q2"), "answered", [
      ["The value is V2.", true],
      ["It was changed in May.", false],
    ]),
    // A wrong value: the gold value is V3.
    line(ask("q3"), "answered", [["The value is V9.", true]]),
    line(ask("q4"), "answered", [["The value is V4.", true]]),
    // Wrongly "not covered".
    line(ask("q5"), "not_covered", [["The value is V5.", false]]),
    line(ask("q6"), "answered", [["The value is V6.", true]]),
    line(ask("q7"), "disagree", [
      ["One says V7.", true],
      ["Another says W7.", true],
    ]),
    line(ask("n1"), "not_covered", []),
    line(ask("n2"), "not_covered", []),
    // Wrongly answered.
    line(ask("n3"), "answered", [["Nobody wrote it.", true]]),
  ];

  it("T-E-03a: with no record: the share with a right passage among those taken, and no model", async () => {
    const { evalAsk } = await evalAskModule();
    const f = evalAsk(questions, index().index);
    expect(f.answerable).toBe(7);
    expect(f.found).toBe(7);
    // n1 and n2 share no word with any passage; n3 does.
    expect(f.notCoveredWithoutModel).toBe(2);
    expect(f.answers).toBeUndefined();
  });

  it("T-E-03a: a gold passage that is not among those taken is counted as not found", async () => {
    const { evalAsk } = await evalAskModule();
    const moved = questions.map((x) =>
      x.id === "q1" ? { ...x, passages: ["docs/rules.md#a-heading-that-is-not-there"] } : x,
    );
    expect(evalAsk(moved, index().index).found).toBe(6);
  });

  it("T-E-02a: with a record: the figures, worked out by hand", async () => {
    const { evalAsk } = await evalAskModule();
    const f = evalAsk(questions, index().index, record);
    expect(f.answers).toEqual({
      asked: 10,
      // Ten sentences in the record; the checks kept eight of them.
      sentences: 10,
      verified: 8,
      unanswerable: 3,
      rightlyNotCovered: 2,
      wronglyNotCovered: 1,
      wrongValue: 1,
    });
  });

  it("T-E-02a: when a question was asked more than once, its last answer counts", async () => {
    const { evalAsk } = await evalAskModule();
    const later = [...record, line(ask("q5"), "answered", [["The value is V5.", true]])];
    const f = evalAsk(questions, index().index, later);
    expect(f.answers?.asked).toBe(10);
    expect(f.answers?.wronglyNotCovered).toBe(0);
  });

  it("T-E-04a: each bar is met, missed or not measured", async () => {
    const { evalAsk, askBars } = await evalAskModule();
    const met = (figures: Parameters<typeof askBars>[0]): Array<boolean | null> =>
      askBars(figures).map((b) => b.met);
    const f = evalAsk(questions, index().index, record);
    const bars = askBars(f);
    expect(bars.map((b) => b.bar)).toEqual([
      "at least 90%",
      "at least 90%",
      "at most 10%",
      "at most 5% of answers",
    ]);
    // 7 of 7 found: met. 2 of 3 rightly not covered: missed. 1 of 7 wrongly not
    // covered (14%): missed. 1 wrong value in the 6 answers given (17%): missed.
    expect(bars.map((b) => b.met)).toEqual([true, false, false, false]);
    expect(bars[0]?.value).toContain("7 of 7");

    // No record: only the first can be measured.
    expect(met(evalAsk(questions, index().index))).toEqual([true, null, null, null]);

    // All four met.
    const fine = {
      answerable: 10,
      found: 9,
      notCoveredWithoutModel: 8,
      answers: {
        asked: 20,
        sentences: 30,
        verified: 30,
        unanswerable: 10,
        rightlyNotCovered: 9,
        wronglyNotCovered: 1,
        wrongValue: 0,
      },
    };
    expect(met(fine)).toEqual([true, true, true, true]);
    // Just under the first bar: 8 of 10 is 80%.
    expect(met({ ...fine, found: 8 })[0]).toBe(false);
    // Nothing to measure it on.
    expect(met({ ...fine, answerable: 0, found: 0 })[0]).toBeNull();
  });
});
