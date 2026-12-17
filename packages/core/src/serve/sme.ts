/**
 * The Ask part of the Domain SME tab (3.3.0, ADR-010): whether a question can
 * be asked, asking it, and the questions asked. The answering is `sme/answer.ts`,
 * the same as `aqa ask`; the Sources part is `documents.ts`.
 */
import { ask, readyToAsk, type AskOptions } from "../sme/answer.js";
import { readQuestions } from "../sme/record.js";
import { answerView, questionRows, type AnswerView, type QuestionRow } from "../sme/view.js";
import type { ServeContext } from "./api.js";

/** What the server knows that a question needs. */
export interface SmeSetup {
  ctx: ServeContext;
  version: string;
  envFile?: string;
  model?: AskOptions["model"];
  now?: () => Date;
}

export interface SmeView {
  /** The documents have been read: Ask is shown first (U-02). */
  read: boolean;
  /** The project's model, when a question can be asked. */
  model?: string;
  /** Why no question can be asked, and the screen that mends it (U-08). */
  missing?: { text: string; at: "sources" | "setup" };
  /** How many questions are on record. */
  asked: number;
}

const optionsOf = (s: SmeSetup): Omit<AskOptions, "question"> => ({
  workspace: s.ctx.workspace,
  ledgerRoot: s.ctx.ledgerRoot,
  configFile: s.ctx.configFile,
  version: s.version,
  ...(s.envFile ? { envFile: s.envFile } : {}),
  ...(s.model ? { model: s.model } : {}),
  ...(s.now ? { now: s.now } : {}),
});

export async function smeView(s: SmeSetup): Promise<SmeView> {
  const ready = await readyToAsk(optionsOf(s));
  const asked = readQuestions(s.ctx.ledgerRoot).length;
  if (ready.ok) return { read: true, model: ready.model, asked };
  const text = {
    config: `A question cannot be asked yet: ${ready.message}`,
    folder: "No folder of documents is named yet, so there is nothing to answer from.",
    read: "The documents have not been read yet, or not by this version.",
    key: ready.message,
  }[ready.missing];
  return {
    read: ready.missing === "key",
    missing: {
      text,
      at: ready.missing === "key" || ready.missing === "config" ? "setup" : "sources",
    },
    asked,
  };
}

export type SmeAsked = { ok: true; answer: AnswerView } | { ok: false; message: string };

export async function smeAsk(s: SmeSetup, question: unknown): Promise<SmeAsked> {
  const outcome = await ask({
    ...optionsOf(s),
    question: typeof question === "string" ? question : "",
  });
  return outcome.ok ? { ok: true, answer: answerView(outcome.record) } : outcome;
}

/** The questions asked, newest first (U-16). */
export const smeQuestions = (ctx: ServeContext): QuestionRow[] =>
  questionRows(readQuestions(ctx.ledgerRoot));

/** One of them, as it was answered. */
export function smeQuestion(ctx: ServeContext, n: number): AnswerView | undefined {
  const record = readQuestions(ctx.ledgerRoot).find((r) => r.n === n);
  return record ? answerView(record) : undefined;
}
