import type { ToolDescriptor } from "./tools.js";

/** One proposed tool call. `toolName` is server-qualified: "<server>.<tool>". */
export interface ProposedCall {
  toolName: string;
  args: Record<string, unknown>;
}

export interface ModelUsage {
  /**
   * As the provider reports it, and the providers differ: Anthropic's input is
   * WITHOUT the tokens read from cache, the OpenAI wire format's is WITH them.
   * Reports and prices go through `ledger/usage.ts`, which knows which is
   * which by provider. A provider added by a package reports the Anthropic way.
   */
  inputTokens: number;
  outputTokens: number;
  /**
   * Prompt-cache accounting (A10, additive and optional). Present only when the
   * provider reports it, so a ledger from a model that does not cache — and the
   * golden fixture, whose scripted model reports neither — is unchanged.
   *
   * `cacheReadTokens` are input tokens served from cache at a fraction of the
   * price; `cacheCreationTokens` are the ones that paid a premium to populate
   * it. Both are recorded because a run's saving is the difference between
   * them, and a claim about cost should be countable from the ledger rather
   * than estimated.
   */
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  /**
   * True when the provider does not report usage and the numbers are an
   * estimate (VS Code's Language Model API, for Copilot). Absent otherwise, so
   * every existing ledger is unchanged.
   */
  estimated?: boolean;
}

/**
 * What the model returns each cycle: either one or more tool calls (parallel
 * tool use — all classified by the gate, executed in order), or `calls: []`
 * meaning "goal reached, hand over to the verifier".
 */
export interface ModelDecision {
  calls: ProposedCall[];
  /** Free text the model attached (kept in the ledger only via summary; never executed). */
  note?: string;
  usage: ModelUsage;
}

/** A compacted view of one earlier tool result, as the model sees it. */
export interface HistoryItem {
  toolName: string;
  ok: boolean;
  /** Compacted result text (context assembly decides how much). */
  summary: string;
  ledgerRef: string;
  /**
   * The arguments the call was made with. Without them two calls of one tool
   * look alike in the history: an agent that had analyzed the new feature file
   * read its own result as the old file's and analyzed it three more times
   * (AB#1, 13 Oct).
   */
  args?: Record<string, unknown>;
  /** Present when the gate refused or an approval was denied — the model must adapt. */
  gate?: { decision: "refuse" | "denied"; reason: string };
  /**
   * Set by context assembly on observations it treats as primary sources, so a
   * model adapter can present them under their own heading rather than
   * guessing from position (A7).
   */
  source?: boolean;
}

export interface ModelInput {
  request: string;
  skillInstructions: string;
  tools: ToolDescriptor[];
  history: HistoryItem[];
  /** Verifier gaps from a previous attempt, if the loop is giving the model one more round. */
  gaps?: string[];
  /**
   * What the model said in earlier cycles, oldest first (A8).
   *
   * Each cycle is a fresh request built from the ledger, which is what makes a
   * run replayable — but it also means the model's reasoning does not survive
   * unless it is fed back. Without this, a cycle that changes nothing
   * observable (re-reading a file already in context) presents the model with
   * the same input as last time, and the same input produces the same decision:
   * the run spins until a budget kills it. Observed doing exactly that.
   */
  notes?: string[];
}

/** One question to a model as text, with no tools (3.3.0). */
export interface TextRequest {
  system: string;
  user: string;
}

export interface ModelClient {
  readonly model: string;
  /** Which provider serves this client. Absent for the scripted fixture model. */
  readonly provider?: string;
  readonly promptVersion: string;
  /** Initial outline. Recorded as the `plan` event. */
  plan(input: ModelInput): Promise<{ steps: string[]; usage: ModelUsage }>;
  /** Next action. Recorded as an `inference` event (one per call, `toolName: null` for goal reached). */
  decide(input: ModelInput): Promise<ModelDecision>;
  /**
   * Text in, text out, no tools and none of a run's instructions: a question
   * put to the documents (`sme/answer.ts`). A run never calls it. Optional, so
   * a provider package written before 3.3.0 still fits.
   */
  complete?(request: TextRequest): Promise<{ text: string; usage: ModelUsage }>;
}

/**
 * Replays a fixed script of decisions. Used for fixtures and tests; throws if the
 * loop asks for more decisions than scripted (that is a test failure, not a stop rule).
 */
export class ScriptedModel implements ModelClient {
  readonly model: string;
  readonly promptVersion: string;
  private i = 0;
  readonly inputs: ModelInput[] = [];

  constructor(
    private readonly script: {
      plan: { steps: string[]; usage: ModelUsage };
      decisions: ModelDecision[];
    },
    opts: { model?: string; promptVersion?: string } = {},
  ) {
    this.model = opts.model ?? "scripted-model";
    this.promptVersion = opts.promptVersion ?? "aqa-prompt-v0.1.0";
  }

  async plan(_input: ModelInput) {
    return this.script.plan;
  }

  async decide(input: ModelInput): Promise<ModelDecision> {
    this.inputs.push(input);
    const d = this.script.decisions[this.i++];
    if (!d) throw new Error(`ScriptedModel: no decision scripted for cycle ${this.i}`);
    return d;
  }
}
