import { describe, expect, it } from "vitest";
import { NOT_ANSWERED } from "../src/sme/check.js";
import type { AskRecord } from "../src/sme/record.js";
import { renderAnswer } from "../src/sme/render.js";
import { answerView, placeText, quoteSpan } from "../src/sme/view.js";

/** A recorded question as it is shown (3.3.0): what the page tests do not reach. */

const marked = (quote: string, text: string): string | undefined => {
  const span = quoteSpan(quote, text);
  return span ? text.slice(...span) : undefined;
};

describe("the quoted words are marked where they are (U-10)", () => {
  it.each([
    ["in the middle", "the fee is 25 euro", "Note: the fee is 25 euro, paid once.", undefined],
    [
      "over a line break",
      "within 30 days of its start",
      "Cancel within 30\n  days of its start. Then pay.",
      "within 30\n  days of its start",
    ],
    [
      "typographic marks",
      'It says "Choose a later date".',
      "Then: It says “Choose a later date”. End.",
      "It says “Choose a later date”.",
    ],
    ["the whole text", "The fee is 25 euro.", "The fee is 25 euro.", undefined],
    ["the first of two", "the same words", "the same words, and the same words", "the same words"],
  ])("%s", (_name, quote, text, want) => {
    expect(marked(quote, text)).toBe(want ?? quote);
  });

  it("a quote over two list items is marked over both", () => {
    const text = "Steps\n- Open the page.\n- Press Save.\nDone.";
    expect(marked("Open the page. Press Save.", text)).toContain("Open the page.\n- Press Save.");
  });

  it("a quote that is not there is not marked", () => {
    expect(marked("within 45 days", "within 30 days")).toBeUndefined();
  });
});

describe("where a passage is", () => {
  it.each([
    [{ lines: [5, 5] }, "line 5"],
    [{ lines: [5, 7] }, "lines 5-7"],
    [{ page: [3, 3] }, "page 3"],
    [{ page: [2, 3] }, "pages 2-3"],
    [{}, ""],
  ] as Array<[{ lines?: [number, number]; page?: [number, number] }, string]>)("%j", (p, want) => {
    expect(placeText(p)).toBe(want);
  });
});

const passage = (id: string, text: string): AskRecord["passages"][number] => ({
  id,
  file: "docs/a.md",
  heading: ["A"],
  lines: [1, 2],
  class: "specified",
  modified: "2026-12-01T10:00:00.000Z",
  text,
  score: 1,
});
const record = (over: Partial<AskRecord>): AskRecord => ({
  n: 1,
  at: "2026-12-17T10:00:00.000Z",
  question: "What is the fee?",
  passages: [passage("a", "The fee is 25 euro and is paid once."), passage("b", "Other words.")],
  model: "gpt-5.5",
  calls: 1,
  replies: [],
  sentences: [],
  result: "answered",
  tokens: { in: 1, out: 1 },
  costUsd: 0.01,
  version: "3.3.0",
  ms: 1,
  ...over,
});
const cite = (passage: string, quote: string, verified = true) => ({ passage, quote, verified });

describe("an answer as it is shown", () => {
  it("two quotes that overlap are one mark, and the text is whole", () => {
    const v = answerView(
      record({
        sentences: [
          {
            text: "The fee is 25 euro.",
            kept: true,
            citations: [cite("a", "The fee is 25 euro"), cite("a", "25 euro and is paid")],
          },
        ],
      }),
    );
    expect(v.sentences[0]?.cites).toEqual([1]);
    expect(v.cited[0]?.parts).toEqual([
      { text: "The fee is 25 euro and is paid", mark: true },
      { text: " once." },
    ]);
    expect(v.unquoted).toHaveLength(1);
  });

  it("A-10: the sentences of a `not covered` reply are shown nowhere", () => {
    const r = record({
      result: "not_covered",
      sentences: [
        { text: "A guess.", kept: false, why: NOT_ANSWERED, citations: [cite("a", "The fee is")] },
      ],
    });
    expect(answerView(r).dropped).toEqual([]);
    expect(renderAnswer(r)).not.toContain("A guess.");
    expect(renderAnswer(r)).toContain("Not covered");
  });

  it("A-08: a dropped sentence's quote marks nothing and gives no number", () => {
    const v = answerView(
      record({
        sentences: [
          {
            text: "It is 30.",
            kept: false,
            why: "x",
            citations: [cite("a", "The fee is 25 euro")],
          },
        ],
        result: "not_covered",
      }),
    );
    expect(v.cited).toEqual([]);
    expect(v.dropped).toEqual([{ text: "It is 30.", why: "x" }]);
  });
});
