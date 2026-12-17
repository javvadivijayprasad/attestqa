/**
 * A recorded question as a person reads it (3.3.0, U-09 to U-16): the answer's
 * sentences with numbers, the passages behind the numbers with the quoted words
 * marked, and what was dropped. Worked out from the record alone, so an old
 * question is shown with its passages as they were then. `aqa ask` and the
 * Domain SME tab both use it.
 */
import { quoteIn } from "../design/citations.js";
import { placeOf } from "../knowledge/passages.js";
import { NOT_ANSWERED, type CheckedSentence } from "./check.js";
import type { AskedPassage, AskRecord, AskResult } from "./record.js";

export interface PassageView {
  file: string;
  /** The heading path, "Policies › Cancelling"; empty above the first heading. */
  heading: string;
  /** "lines 5-7", "page 3", or empty. */
  place: string;
  class: string;
  /** The day the file was last changed, YYYY-MM-DD. */
  modified: string;
  /** The text in pieces; a piece with `mark` is quoted by the answer. */
  parts: Array<{ text: string; mark?: boolean }>;
}

export interface AnswerView {
  n: number;
  at: string;
  question: string;
  result: AskResult;
  error?: string;
  outOfDate?: string;
  /** `cites` are the numbers of `cited`, in the order the sentence gives them. */
  sentences: Array<{ text: string; step?: boolean; cites: number[] }>;
  dropped: Array<{ text: string; why: string }>;
  /** Number 1 first. */
  cited: PassageView[];
  /** With no model call: the nearest passages, which were not enough. */
  nearest: PassageView[];
  /** Sent, and quoted by no sentence that was kept. */
  unquoted: PassageView[];
  /** Null when no model was called. */
  model: string | null;
  sent: number;
  tokens: { in: number; out: number };
  costUsd?: number;
}

/** One row of "Questions asked". */
export interface QuestionRow {
  n: number;
  at: string;
  question: string;
  result: AskResult;
  sentences: number;
  dropped: number;
  costUsd?: number;
}

const NEAREST = 5;

/** The sentences the check dropped. A reply of "not covered" has none to show (A-10). */
export const droppedOf = (r: AskRecord): CheckedSentence[] =>
  r.sentences.filter((s) => !s.kept && s.why !== NOT_ANSWERED);

/** "line 5", "lines 5-7", "page 3", "pages 2-3", or "". */
export function placeText(p: Pick<AskedPassage, "lines" | "page">): string {
  const { lines, page } = placeOf(p);
  const [word, value] = page ? ["page", page] : ["line", lines];
  if (!value) return "";
  const [from, to] = value.split("-");
  return to === undefined || to === from ? `${word} ${from}` : `${word}s ${value}`;
}

/**
 * Where a quote is in a passage, or undefined. The comparison is `quoteIn`
 * itself, narrowed from both ends, so what is marked is what was verified.
 */
export function quoteSpan(quote: string, text: string): [number, number] | undefined {
  if (!quoteIn(quote, text)) return undefined;
  // The shortest beginning that holds it ...
  let low = 0;
  let end = text.length;
  while (low < end) {
    const mid = (low + end) >> 1;
    if (quoteIn(quote, text.slice(0, mid))) end = mid;
    else low = mid + 1;
  }
  if (!quoteIn(quote, text.slice(0, end))) return undefined;
  // ... and the latest place in that beginning from which it still does.
  let start = 0;
  let high = end;
  while (start < high) {
    const mid = (start + high + 1) >> 1;
    if (quoteIn(quote, text.slice(mid, end))) start = mid;
    else high = mid - 1;
  }
  return [start, end];
}

function partsOf(text: string, quotes: readonly string[]): PassageView["parts"] {
  const spans = quotes
    .flatMap((q) => {
      const span = quoteSpan(q, text);
      return span ? [span] : [];
    })
    .sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out: PassageView["parts"] = [];
  let at = 0;
  for (let i = 0; i < spans.length;) {
    const start = spans[i]![0];
    let end = spans[i]![1];
    // Two quotes that overlap are one mark.
    for (i++; i < spans.length && spans[i]![0] < end; i++) end = Math.max(end, spans[i]![1]);
    if (start > at) out.push({ text: text.slice(at, start) });
    out.push({ text: text.slice(start, end), mark: true });
    at = end;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

const passageView = (p: AskedPassage, quotes: readonly string[] = []): PassageView => ({
  file: p.file,
  heading: p.heading.join(" › "),
  place: placeText(p),
  class: p.class,
  modified: p.modified.slice(0, 10),
  parts: partsOf(p.text, quotes),
});

export function answerView(r: AskRecord): AnswerView {
  const byId = new Map(r.passages.map((p) => [p.id, p]));
  const kept = r.sentences.filter((s) => s.kept);
  const quotes = new Map<string, string[]>();
  const cites = kept.map((s) => [
    ...new Set(
      s.citations.flatMap((c) => {
        if (!c.verified || !byId.has(c.passage)) return [];
        quotes.set(c.passage, [...(quotes.get(c.passage) ?? []), c.quote]);
        return [c.passage];
      }),
    ),
  ]);
  const order = [...quotes.keys()];
  const rest = r.passages.filter((p) => !quotes.has(p.id));
  return {
    n: r.n,
    at: r.at,
    question: r.question,
    result: r.result,
    ...(r.error ? { error: r.error } : {}),
    ...(r.outOfDate ? { outOfDate: r.outOfDate } : {}),
    sentences: kept.map((s, i) => ({
      text: s.text,
      ...(s.step ? { step: true } : {}),
      cites: (cites[i] ?? []).map((id) => order.indexOf(id) + 1),
    })),
    dropped: droppedOf(r).map((s) => ({ text: s.text, why: s.why ?? "" })),
    cited: order.map((id) => passageView(byId.get(id)!, quotes.get(id))),
    nearest: r.calls === 0 ? rest.slice(0, NEAREST).map((p) => passageView(p)) : [],
    unquoted: r.calls === 0 ? [] : rest.map((p) => passageView(p)),
    model: r.model,
    sent: r.calls === 0 ? 0 : r.passages.length,
    tokens: r.tokens,
    ...(r.calls > 0 && r.costUsd !== undefined ? { costUsd: r.costUsd } : {}),
  };
}

/** Newest first. */
export const questionRows = (records: readonly AskRecord[]): QuestionRow[] =>
  [...records].reverse().map((r) => ({
    n: r.n,
    at: r.at,
    question: r.question,
    result: r.result,
    sentences: r.sentences.filter((s) => s.kept).length,
    dropped: droppedOf(r).length,
    ...(r.calls > 0 && r.costUsd !== undefined ? { costUsd: r.costUsd } : {}),
  }));
