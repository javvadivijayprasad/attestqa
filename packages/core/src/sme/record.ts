/**
 * The record of questions (3.3.0, ADR-010; L-01 to L-06): one line for each
 * question, in `<ledger root>/sme/questions.jsonl`. The tool only ever adds a
 * line. It is under the ledger root, which the document index never reads, so
 * an answer can never come back as a document; and no run opens it.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CheckedSentence } from "./check.js";

export const SME_DIR = "sme";
export const QUESTIONS_FILE = "questions.jsonl";

export type AskResult = "answered" | "not_covered" | "disagree" | "error";

export interface AskedPassage {
  id: string;
  file: string;
  heading: string[];
  lines?: [number, number];
  page?: [number, number];
  class: "specified" | "observed";
  modified: string;
  /** As it was sent: after the scrubber. */
  text: string;
  score: number;
}

export interface AskRecord {
  n: number;
  /** ISO 8601. */
  at: string;
  question: string;
  /** The passages sent, in order; for "not covered" with no model call, the nearest ones. */
  passages: AskedPassage[];
  /** Null when no model was called. */
  model: string | null;
  /** 0, 1, or 2 after a reply that did not fit the form. */
  calls: number;
  /** Each reply as received, after the scrubber. */
  replies: string[];
  sentences: CheckedSentence[];
  result: AskResult;
  error?: string;
  /** Said when the documents have changed since they were read. */
  outOfDate?: string;
  tokens: { in: number; out: number };
  /** Absent when it is not known: no price for the model, or a call that failed. */
  costUsd?: number;
  version: string;
  ms: number;
}

const fileOf = (ledgerRoot: string): string => join(resolve(ledgerRoot), SME_DIR, QUESTIONS_FILE);

/** The recorded questions, oldest first. A line that cannot be read is passed over. */
export function readQuestions(ledgerRoot: string): AskRecord[] {
  const file = fileOf(ledgerRoot);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        const r = JSON.parse(line) as AskRecord | null;
        return r && typeof r.n === "number" && typeof r.question === "string" ? [r] : [];
      } catch {
        return [];
      }
    });
}

/** Add one question to the record and return it with its number. */
export function recordQuestion(ledgerRoot: string, asked: Omit<AskRecord, "n">): AskRecord {
  const file = fileOf(ledgerRoot);
  const n = readQuestions(ledgerRoot).reduce((most, r) => Math.max(most, r.n), 0) + 1;
  const record: AskRecord = { n, ...asked };
  mkdirSync(join(file, ".."), { recursive: true });
  // A line cut short by a crash keeps its own line; this one starts a new one.
  const torn = existsSync(file) && !/(^|\n)$/.test(readFileSync(file, "utf8"));
  appendFileSync(file, `${torn ? "\n" : ""}${JSON.stringify(record)}\n`, "utf8");
  return record;
}
