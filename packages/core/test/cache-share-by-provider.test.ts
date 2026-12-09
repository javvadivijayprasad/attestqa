import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { parseLedger } from "../src/ledger/ledger.js";
import { computeStats, renderMarkdown } from "../src/ledger/replay.js";
import {
  cacheInsideInput,
  inputWithCacheReads,
  inputWithoutCacheReads,
} from "../src/ledger/usage.js";
import { DEFAULT_PRICES, type PriceTable } from "../src/report/eval-prices.js";
import { runMetrics } from "../src/report/eval-runs.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * Anthropic reports the tokens read from cache beside the input; the OpenAI
 * wire format reports them inside it. The reports read both the Anthropic way.
 *
 * The finished run of 9 Dec 2026 (gpt-5.5, 484,128 input tokens, 404,224 of
 * them cached) was shown as "46% of input" for 83%. The two runs below are the
 * ones of that day whose ledgers are fixtures (names and paths replaced):
 *
 *   20261209T162454Z-a80349ee  gpt-4o   359,925 in, 309,632 cached: 86%
 *   20261209T165228Z-1becdb0b  gpt-5.5  660,982 in, 581,120 cached: 88%
 *
 * Read the old way they showed 46% and 47%, and a price for either model would
 * have charged the cached tokens twice.
 */
function ledger(run: string): AnyRunEvent[] {
  const gz = readFileSync(join(__dirname, "fixtures", "ledgers", `${run}.jsonl.gz`));
  return parseLedger(gunzipSync(gz).toString("utf8"), run);
}

// List prices in US dollars per million tokens, as read on 9 Dec 2026.
const PRICES: PriceTable = {
  asOf: "2026-12-09",
  source: "test",
  usdPerMillion: {
    "gpt-5.5": { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 0 },
    "gpt-4o": { input: 2.5, output: 10, cacheRead: 1.25, cacheWrite: 0 },
  },
};

const inference = (provider: string | undefined, model: string, usage: object): AnyRunEvent =>
  ({
    tool: "attestqa",
    runId: "r",
    eventId: 1,
    timestamp: 0,
    kind: "inference",
    payload: {
      model,
      ...(provider ? { provider } : {}),
      promptVersion: "p",
      toolName: null,
      args: null,
      usage,
    },
  }) as unknown as AnyRunEvent;

describe("the cache share of a run on an OpenAI-format provider", () => {
  it("20261209T162454Z-a80349ee (gpt-4o): 86% of input, and $0.57", () => {
    const events = ledger("20261209T162454Z-a80349ee");
    expect(computeStats(events).inputWithCacheReads).toBe(359_925);
    expect(renderMarkdown(events)).toContain("309632 read (86% of input)");
    // (50,293 x 2.50 + 309,632 x 1.25 + 5,955 x 10) / 1,000,000
    expect(runMetrics("r", events, { prices: PRICES }).costUsd).toBe(0.5723);
  });

  it("20261209T165228Z-1becdb0b (gpt-5.5): 88% of input, and $1.64", () => {
    const events = ledger("20261209T165228Z-1becdb0b");
    expect(computeStats(events).inputWithCacheReads).toBe(660_982);
    expect(renderMarkdown(events)).toContain("581120 read (88% of input)");
    // (79,862 x 5 + 581,120 x 0.50 + 31,612 x 30) / 1,000,000
    expect(runMetrics("r", events, { prices: PRICES }).costUsd).toBe(1.6382);
  });

  it("the tokens the report shows are still the ones the provider reported", () => {
    const m = runMetrics("r", ledger("20261209T165228Z-1becdb0b"), { prices: PRICES });
    expect(m.inputTokens).toBe(660_982);
    expect(m.cacheReadTokens).toBe(581_120);
  });
});

describe("a run on Anthropic reads as it always did", () => {
  const usage = { inputTokens: 100, outputTokens: 5, cacheReadTokens: 900 };

  it.each([["anthropic"], [undefined]])("provider %s: 90% of input", (provider) => {
    const events = [inference(provider, "claude-sonnet-4-6", usage)];
    expect(renderMarkdown(events)).toContain("900 read (90% of input)");
    // (100 x 3 + 900 x 0.30 + 5 x 15) / 1,000,000, rounded to four places
    expect(runMetrics("r", events, { prices: DEFAULT_PRICES }).costUsd).toBe(0.0006);
  });

  it("the same numbers from an OpenAI-format provider are a prompt of 100, not of 1,000", () => {
    expect(inputWithCacheReads(usage, "openai")).toBe(100);
    expect(inputWithCacheReads(usage, "anthropic")).toBe(1000);
  });
});

describe("which provider counts cache reads inside the input", () => {
  it.each(["openai", "azure-openai", "local", "gateway", "vscode-copilot"])("%s does", (p) => {
    expect(cacheInsideInput(p)).toBe(true);
    expect(inputWithoutCacheReads({ inputTokens: 1000, cacheReadTokens: 800 }, p)).toBe(200);
    expect(inputWithCacheReads({ inputTokens: 1000, cacheReadTokens: 800 }, p)).toBe(1000);
  });

  it.each(["anthropic", undefined, "bedrock"])("%s does not", (p) => {
    expect(cacheInsideInput(p)).toBe(false);
    expect(inputWithoutCacheReads({ inputTokens: 200, cacheReadTokens: 800 }, p)).toBe(200);
    expect(inputWithCacheReads({ inputTokens: 200, cacheReadTokens: 800 }, p)).toBe(1000);
  });

  it("a provider that reports no cache reads gives the input both ways", () => {
    expect(inputWithoutCacheReads({ inputTokens: 500 }, "openai")).toBe(500);
    expect(inputWithCacheReads({ inputTokens: 500 }, "anthropic")).toBe(500);
  });
});
