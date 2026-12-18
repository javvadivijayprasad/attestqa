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
    // No answer, but a word of it is in one passage only, so the search takes it: only a
    // model can say so. (With words that every passage holds, S-07 refuses it with no model.)
    { ...q("n3", "not_covered", []), question: "Who wrote the old rule nobody kept?" },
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
    // n1 and n2 share no word with any passage; n3 shares "old" with one.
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

part("measure")("what the list does not have", () => {
  const index = () =>
    handIndex([
      passage(
        "docs/a.md",
        ["Rules", "Password"],
        "A password has at least 8 characters. A customer is at least 18 years old.",
      ),
      passage(
        "docs/a.md",
        ["Rules", "Steps"],
        "To register: open the page, fill the form, choose Register.",
      ),
      passage("docs/b.md", ["Old", "Password"], "A password had at least 6 characters before."),
    ]);
  const ask = (over: Partial<GoldAsk> & { id: string; question: string }): GoldAsk => ({
    expect: "answered",
    passages: ["docs/a.md#password"],
    values: [],
    never: [],
    ...over,
  });
  const line = (
    question: string,
    result: AskRecord["result"],
    sentences: Array<{ text: string; kept?: boolean; step?: boolean }>,
  ): AskRecord => ({
    n: 0,
    at: "2026-12-17T10:00:00.000Z",
    question,
    passages: [],
    model: "gpt-5.5",
    calls: 1,
    replies: [],
    sentences: sentences.map((s) => ({
      text: s.text,
      citations: [],
      kept: s.kept ?? true,
      ...(s.step ? { step: true } : {}),
    })),
    result,
    tokens: { in: 1000, out: 50 },
    version: "3.3.0",
    ms: 900,
  });

  it("a value is a value of its own: 8 is not in 18, and letters do not matter", async () => {
    const { holdsValue } = (await evalAskModule()) as unknown as {
      holdsValue(text: string, value: string): boolean;
    };
    expect(holdsValue("A customer is at least 18 years old.", "8")).toBe(false);
    expect(holdsValue("At least 8 characters.", "8")).toBe(true);
    expect(holdsValue('Choose "Register".', "register")).toBe(true);
    expect(
      holdsValue("The message is\n  Invalid email or password.", "invalid email or password"),
    ).toBe(true);
    expect(holdsValue("Registered customers only.", "Register")).toBe(false);
  });

  it("a value in a dropped sentence is not in the answer; a word no answer may hold counts as wrong", async () => {
    const { evalAsk } = await evalAskModule();
    const questions = [
      ask({ id: "len", question: "How long is a password?", values: ["8"] }),
      ask({
        id: "every",
        question: "Is every password of 8 characters accepted?",
        values: ["8"],
        never: ["every password is accepted"],
      }),
    ];
    const f = evalAsk(questions, index().index, [
      line("How long is a password?", "answered", [
        { text: "A customer is at least 18 years old." },
        { text: "A password has at least 8 characters.", kept: false },
      ]),
      line("Is every password of 8 characters accepted?", "answered", [
        { text: "Yes, every password is accepted from 8 characters." },
      ]),
    ]) as unknown as { answers: { wrongValue: number }; wrong: Array<{ id: string; why: string }> };
    expect(f.answers.wrongValue).toBe(2);
    expect(f.wrong.map((w) => w.id)).toEqual(["len", "every"]);
    expect(f.wrong[0]?.why).toBe('without "8"');
    expect(f.wrong[1]?.why).toBe('holds "every password is accepted"');
  });

  it("a procedure with another number of steps is named, and so is a disagreement that was not said", async () => {
    const { evalAsk } = await evalAskModule();
    const questions = [
      ask({
        id: "steps",
        question: "Give me the steps to register",
        passages: ["docs/a.md#steps"],
        steps: 3,
      }),
      ask({
        id: "two",
        question: "How long was a password before?",
        expect: "disagree",
        passages: ["docs/a.md#password", "docs/b.md#password"],
        values: ["8", "6"],
      }),
    ];
    const f = evalAsk(questions, index().index, [
      line("Give me the steps to register", "answered", [
        { text: "Open the page.", step: true },
        { text: "Fill the form.", step: true },
        { text: "This is easy." },
      ]),
      line("How long was a password before?", "answered", [
        { text: "It had 6 characters and has 8 now." },
      ]),
    ]) as unknown as {
      answers: { wrongValue: number };
      wrongSteps: Array<{ id: string; why: string }>;
      disagree: { expected: number; said: number };
    };
    expect(f.wrongSteps).toEqual([
      {
        id: "steps",
        question: "Give me the steps to register",
        why: "2 step(s) shown, the procedure has 3",
      },
    ]);
    expect(f.disagree).toEqual({ expected: 1, said: 0 });
    // Neither is a wrong value, and neither has a bar.
    expect(f.answers.wrongValue).toBe(0);
  });

  it("a question that ended in an error is not an answer: the one before it counts, or none", async () => {
    const { evalAsk } = await evalAskModule();
    const questions = [ask({ id: "len", question: "How long is a password?", values: ["8"] })];
    const good = line("How long is a password?", "answered", [{ text: "At least 8 characters." }]);
    const failed = line("How long is a password?", "error", []);
    expect(evalAsk(questions, index().index, [failed]).answers).toBeUndefined();
    expect(evalAsk(questions, index().index, [good, failed]).answers?.asked).toBe(1);
    // A question of another project's gold file is in the record too: it is passed over.
    expect(
      evalAsk(questions, index().index, [good, line("Something else?", "answered", [])]).answers
        ?.sentences,
    ).toBe(1);
  });

  it("aqa eval scores the questions from the index and the record, and a missed bar is exit 3", async () => {
    const { main } = await import("../src/cli.js");
    const { recordQuestion } = await import("../src/sme/record.js");
    const built = index();
    const gold = join(built.root, "gold.json");
    const { writeFileSync, readFileSync: read } = await import("node:fs");
    writeFileSync(
      gold,
      JSON.stringify({
        version: 1,
        ask: [
          {
            id: "len",
            question: "How long is a password?",
            expect: "answered",
            passages: ["docs/a.md#password"],
            values: ["8"],
          },
          {
            id: "none",
            question: "Zeppelin moorings overnight?",
            expect: "not_covered",
            passages: [],
          },
        ],
      }),
    );
    const run = async (...more: string[]): Promise<{ code: number; out: string; err: string }> => {
      let out = "";
      let err = "";
      const code = await main(
        [
          "eval",
          "--gold",
          gold,
          "--ledger",
          built.ledgerRoot,
          "--out",
          join(built.root, "eval.json"),
          ...more,
        ],
        { out: (s) => (out += s), err: (s) => (err += s) },
      );
      return { code, out, err };
    };

    // Nothing asked yet: the search is scored, the answers are not, and no bar is missed.
    const before = await run();
    expect(before.err).toBe("");
    expect(before.code).toBe(0);
    expect(before.out).toContain("Questions to the documents — 2 question(s), 1 with an answer");
    expect(before.out).toContain("refused with no model call         1 of 1");
    expect(before.out).toContain("None of the 2 questions to ask is in the record");
    expect(before.out).toMatch(/met\s+A right passage among those taken: 100\.0% \(1 of 1/);
    expect(before.out).toMatch(/not measured An answer without the gold value/);

    // The record gives the line its number.
    const wrong: Partial<AskRecord> = line("How long is a password?", "answered", [
      { text: "At least 6 characters." },
    ]);
    delete wrong.n;
    recordQuestion(built.ledgerRoot, wrong as Omit<AskRecord, "n">);
    const after = await run("--html", join(built.root, "eval.html"));
    expect(after.code).toBe(3);
    expect(after.out).toContain('len  without "8"');
    expect(after.out).toMatch(/MISSED\s+An answer without the gold value: 100\.0% \(1 of 1/);
    const result = JSON.parse(read(join(built.root, "eval.json"), "utf8")) as {
      gold: { ask: number };
      ask: { answers: { asked: number }; bars: Array<{ met: boolean | null }> };
      bars: unknown[];
    };
    expect(result.gold.ask).toBe(2);
    expect(result.ask.answers.asked).toBe(1);
    expect(result.ask.bars.map((b) => b.met)).toEqual([true, null, true, false]);
    // The eight bars of 12 Nov 2026 are as they were.
    expect(result.bars).toHaveLength(8);
    const page = read(join(built.root, "eval.html"), "utf8");
    expect(page).toContain("Questions to the documents");
    expect(page).toContain("without &quot;8&quot;");

    // With the search skipped there is nothing to score.
    expect((await run("--skip-retrieval")).err).toContain("nothing to score");
  });

  it("a gold file with no questions to ask gives the report it gave", async () => {
    const { evaluate } = await import("../src/report/eval.js");
    const { DEFAULT_PRICES } = await import("../src/report/eval-prices.js");
    const r = evaluate({
      gold: { version: 1, retrieval: [], stories: [], ask: [] },
      goldFile: "g.json",
      prices: DEFAULT_PRICES,
      runs: [],
    });
    expect(r.ask).toBeNull();
    expect(r.notes).toEqual([]);
  });
});
