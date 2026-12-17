/**
 * Finding the passages a question is answered from (3.3.0, ADR-010; S-01 to S-07).
 *
 * The ranking is the one `docs.search` uses (`knowledge/bm25.ts`), over the
 * same index. What is different is what is taken: a run's search gives the
 * piece that matched, five at most; a person's question is often "how do I",
 * and half a procedure is a wrong answer. So a list or a table that was cut is
 * taken whole, and so is a short section that holds a numbered list. Nothing
 * here calls a model, and no rule of a run reads it (S-10).
 */
import { queryTerms, searchKeywords } from "../knowledge/bm25.js";
import type { ReadResult } from "../knowledge/build.js";
import type { Passage } from "../knowledge/passages.js";

/** The most passages taken for one question (S-02). */
export const ASK_PASSAGES = 20;
/** The longest section that is taken whole for the numbered list in it (S-04). */
export const SECTION_CHARS = 6000;
/**
 * Below this the best passage shares only words that nearly every passage has.
 * No model is called then, unless every word of the question that names
 * something is somewhere in the documents (S-07): "What is a claim?" scores near nothing in a claims
 * manual, where each passage says "claim", and the manual does answer it.
 *
 * Measured on 17 Dec 2026 over the Toolshop set (80 passages, 64 questions).
 * The lowest answerable question scores 4.25, and 11 of the 14 the documents do
 * not answer score more than that: a keyword score cannot tell the two apart,
 * and the model's "not covered" and the check of its quotes must. The scale
 * also follows the size of the project: the one matching word of a question
 * scores about 4 among 80 passages, 1 among three and 0.29 in a project with a
 * single passage. The floor is under the last, so a small project can be asked.
 */
export const SCORE_FLOOR = 0.25;

/**
 * Words that ask and name no subject. That the documents do not hold them says
 * nothing about what they cover: "Within how many days can a policy of a group
 * be cancelled?" was refused for "many". The search itself is not changed by
 * this list; only the refusal reads it.
 */
const ASKING_WORDS: ReadonlySet<string> = new Set(
  (
    "about all any could describe explain get give happen happens i list long many me mean means " +
    "much must my need often please say says should show step steps tell we whether why would " +
    "you your"
  ).split(" "),
);

type Index = Extract<ReadResult, { ok: true }>;

export interface Taken {
  passage: Passage;
  /** The keyword score; 0 for a passage no word of the question is in. */
  score: number;
  /** By its words, with its list or table, with its section, or by its operation's name. */
  why: "words" | "pieces" | "section" | "operation";
}

export type Retrieved =
  | { covered: true; taken: Taken[] }
  /** `nearest` is empty when no word of the question is in any passage. */
  | { covered: false; why: string; nearest: Taken[] };

export function retrieve(index: Index, question: string): Retrieved {
  const { passages } = index;
  const place = new Map(passages.map((p, i) => [p.id, i]));
  const scores = new Map<number, number>();
  const hits: number[] = [];
  for (const h of searchKeywords(index.keywords, question, passages.length)) {
    const at = place.get(h.id);
    if (at === undefined) continue;
    scores.set(at, h.score);
    if (hits.length < ASK_PASSAGES) hits.push(at);
  }
  const named = namedOperations(passages, question);
  const entry = (at: number, why: Taken["why"]): Taken => ({
    passage: passages[at] as Passage,
    score: scores.get(at) ?? 0,
    why,
  });
  if (named.length === 0) {
    if (hits.length === 0)
      return { covered: false, why: "No word of the question is in the documents.", nearest: [] };
    const known = new Set(index.keywords.postings.map(([term]) => term));
    if (
      (scores.get(hits[0] as number) ?? 0) < SCORE_FLOOR &&
      !queryTerms(question).every((t) => known.has(t) || ASKING_WORDS.has(t))
    )
      return {
        covered: false,
        why: "No passage matches the question well enough to answer from.",
        nearest: hits.map((at) => entry(at, "words")),
      };
  }

  const taken = new Map<number, Taken>();
  for (const at of named.slice(0, ASK_PASSAGES)) taken.set(at, entry(at, "operation"));
  const matched = new Set(hits);
  for (const hit of hits) {
    const room = ASK_PASSAGES - taken.size;
    if (room <= 0) break;
    if (taken.has(hit)) continue;
    const { members, why } = together(passages, hit);
    const fresh = members.filter((m) => !taken.has(m));
    // A list longer than the room left is taken around the piece that matched.
    const from = Math.max(
      0,
      Math.min(fresh.indexOf(hit) - Math.floor(room / 2), fresh.length - room),
    );
    for (const at of fresh.slice(from, from + room))
      taken.set(at, entry(at, matched.has(at) ? "words" : why));
  }
  return { covered: true, taken: [...taken.values()] };
}

// ---- by name (S-05) -----------------------------------------------------

const OPERATION = /^([A-Z][A-Z-]*) (\/\S*)(?: \((.+)\))?$/;
const API_FILE = /\.(?:ya?ml|json)$/i;

