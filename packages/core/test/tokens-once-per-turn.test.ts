import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { parseLedger } from "../src/ledger/ledger.js";
import { computeStats } from "../src/ledger/replay.js";
import { runMetrics } from "../src/report/eval-runs.js";
import { DEFAULT_PRICES } from "../src/report/eval-prices.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * A model turn that proposes several tool calls writes one `inference` event
 * per call, and each carries the usage of the whole turn. The totals added
 * every event, so such a turn was counted once per call.
 *
 * Run 20261209T165228Z-1becdb0b (gpt-5.5, 9 Dec 2026): 29 model turns, 48
 * inference events. Reported 1,125,847 input tokens; the model was sent
 * 660,982. Run 20261209T162454Z-a80349ee (gpt-4o): 18 turns, 27 events,
 * reported 545,850 for 359,925. The run's own budget was never wrong: the loop
 * adds each turn once.
 *
 * Both ledgers are read here as recorded (names and paths replaced).
 */
function ledger(run: string): AnyRunEvent[] {
  const gz = readFileSync(join(__dirname, "fixtures", "ledgers", `${run}.jsonl.gz`));
  return parseLedger(gunzipSync(gz).toString("utf8"), run);
}

const RUNS = [
  {
    run: "20261209T165228Z-1becdb0b",
    turns: 29,
    events: 48,
    input: 660_982,
    cached: 581_120,
    output: 31_612,
  },
  {
    run: "20261209T162454Z-a80349ee",
    turns: 18,
    events: 27,
    input: 359_925,
    cached: 309_632,
    output: 5_955,
  },
];

describe("a turn's tokens are counted once, however many calls it proposed", () => {
  for (const r of RUNS) {
    it(`${r.run}: ${r.events} inference events, ${r.turns} turns`, () => {
      const events = ledger(r.run);
      expect(events.filter((e) => e.kind === "context")).toHaveLength(r.turns);

      const stats = computeStats(events);
      // Every proposed call is still an inference event of the record.
      expect(stats.inferences).toBe(r.events);
      expect(stats.inputTokens).toBe(r.input);
      expect(stats.cacheReadTokens).toBe(r.cached);
      expect(stats.outputTokens).toBe(r.output);

      const m = runMetrics(r.run, events, { prices: DEFAULT_PRICES });
      expect(m.inputTokens).toBe(r.input);
      expect(m.cacheReadTokens).toBe(r.cached);
      expect(m.outputTokens).toBe(r.output);
    });
  }

  const event = (eventId: number, kind: string, payload: unknown): AnyRunEvent =>
    ({
      tool: "attestqa",
      runId: "r",
      eventId,
      timestamp: eventId,
      kind,
      payload,
    }) as unknown as AnyRunEvent;
  const inference = (eventId: number, toolName: string | null): AnyRunEvent =>
    event(eventId, "inference", {
      model: "m",
      promptVersion: "p",
      toolName,
      args: toolName ? {} : null,
      usage: { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 800 },
    });

  it("two calls in one turn and one in the next are two turns", () => {
    const s = computeStats([
      event(1, "context", {}),
      inference(2, "fs.read_file"),
      event(3, "policy", { toolName: "fs.read_file", decision: "execute" }),
      inference(4, "fs.list_dir"),
      event(5, "context", {}),
      inference(6, null),
    ]);
    expect(s.inferences).toBe(3);
    expect(s.inputTokens).toBe(2000);
    expect(s.outputTokens).toBe(20);
    expect(s.cacheReadTokens).toBe(1600);
  });

  it("a ledger that records no context event counts every inference, as before", () => {
    const s = computeStats([inference(1, "fs.read_file"), inference(2, "fs.list_dir")]);
    expect(s.inputTokens).toBe(2000);
  });
});
