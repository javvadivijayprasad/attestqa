import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { Ledger, parseLedger } from "../src/ledger/ledger.js";
import { computeStats } from "../src/ledger/replay.js";
import { tokensAgainstLimit } from "../src/ledger/usage.js";
import { TableGate } from "../src/governance/policy.js";
import { ScriptedApprover } from "../src/runtime/approval.js";
import { runLoop, type LoopDeps } from "../src/runtime/loop.js";
import { ScriptedModel, type ModelDecision, type ModelUsage } from "../src/runtime/model.js";
import { StubTools } from "../src/runtime/tools.js";
import { ScriptedVerifier } from "../src/verify/scripted.js";
import type { AnyRunEvent, EndPayload, Skill } from "../src/types.js";
import { DEFAULT_POLICY } from "../src/types.js";
import { fixtureConfig } from "../examples/fixture-ledger/scenario.js";

/**
 * 3.1.5: the run's token limit counts the whole prompt, for every provider.
 *
 * The loop added `inputTokens + outputTokens` as the provider reported them.
 * Anthropic reports the tokens read from its cache, and the tokens written to
 * it, beside `inputTokens`; the OpenAI wire format reports the whole prompt in
 * it. So one limit meant two things: run 20261019T155404Z-79a992bf (Claude
 * Sonnet, October) counted 1,127,115 tokens for a prompt total of 1,783,281,
 * while a gpt-5.5 run counts all of its prompt.
 */
function recorded(run: string): AnyRunEvent[] {
  const gz = readFileSync(join(__dirname, "fixtures", "ledgers", `${run}.jsonl.gz`));
  return parseLedger(gunzipSync(gz).toString("utf8"), run);
}

describe("what one turn counts against the limit", () => {
  // The same turn as each provider reports it: a prompt of 1,050 tokens, of which
  // 900 were read from cache and 50 written to it, and an answer of 10.
  const anthropic = {
    inputTokens: 100,
    outputTokens: 10,
    cacheReadTokens: 900,
    cacheCreationTokens: 50,
  };
  const openai = { inputTokens: 1050, outputTokens: 10, cacheReadTokens: 900 };

  it("is the whole prompt and the answer, whichever way the provider reports", () => {
    expect(tokensAgainstLimit(anthropic, "anthropic")).toBe(1060);
    expect(tokensAgainstLimit(anthropic, undefined)).toBe(1060);
    expect(tokensAgainstLimit(anthropic, "bedrock")).toBe(1060);
    for (const p of ["openai", "azure-openai", "local", "gateway", "vscode-copilot"])
      expect(tokensAgainstLimit(openai, p)).toBe(1060);
  });

  it("is input plus output for a model that reports no caching, as before", () => {
    expect(tokensAgainstLimit({ inputTokens: 100, outputTokens: 10 }, undefined)).toBe(110);
    expect(tokensAgainstLimit({ inputTokens: 100, outputTokens: 10 }, "openai")).toBe(110);
  });
});

describe("the recorded runs", () => {
  it("a cached Claude run counts its whole prompt", () => {
    const s = computeStats(recorded("20261019T155404Z-79a992bf"));
    expect(s.inputTokens + s.outputTokens).toBe(1_127_115);
    expect(s.tokensAgainstLimit).toBe(1_783_281);
    expect(s.tokensAgainstLimit).toBe(
      s.inputTokens + s.cacheReadTokens + s.cacheCreationTokens + s.outputTokens,
    );
  });

  it("a gpt-5.5 run counts what it always counted", () => {
    const s = computeStats(recorded("20261209T165228Z-1becdb0b"));
    expect(s.tokensAgainstLimit).toBe(692_594);
    expect(s.tokensAgainstLimit).toBe(s.inputTokens + s.outputTokens);
  });
});

/** A scripted model that says which provider serves it, as a real client does. */
function modelOf(
  script: ConstructorParameters<typeof ScriptedModel>[0],
  provider: string | undefined,
): ScriptedModel {
  const model = new ScriptedModel(script);
  return provider === undefined ? model : Object.assign(model, { provider });
}

const skill: Skill = {
  name: "t",
  instructions: "test skill",
  allowedTools: ["s.read"],
  verifier: new ScriptedVerifier([{ done: true, gaps: [] }]),
};

async function stopOf(provider: string | undefined, usage: ModelUsage): Promise<EndPayload> {
  const read = (n: number): ModelDecision => ({
    calls: [{ toolName: "s.read", args: { n } }],
    usage,
  });
  const ledger = new Ledger(mkdtempSync(join(tmpdir(), "aqa-limit-")), "run-t");
  const deps: LoopDeps = {
    requestText: "do the thing",
    model: modelOf(
      { plan: { steps: ["a"], usage }, decisions: [1, 2, 3, 4, 5, 6].map(read) },
      provider,
    ),
    tools: new StubTools().add(
      { server: "s", name: "read", description: "", inputSchema: {}, policyClass: "read" },
      { ok: true, result: { v: 1 }, artefacts: [] },
    ),
    gate: new TableGate(),
    approver: new ScriptedApprover([], {
      decision: "approved",
      by: "tester",
      at: "2026-01-01T00:00:00Z",
    }),
    skill,
    ledger,
    config: { ...fixtureConfig, budgets: { steps: 50, tokens: 3000 }, policy: DEFAULT_POLICY },
    workspaceDir: mkdtempSync(join(tmpdir(), "aqa-limit-ws-")),
  };
  await runLoop(deps);
  const events = ledger.read();
  return events[events.length - 1]?.payload as EndPayload;
}

describe("the same work stops at the same place on either kind of provider", () => {
  // The plan call and two turns are 3 x 1,060 = 3,180 tokens, past a limit of 3,000.
  const SUMMARY = "token budget of 3000 exhausted (3180 used)";

  it("Anthropic, which reports cache reads and writes beside its input", async () => {
    const usage = {
      inputTokens: 100,
      outputTokens: 10,
      cacheReadTokens: 900,
      cacheCreationTokens: 50,
    };
    for (const provider of ["anthropic", undefined]) {
      const end = await stopOf(provider, usage);
      expect(end.status).toBe("budget");
      expect(end.summary).toBe(SUMMARY);
    }
  });

  it("the OpenAI wire format, which reports them inside it", async () => {
    const end = await stopOf("openai", {
      inputTokens: 1050,
      outputTokens: 10,
      cacheReadTokens: 900,
    });
    expect(end.status).toBe("budget");
    expect(end.summary).toBe(SUMMARY);
  });
});