/** Every piece of the operations the question names, in the order it names them. */
function namedOperations(passages: readonly Passage[], question: string): number[] {
  const operations = passages.flatMap((p, at) => {
    const m = API_FILE.test(p.file) ? OPERATION.exec(p.heading[p.heading.length - 1] ?? "") : null;
    return m ? [{ at, method: m[1] as string, path: m[2] as string, id: m[3] }] : [];
  });
  if (operations.length === 0) return [];
  const found: Array<{ at: number; where: number }> = [];
  for (const m of question.matchAll(/([A-Za-z][A-Za-z-]*)\s+(\/[^\s?#,;"'`]*)/g)) {
    const method = (m[1] as string).toUpperCase();
    const path = (m[2] as string).replace(/[.:!)\]]+$/, "");
    const same = operations.filter((o) => o.method === method);
    // `/products/{id}` is `/products/{productId}`; a real value fits a parameter's place.
    const exact = same.filter((o) => nameless(o.path) === nameless(path));
    for (const o of exact.length > 0 ? exact : same.filter((x) => fits(x.path, path)))
      found.push({ at: o.at, where: m.index });
  }
  for (const o of operations) {
    if (!o.id) continue;
    const where = wordAt(question, o.id);
    if (where >= 0) found.push({ at: o.at, where });
  }
  found.sort((a, b) => a.where - b.where || a.at - b.at);
  return [...new Set(found.map((f) => f.at))];
}

const nameless = (path: string): string => path.replace(/\{[^}]*\}/g, "{}").replace(/(.)\/$/, "$1");

function fits(template: string, path: string): boolean {
  const a = nameless(template).split("/");
  const b = nameless(path).split("/");
  return (
    a.length === b.length && a.every((seg, i) => seg === b[i] || (seg === "{}" && b[i] !== ""))
  );
}

/** Where `word` stands in the text on its own, as written; -1 when it does not. */
function wordAt(text: string, word: string): number {
  const part = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}_-]/u.test(c);
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1))
    if (!part(text[at - 1]) && !part(text[at + word.length])) return at;
  return -1;
}

// ---- what belongs together (S-03, S-04) ---------------------------------

/** The passages to take with a matched one, itself among them, in the document's order. */
function together(
  passages: readonly Passage[],
  hit: number,
): { members: number[]; why: "pieces" | "section" } {
  const p = passages[hit] as Passage;
  const key = p.heading.join("\u0000");
  const beside = (at: number): boolean =>
    passages[at]?.file === p.file && passages[at]?.heading.join("\u0000") === key;
  let first = hit;
  let last = hit;
  while (beside(first - 1)) first -= 1;
  while (beside(last + 1)) last += 1;
  const section = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const texts = section.map((at) => (passages[at] as Passage).text);

  const steps = texts.reduce((n, t) => n + numbers(t, true).length, 0);
  if (steps > 1 && texts.reduce((n, t) => n + t.length, 0) <= SECTION_CHARS)
    return { members: section, why: "section" };

  const joined = joins(texts, /\.(?:md|markdown)$/i.test(p.file));
  let a = hit - first;
  let b = a;
  while (a > 0 && joined[a - 1]) a -= 1;
  while (b < texts.length - 1 && joined[b]) b += 1;
  return { members: section.slice(a, b + 1), why: "pieces" };
}

/** The numbers of the list items in a text: of its outermost list, or of any. */
function numbers(text: string, nested = false): number[] {
  const item = nested ? /^\s*(\d{1,3})[.)]\s/gm : /^(\d{1,3})[.)]\s/gm;
  return [...text.matchAll(item)].map((m) => Number(m[1]));
}

/** For each passage of a section but the last: whether the next goes on with its list or table. */
function joins(texts: readonly string[], markdown: boolean): boolean[] {
  const out = texts.slice(1).map((next, i) => sameTable(texts[i] as string, next, markdown));
  // A list goes on where its next number is. A piece between with no number is
  // the rest of a long step.
  let from = -1;
  let count = 0;
  texts.forEach((text, i) => {
    const own = numbers(text);
    if (own.length === 0) return;
    if (from >= 0 && own[0] === count + 1) out.fill(true, from, i);
    from = i;
    count = own[own.length - 1] as number;
  });
  return out;
}

const isRow = (line: string | undefined): boolean => line !== undefined && /^\|.*\|$/.test(line);

/** True when `next` starts with rows of the table `text` ends in. */
function sameTable(text: string, next: string, markdown: boolean): boolean {
  const above = text.split("\n");
  const below = next.split("\n");
  if (!isRow(above[above.length - 1]) || !isRow(below[0])) return false;
  let head = above.length - 1;
  while (isRow(above[head - 1])) head -= 1;
  if (above[head] === below[0]) return true;
  // A Markdown table is cut with no header repeated; a rule under the first row starts a new table.
  return markdown && !/^\|[\s:|-]+\|$/.test(below[1] ?? "");
}
