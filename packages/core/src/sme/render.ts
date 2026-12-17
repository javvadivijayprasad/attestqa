/**
 * A recorded question as plain text, for `aqa ask` (3.3.0, K-01, K-04). Every
 * sentence shown as an answer passed the check; a dropped one is named apart,
 * with the reason. Nothing is added that is not in the record.
 */
import { placeOf } from "../knowledge/passages.js";
import type { CheckedSentence } from "./check.js";
import type { AskedPassage, AskRecord, AskResult } from "./record.js";

const RESULT: Record<AskResult, string> = {
  answered: "answered",
  not_covered: "not covered",
  disagree: "the documents disagree",
  error: "error",
};

/** `docs/policy.md › Policies › Cancelling, lines 5-7 (specified)` */
function where(p: AskedPassage): string {
  const { lines, page } = placeOf(p);
  const many = (value: string, one: string): string => {
    const [from, to] = value.split("-");
    return to === undefined || to === from ? `${one} ${from}` : `${one}s ${value}`;
  };
  const place = page ? many(page, "page") : lines ? many(lines, "line") : "";
  return `${[p.file, ...p.heading].join(" › ")}${place ? `, ${place}` : ""} (${p.class})`;
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Four places: one question often costs less than a cent. */
const dollars = (n: number): string => `$${n.toFixed(4)}`;

/** An answer with the passages it is quoted from. An error has its own line, on stderr. */
export function renderAnswer(r: AskRecord): string {
  const out: string[] = [];
  const passages = new Map(r.passages.map((p) => [p.id, p]));
  const kept = r.sentences.filter((s) => s.kept);
  const dropped = r.result === "error" ? [] : r.sentences.filter((s) => !s.kept);

  if (r.result === "disagree")
    out.push("The documents disagree. Each says, and neither is named as right:", "");
  if (r.result === "not_covered")
    out.push(
      "Not covered: the documents do not answer this." +
        (r.calls === 0 ? " No model was called." : ""),
      "",
    );
  let step = 0;
  for (const s of kept) out.push(...sentence(s, s.step ? `${++step}. ` : "", passages), "");
  // A reply of "not covered" has no sentences to show (A-10); one that lost them all has.
  const failed = dropped.filter((s) => r.result !== "not_covered" || s.citations.length > 0);
  if (failed.length > 0) {
    out.push("Dropped by the check, not part of the answer:");
    for (const s of failed) out.push(`  - ${oneLine(s.text)}`, `    ${s.why ?? ""}`);
    out.push("");
  }
  if (r.result === "not_covered" && r.calls === 0 && r.passages.length > 0) {
    out.push("The nearest passages:");
    for (const p of r.passages.slice(0, 5)) out.push(`  ${where(p)}`);
    out.push("");
  }
  if (r.outOfDate) out.push(`${r.outOfDate} Run aqa index to read them again.`, "");
  if (r.calls > 0)
    out.push(
      [
        `${plural(kept.length, "sentence")} verified`,
        `${dropped.length} dropped`,
        `${plural(r.passages.length, "passage")} sent to ${r.model}`,
        `${r.tokens.in} tokens in, ${r.tokens.out} out`,
        ...(r.costUsd === undefined ? [] : [dollars(r.costUsd)]),
      ].join(" · "),
    );
  return `${out.join("\n").trimEnd()}\n`;
}

function sentence(
  s: CheckedSentence,
  mark: string,
  passages: ReadonlyMap<string, AskedPassage>,
): string[] {
  const out = [`${mark}${oneLine(s.text)}`];
  for (const c of s.citations) {
    const p = passages.get(c.passage);
    if (!c.verified || !p) continue;
    out.push(`    ${where(p)}`, `    "${oneLine(c.quote)}"`);
  }
  return out;
}

/** The recorded questions, newest first. */
export function renderQuestions(records: readonly AskRecord[]): string {
  if (records.length === 0) return "No question has been asked yet.\n";
  return (
    [...records]
      .reverse()
      .map((r) =>
        [
          `${r.n}`.padStart(4),
          r.at.slice(0, 16).replace("T", " "),
          RESULT[r.result].padEnd(22),
          oneLine(r.question) +
            (r.calls > 0 && r.costUsd !== undefined ? `  (${dollars(r.costUsd)})` : ""),
        ].join("  "),
      )
      .join("\n") + "\n"
  );
}
