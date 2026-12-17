/**
 * A person's question, answered from the project's documents (3.3.0, ADR-010;
 * A-01 to A-15). The order is fixed and is all there is:
 *
 *   find the passages (`retrieve.ts`) → one model call with no tools → check
 *   every sentence in code (`check.ts`) → write the line (`record.ts`).
 *
 * Nothing the model writes is shown unless it passed the check, and the tool
 * adds no words of its own to an answer. A passage may hold an instruction;
 * the model has no tool to follow it with, and a sentence that obeys it still
 * needs a quote for what it says.
 *
 * This is not a run: there is no gate, no ledger and no approval, because
 * there is no action. No rule or role of the pipeline reads anything from here.
 */
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import {
  ConfigError,
  knowledgeConfig,
  loadDotEnv,
  modelConfig,
  parseConfigText,
  readRuntimeEnv,
  type RuntimeEnv,
} from "../config.js";
import { scrub } from "../governance/scrub.js";
import { isStale, readIndex, staleness, type KnowledgeManifest } from "../knowledge/build.js";
import { inputWithCacheReads, inputWithoutCacheReads } from "../ledger/usage.js";
import { describeStaleness, DOCS_NOTICE } from "../mcp/adapters/docs.js";
import { costUsd, DEFAULT_PRICES } from "../report/eval-prices.js";
import type { ModelUsage, TextRequest } from "../runtime/model.js";
import { resolveModelPlugins } from "../runtime/plugins.js";
import {
  KEY_REFUSED,
  MODEL_UNKNOWN,
  providerFailure,
  QUOTA_REACHED,
} from "../runtime/provider-failure.js";
import { buildModel, credentialFor, credentialVarFor } from "../runtime/provider.js";
import type { ModelConfig } from "../types.js";
import { checkReply, parseReply, type Reply } from "./check.js";
import { recordQuestion, type AskedPassage, type AskRecord } from "./record.js";
import { retrieve, type Taken } from "./retrieve.js";

/** The longest question that is taken (A-14). */
export const QUESTION_CHARS = 500;

/** What answers: text in, text out. */
export interface AskModel {
  readonly model: string;
  readonly provider?: string;
  complete(request: TextRequest): Promise<{ text: string; usage: ModelUsage }>;
}

/** The project's own model and key, for whoever makes the model. */
export interface AskSetup {
  provider: string;
  model: string;
  key: string | undefined;
}

export interface AskOptions {
  workspace: string;
  ledgerRoot: string;
  configFile: string;
  question: string;
  version: string;
  /** The file the key is read from; `<workspace>/.env` when left out. */
  envFile?: string;
  /** Makes the model in a test; the product builds the project's. */
  model?: (setup: AskSetup) => AskModel;
  now?: () => Date;
}

/** `ok: false` is a question refused before anything was searched or recorded. */
export type AskOutcome = { ok: true; record: AskRecord } | { ok: false; message: string };

/** The variables a model is reached with. Nothing else of `.env` is looked at here. */
const MODEL_VARS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_WORKSPACE_ID",
  "OPENAI_API_KEY",
  "AZURE_OPENAI_API_KEY",
  "AQA_GATEWAY_API_KEY",
  "AQA_MODEL",
];

/** What a question needs of the config: the model and the folders, and nothing of a run. */
export interface Project {
  raw: unknown;
  model: ModelConfig;
  paths: readonly string[];
  maxOutputTokens?: number;
  env: RuntimeEnv;
}

async function projectOf(opts: Omit<AskOptions, "question">): Promise<Project> {
  const raw = await parseConfigText(
    readFileSync(opts.configFile, "utf8"),
    extname(opts.configFile),
  );
  // The key is the project's: what `.env` holds, and not what this process happens to have (A-02).
  const held: NodeJS.ProcessEnv = {};
  loadDotEnv(opts.envFile ?? join(opts.workspace, ".env"), held);
  const env = readRuntimeEnv(
    Object.fromEntries(MODEL_VARS.flatMap((n) => (held[n] ? [[n, held[n]]] : []))),
    { requireAnthropic: false },
  );
  // A provider from a package is registered before the config is checked.
  await resolveModelPlugins(raw, env, { signIn: false });
  const agent = (raw as { agent?: Record<string, unknown> } | null)?.agent ?? {};
  const model = modelConfig(agent["model"], `${opts.configFile}: agent.model`);
  const most = (agent["budgets"] as Record<string, unknown> | undefined)?.["max_output_tokens"];
  return {
    raw,
    model: { ...model, name: env.model ?? model.name },
    paths: knowledgeConfig(agent["knowledge"], `${opts.configFile}: agent.knowledge`)?.paths ?? [],
    ...(typeof most === "number" && most > 0 ? { maxOutputTokens: most } : {}),
    env,
  };
}

type ReadIndex = Extract<ReturnType<typeof readIndex>, { ok: true }>;

