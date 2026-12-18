/**
 * Measuring the questions a person asks of the documents (3.3.0, ADR-010;
 * E-01 to E-04).
 *
 * Two levels, as for the rest of `aqa eval`:
 *
 *  - the search alone, with no model and no cost: is a right passage among
 *    those taken for a question that has an answer, and is a question the
 *    documents cannot answer refused before a model is called (S-06, S-07);
 *  - the answers, from the record of questions (`sme/record.ts`): how many of
 *    their sentences the check kept, how often "not covered" was said rightly
 *    and wrongly, and how many answers lack a value the gold file names.
 *
 * It reads; it asks nothing. A question is found in the record by its words,
 * and when it was asked more than once its last answer counts. A question that
 * ended in an error is not an answer and is passed over.
 *
 * The bars are those of the specification (§10), checked here so that a report
 * says "met" or "missed". A bar with nothing to measure is neither.
 */
import type { ReadResult } from "../knowledge/build.js";
import { scrub } from "../governance/scrub.js";
import type { AskRecord } from "../sme/record.js";
import { retrieve } from "../sme/retrieve.js";
import { namesPassage, type GoldAsk } from "./eval-gold.js";
import { pct, rate, type Rate } from "./eval-stats.js";

type Index = Extract<ReadResult, { ok: true }>;

/** What was wrong with one answer, for a reader of the report. */
export interface AskMiss {
  id: string;
  question: string;
  /** Said in words: which value is missing, which word must not be there. */
  why: string;
}

export interface AskFigures {
  /** Questions that have an answer, and how many had a right passage among those taken. */
  answerable: number;
  found: number;
  /** "Not covered" decided with no model call, for questions with no answer. */
  notCoveredWithoutModel: number;
  /** Questions with an answer that the search refused, or gave no right passage for. */
  notFound: AskMiss[];
  /** From the record; absent when no gold question is in the record. */
  answers?: {
    /** Gold questions that have an answer in the record. */
    asked: number;
    sentences: number;
    /** Sentences the check kept. */
    verified: number;
    /** Questions with no answer, and how many were said to be "not covered". */
    unanswerable: number;
    rightlyNotCovered: number;
    /** Questions with an answer that were said to be "not covered". */
    wronglyNotCovered: number;
    /** Answers that lack a gold value, or hold a word no answer may hold. */
    wrongValue: number;
  };
  /** Each answer counted above as wrong, and why. Not part of a bar: for the reader. */
  wrong?: AskMiss[];
  /** Procedures whose answer has another number of steps than the gold file says. No bar. */
  wrongSteps?: AskMiss[];
  /** Questions whose documents disagree, and how many answers said so. No bar. */
  disagree?: { expected: number; said: number };
}

const words = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();

/** True when `text` holds `value` as a value of its own: "8" is not in "18". */
export function holdsValue(text: string, value: string): boolean {
  const hay = words(text);
  const needle = words(value);
  if (!needle) return true;
  const edge = (c: string | undefined): boolean => c === undefined || !/[\p{L}\p{N}]/u.test(c);
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + 1))
    if (edge(hay[at - 1]) && edge(hay[at + needle.length])) return true;
  return false;
}

