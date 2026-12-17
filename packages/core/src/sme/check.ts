/**
 * What is made of a model's reply, in code (3.3.0, ADR-010; A-04, A-06 to A-11).
 *
 * The model says which passage each sentence is from and quotes it. A sentence
 * is kept only when a quote of it is in the passage it names, and every number,
 * code and quoted wording in the sentence is in one of those quotes. The words
 * are compared as a design's citations are (`design/citations.ts`).
 *
 * What this does not show: that the quote supports the sentence. A real quote
 * can be beside the point; the quote is shown beside the answer for that.
 */
import { MIN_QUOTE_CHARS, quotable, quoteIn } from "../design/citations.js";

export interface Citation {
  passage: string;
  quote: string;
}

export interface Reply {
  result: "answered" | "not_covered" | "disagree";
  sentences: Array<{ text: string; step?: boolean; citations: Citation[] }>;
}

export interface CheckedSentence {
  text: string;
  step?: boolean;
  citations: Array<Citation & { verified: boolean; why?: string }>;
  /** False when the check dropped it; `why` says which check. */
  kept: boolean;
  why?: string;
}

const isMap = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The reply in its fixed form, or undefined when it does not fit. What the form does not have is left out. */
export function parseReply(text: string): Reply | undefined {
  const bare = text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/i, "$1");
  let raw: unknown;
  try {
    raw = JSON.parse(bare);
  } catch {
    return undefined;
  }
  if (!isMap(raw)) return undefined;
  const result = raw["result"];
  if (result !== "answered" && result !== "not_covered" && result !== "disagree") return undefined;
  const given = raw["sentences"] ?? (result === "not_covered" ? [] : undefined);
  if (!Array.isArray(given)) return undefined;
  const sentences: Reply["sentences"] = [];
  for (const s of given as unknown[]) {
    if (!isMap(s) || typeof s["text"] !== "string" || s["text"].trim() === "") return undefined;
    const cited = s["citations"] ?? [];
    if (!Array.isArray(cited)) return undefined;
    const citations: Citation[] = [];
    for (const c of cited as unknown[]) {
      if (!isMap(c) || typeof c["passage"] !== "string" || typeof c["quote"] !== "string")
        return undefined;
      citations.push({ passage: c["passage"], quote: c["quote"] });
    }
    sentences.push({
      text: s["text"].trim(),
      ...(s["step"] === true ? { step: true } : {}),
      citations,
    });
  }
  return { result, sentences };
}

/** Why nothing of a "not covered" reply is kept; such a sentence is not shown at all (A-10). */
export const NOT_ANSWERED = "the reply said the documents do not answer the question";

/** Each sentence with what the checks decided, and the result that is left. */
export function checkReply(
  reply: Reply,
  /** The text of each passage that was sent, by id. */
  sent: ReadonlyMap<string, string>,
): { result: Reply["result"]; sentences: CheckedSentence[] } {
  const sentences = reply.sentences.map((s) => checkSentence(s, sent));
  if (reply.result === "not_covered")
    return {
      result: "not_covered",
      sentences: sentences.map((s) => ({
        ...s,
        kept: false,
        why: NOT_ANSWERED,
      })),
    };
  const kept = sentences.filter((s) => s.kept);
  if (kept.length === 0) return { result: "not_covered", sentences };
  const from = new Set(
    kept.flatMap((s) => s.citations.filter((c) => c.verified)).map((c) => c.passage),
  );
  const disagree = reply.result === "disagree" && kept.length > 1 && from.size > 1;
  return { result: disagree ? "disagree" : "answered", sentences };
}

function checkSentence(
  s: Reply["sentences"][number],
  sent: ReadonlyMap<string, string>,
): CheckedSentence {
  const citations = s.citations.map((c) => {
    const why = citationProblem(c, sent);
    return { ...c, verified: why === undefined, ...(why ? { why } : {}) };
  });
  const base = { text: s.text, ...(s.step ? { step: true } : {}), citations };
  const quotes = citations.filter((c) => c.verified).map((c) => c.quote);
  if (quotes.length === 0)
    return { ...base, kept: false, why: citations[0]?.why ?? "it has no quote from a document" };
  // A step's own number is its place in the list, not a claim about the product.
  const text = s.step ? s.text.replace(/^\s*\d{1,3}[.)]\s+/, "") : s.text;
  const missing = valuesOf(text).filter((v) => !quotes.some((q) => v.in(q)));
  if (missing.length > 0)
    return {
      ...base,
      kept: false,
      why: `${missing.map((v) => `"${v.value}"`).join(", ")} is in none of the words it quotes`,
    };
  return { ...base, kept: true };
}

function citationProblem(c: Citation, sent: ReadonlyMap<string, string>): string | undefined {
  const passage = sent.get(c.passage);
  if (passage === undefined) return "the quote names a passage that was not sent";
  if (quotable(c.quote).length < MIN_QUOTE_CHARS)
    return `the quote is shorter than ${MIN_QUOTE_CHARS} characters`;
  if (!quoteIn(c.quote, passage)) return "the quote is not in the passage it names";
  return undefined;
}

interface Value {
  value: string;
  in(quote: string): boolean;
}

/** 1,000 and 1000 are one number. */
const plain = (text: string): string => quotable(text).replace(/(\d),(?=\d{3}(?!\d))/g, "$1");

/** `E1042`, `AC-2`, `NOT_FOUND`. */
const CODE =
  /(?<![\p{L}\p{N}_])([A-Z]+[-_]?\d[\w-]*|[A-Z][A-Z\d]*(?:_[A-Z\d]+)+)(?![\p{L}\p{N}_])/gu;

/**
 * What a sentence states as a fact that can be looked up (A-07): wording
 * between quotation marks or backticks, codes, and numbers, also inside
 * "45-day" and "24h". Stricter than `concreteValues` of the evaluation, which
 * passes those over: there a miss is a figure, here it would be a wrong answer
 * shown as checked.
 */
function valuesOf(sentence: string): Value[] {
  const out = new Map<string, Value>();
  let rest = plain(sentence);
  const take = (pattern: RegExp): void => {
    rest = rest.replace(pattern, (_whole, value: string) => {
      const v = value.trim().replace(/[.,]$/, "");
      if (v) out.set(v, { value: v, in: (q) => plain(q).includes(v) });
      return " ";
    });
  };
  take(/"([^"]{1,300})"/g);
  take(/`([^`]{1,300})`/g);
  take(/(?<![\p{L}\p{N}])'([^']{2,300})'(?![\p{L}\p{N}])/gu);
  take(CODE);
  for (const m of rest.matchAll(/(?<![\p{L}\d_])\d+(?:[.:]\d+)*/gu)) {
    const v = m[0];
    const whole = new RegExp(`(?<!\\d)(?<!\\d[.:])${v.replace(/\./g, "\\.")}(?!\\d|[.:]\\d)`);
    out.set(v, { value: v, in: (q) => whole.test(plain(q)) });
  }
  return [...out.values()];
}