export type Ready =
  | { ok: true; model: string; project: Project; index: ReadIndex; key: string | undefined }
  /** `missing` is what a person has to mend first. */
  | { ok: false; missing: "config" | "folder" | "read" | "key"; message: string };

/** Whether a question can be asked of this project, without asking one. */
export async function readyToAsk(opts: Omit<AskOptions, "question">): Promise<Ready> {
  const no = (missing: Extract<Ready, { ok: false }>["missing"], message: string): Ready => ({
    ok: false,
    missing,
    message,
  });
  let project: Project;
  try {
    project = await projectOf(opts);
  } catch (e) {
    return no("config", scrub((e as Error).message).text);
  }
  const { env, paths, model } = project;
  if (paths.length === 0)
    return no(
      "folder",
      "No folder of documents is named yet (agent.knowledge.paths in the config).",
    );
  const index = readIndex(opts.ledgerRoot);
  if (!index.ok) return no("read", `The documents cannot be searched: ${index.message}.`);
  if (index.passages.some((p) => p.class === undefined))
    return no(
      "read",
      `The documents were read by attestqa ${index.manifest.version}. To ask about them, ` +
        "read the documents again (aqa index).",
    );
  const needs = credentialVarFor(model, false, env);
  const key = credentialFor(model, env);
  if (needs && !key)
    return no("key", `This project has no model key: ${needs} is not in its .env file.`);
  return { ok: true, model: model.name, project, index, key };
}

export async function ask(opts: AskOptions): Promise<AskOutcome> {
  const no = (message: string): AskOutcome => ({ ok: false, message });
  const started = Date.now();
  const at = (opts.now ?? (() => new Date()))().toISOString();
  const question = opts.question.trim();
  if (question === "") return no("Write a question first.");
  if (opts.question.length > QUESTION_CHARS)
    return no(
      `The question is ${opts.question.length} characters long; ${QUESTION_CHARS} is the most.`,
    );

  const ready = await readyToAsk(opts);
  if (!ready.ok) return no(ready.message);
  const { project, index, key } = ready;
  const { paths, model: wanted } = project;

  const found = retrieve(index, question);
  const taken = found.covered ? found.taken : found.nearest;
  const asked: Omit<AskRecord, "n"> = {
    at,
    question: scrub(question).text,
    passages: taken.map(passageOf),
    model: null,
    calls: 0,
    replies: [],
    sentences: [],
    result: "not_covered",
    ...outOfDate(index.manifest, paths, opts),
    tokens: { in: 0, out: 0 },
    costUsd: 0,
    version: opts.version,
    ms: 0,
  };
  const done = (): AskOutcome => ({
    ok: true,
    record: recordQuestion(opts.ledgerRoot, { ...asked, ms: Math.max(0, Date.now() - started) }),
  });
  if (!found.covered) return done();

  let model: AskModel;
  try {
    model = opts.model
      ? opts.model({ provider: wanted.provider, model: wanted.name, key })
      : await projectModel(project);
  } catch (e) {
    return no(scrub((e as Error).message).text);
  }
  asked.model = wanted.name;

  const request = requestOf(asked.question, asked.passages);
  let cost: number | null = 0;
  let reply: Reply | undefined;
  while (!reply && asked.calls < 2) {
    asked.calls += 1;
    let got: { text: string; usage: ModelUsage };
    try {
      got = await model.complete(
        asked.calls === 1 ? request : { ...request, user: `${request.user}\n\n${AGAIN}` },
      );
    } catch (e) {
      asked.result = "error";
      asked.error = failure(e, key);
      delete asked.costUsd; // What a failed call cost is not known.
      return done();
    }
    const provider = model.provider ?? wanted.provider;
    asked.replies.push(scrub(got.text).text);
    asked.tokens.in += inputWithCacheReads(got.usage, provider);
    asked.tokens.out += got.usage.outputTokens;
    const paid = costUsd(
      wanted.name,
      {
        inputTokens: inputWithoutCacheReads(got.usage, provider),
        outputTokens: got.usage.outputTokens,
        cacheReadTokens: got.usage.cacheReadTokens ?? 0,
        cacheCreationTokens: got.usage.cacheCreationTokens ?? 0,
      },
      DEFAULT_PRICES,
    );
    cost = cost === null || paid === null ? null : cost + paid;
    reply = parseReply(got.text);
  }
  if (cost === null) delete asked.costUsd;
  else asked.costUsd = cost;
  if (!reply) {
    asked.result = "error";
    asked.error = "The model's reply could not be read";
    return done();
  }

  // Against the words that were sent: a quote of a scrubbed address reads [EMAIL].
  const checked = checkReply(reply, new Map(asked.passages.map((p) => [p.id, p.text])));
  asked.result = checked.result;
  asked.sentences = checked.sentences.map((s) => ({
    ...s,
    text: scrub(s.text).text,
    ...(s.why ? { why: scrub(s.why).text } : {}),
    citations: s.citations.map((c) => ({ ...c, quote: scrub(c.quote).text })),
  }));
  return done();
}