/** The figures for a gold file's questions: from the search, and from the record when there is one. */
export function evalAsk(
  questions: readonly GoldAsk[],
  index: Index,
  record: readonly AskRecord[] = [],
): AskFigures {
  const withAnswer = questions.filter((q) => q.expect !== "not_covered");
  const notFound: AskMiss[] = [];
  let notCoveredWithoutModel = 0;
  for (const q of questions) {
    const got = retrieve(index, q.question);
    if (q.expect === "not_covered") {
      if (!got.covered) notCoveredWithoutModel++;
      continue;
    }
    if (!got.covered)
      notFound.push({ id: q.id, question: q.question, why: "refused before a model was called" });
    else if (!got.taken.some((t) => q.passages.some((ref) => namesPassage(ref, t.passage.id))))
      notFound.push({
        id: q.id,
        question: q.question,
        why: `none of ${q.passages.join(", ")} among the ${got.taken.length} taken`,
      });
  }
  const figures: AskFigures = {
    answerable: withAnswer.length,
    found: withAnswer.length - notFound.length,
    notCoveredWithoutModel,
    notFound,
  };

  // The last answer to each question. The record holds the question after the scrubber.
  const last = new Map<string, AskRecord>();
  for (const r of record) if (r.result !== "error") last.set(words(r.question), r);
  const asked = questions.flatMap((q) => {
    const r = last.get(words(scrub(q.question).text));
    return r ? [{ q, r }] : [];
  });
  if (asked.length === 0) return figures;

  const wrong: AskMiss[] = [];
  const wrongSteps: AskMiss[] = [];
  let sentences = 0;
  let verified = 0;
  let unanswerable = 0;
  let rightlyNotCovered = 0;
  let wronglyNotCovered = 0;
  let disagreeExpected = 0;
  let disagreeSaid = 0;
  for (const { q, r } of asked) {
    const kept = r.sentences.filter((s) => s.kept);
    sentences += r.sentences.length;
    verified += kept.length;
    if (q.expect === "not_covered") {
      unanswerable++;
      if (r.result === "not_covered") rightlyNotCovered++;
      continue;
    }
    if (r.result === "not_covered") {
      wronglyNotCovered++;
      continue;
    }
    if (q.expect === "disagree") {
      disagreeExpected++;
      if (r.result === "disagree") disagreeSaid++;
    }
    const shown = kept.map((s) => s.text).join(" ");
    const missing = q.values.filter((v) => !holdsValue(shown, v));
    const held = q.never.filter((v) => holdsValue(shown, v));
    if (missing.length > 0 || held.length > 0)
      wrong.push({
        id: q.id,
        question: q.question,
        why: [
          ...(missing.length > 0 ? [`without ${missing.map((v) => `"${v}"`).join(", ")}`] : []),
          ...(held.length > 0 ? [`holds ${held.map((v) => `"${v}"`).join(", ")}`] : []),
        ].join("; "),
      });
    const steps = kept.filter((s) => s.step).length;
    if (q.steps !== undefined && steps !== q.steps)
      wrongSteps.push({
        id: q.id,
        question: q.question,
        why: `${steps} step(s) shown, the procedure has ${q.steps}`,
      });
  }
  return {
    ...figures,
    answers: {
      asked: asked.length,
      sentences,
      verified,
      unanswerable,
      rightlyNotCovered,
      wronglyNotCovered,
      wrongValue: wrong.length,
    },
    wrong,
    wrongSteps,
    disagree: { expected: disagreeExpected, said: disagreeSaid },
  };
}

export interface AskBar {
  measure: string;
  bar: string;
  value: string;
  /** true met, false missed, null not measured. */
  met: boolean | null;
}

/** The four rates the bars are about; `n` is 0 where there is nothing to measure. */
export function askRates(f: AskFigures): {
  found: Rate;
  rightlyNotCovered: Rate;
  wronglyNotCovered: Rate;
  wrongValue: Rate;
} {
  const a = f.answers;
  const withAnswer = a ? a.asked - a.unanswerable : 0;
  return {
    found: rate(f.found, f.answerable),
    rightlyNotCovered: rate(a?.rightlyNotCovered ?? 0, a?.unanswerable ?? 0),
    wronglyNotCovered: rate(a?.wronglyNotCovered ?? 0, withAnswer),
    // Of the answers given: a question said to be "not covered" has no value to be wrong.
    wrongValue: rate(a?.wrongValue ?? 0, withAnswer - (a?.wronglyNotCovered ?? 0)),
  };
}

/** The bars of the specification (§10), each met, missed or not measured (E-04). */
export function askBars(figures: AskFigures): AskBar[] {
  const r = askRates(figures);
  const bar = (measure: string, text: string, of: Rate, test: (p: number) => boolean): AskBar => ({
    measure,
    bar: text,
    value: pct(of),
    met: of.rate === null ? null : test(of.rate),
  });
  return [
    bar("A right passage among those taken", "at least 90%", r.found, (p) => p >= 0.9),
    bar(
      '"Not covered" for a question with no answer',
      "at least 90%",
      r.rightlyNotCovered,
      (p) => p >= 0.9,
    ),
    bar(
      '"Not covered" for a question that has an answer',
      "at most 10%",
      r.wronglyNotCovered,
      (p) => p <= 0.1,
    ),
    bar(
      "An answer without the gold value",
      "at most 5% of answers",
      r.wrongValue,
      (p) => p <= 0.05,
    ),
  ];
}