/** The project's model, as a run builds it. */
async function projectModel({ raw, model, maxOutputTokens, env }: Project): Promise<AskModel> {
  const { tokenSource } = await resolveModelPlugins(raw, env);
  const client = buildModel({
    config: model,
    env,
    promptVersion: "aqa-ask-1",
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(tokenSource ? { tokenSource } : {}),
  });
  const complete = client.complete?.bind(client);
  if (!complete)
    throw new ConfigError(
      `the model provider "${model.provider}" comes from a package that cannot answer ` +
        "questions yet; update the package",
    );
  return {
    model: client.model,
    ...(client.provider ? { provider: client.provider } : {}),
    complete,
  };
}

function passageOf({ passage: p, score }: Taken): AskedPassage {
  return {
    id: p.id,
    file: p.file,
    heading: p.heading.map((h) => scrub(h).text),
    ...(p.lines ? { lines: p.lines } : {}),
    ...(p.page ? { page: p.page } : {}),
    class: p.class ?? "specified",
    modified: p.modified,
    text: scrub(p.text).text,
    score,
  };
}

/** Said when the files, or the folders named, are no longer those that were read (S-09). */
function outOfDate(
  manifest: KnowledgeManifest,
  paths: readonly string[],
  opts: AskOptions,
): { outOfDate?: string } {
  if (JSON.stringify(manifest.paths) !== JSON.stringify(paths))
    return { outOfDate: "Other folders are named now than the ones that were read." };
  const stale = staleness(manifest, opts.workspace, opts.ledgerRoot);
  if (!isStale(stale)) return {};
  return {
    outOfDate: (describeStaleness(stale) ?? "")
      .replace("since this index was built", "since they were read")
      .replace(/ These passages[\s\S]*$/, ""),
  };
}

// ---- what is sent --------------------------------------------------------

const INSTRUCTIONS = `You answer a person's question about a software product from passages of the project's own documents, and from nothing else. You do not use what you know about products of this kind.

${DOCS_NOTICE}

Reply with one JSON object and nothing around it:

{"result": "answered" | "not_covered" | "disagree",
 "sentences": [{"text": "…", "step": true, "citations": [{"passage": "<passage id>", "quote": "…"}]}]}

result
- "answered": the passages state the answer.
- "not_covered": they do not. Say this, with no sentences, when the passages are only near the subject. A missing answer is more useful than a guess.
- "disagree": two passages state different things about what was asked. Give one sentence for each, and do not say which is right.

sentences
- Each is one short, complete statement in plain words that answers the question. Leave out what was not asked.
- "step": true only when the question asks how something is done and the sentence is one step of it. Give every step the document gives, in its order, one sentence for each, without a number in front.

citations
- Every sentence has at least one. "passage" is the id of the passage, copied whole.
- "quote" is copied from that passage letter for letter: one unbroken piece of at least 10 characters, with no words left out and no "…". The line in square brackets that starts a passage says where it is from and is not part of it.
- Every number, code and quoted wording in a sentence must be in that sentence's own quotes, written the same way.

Each sentence is checked against its quotes by a program, and one that does not hold is thrown away.`;

const AGAIN =
  "Your last reply was not the JSON object described. Reply with that object only, complete, with no text before or after it.";

function requestOf(question: string, passages: readonly AskedPassage[]): TextRequest {
  // A document cannot close its own mark and go on outside it.
  const inside = (text: string): string => text.replace(/<(\/?)(passage)/gi, "< $1$2");
  const blocks = passages.map((p) => {
    const from = [p.file, ...p.heading].join(" › ").replace(/\s+/g, " ");
    return (
      `<passage id="${p.id}">\n[${inside(from)} · changed ${p.modified.slice(0, 10)}]\n` +
      `${inside(p.text)}\n</passage>`
    );
  });
  return {
    system: INSTRUCTIONS,
    user: `# Passages\n\n${blocks.join("\n\n")}\n\n# Question\n\n${question}`,
  };
}

// ---- what went wrong -----------------------------------------------------

function failure(e: unknown, key: string | undefined): string {
  const err = e as Error & { status?: unknown; code?: unknown; cause?: { code?: unknown } };
  const all = [err.status, err.code, err.cause?.code, err.name, err.message]
    .filter((x) => x !== undefined)
    .join(" ");
  switch (/\babort|timed? ?out/i.test(all) ? "network" : providerFailure(all)) {
    case "key":
      return KEY_REFUSED;
    case "model":
      return MODEL_UNKNOWN;
    case "quota":
      return QUOTA_REACHED;
    case "declined":
      return (
        "The model provider declined the question. That is the provider's own check on what it " +
        "was sent, not a rule of attestqa."
      );
    case "network":
      return "The model could not be reached. Check the connection and the model's address, then ask again.";
    default: {
      const said = scrub(String(err.message ?? e)).text;
      return `The model call failed: ${key ? said.split(key).join("[REDACTED]") : said}`;
    }
  }
}
