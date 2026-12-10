/**
 * What a model costs, with the date the figures were read (ADR-008 §7).
 *
 * The ledger records tokens, never money: a price is a fact about a vendor on
 * a day, not about a run. The evaluation needs money to compare arms, so the
 * table is here, dated, and replaceable from a file (`aqa eval --prices`).
 *
 * A model that is not in the table has NO cost in the report — a blank, and a
 * note naming the model. It is never priced as some other model: the papers'
 * script (`research/tools/cost.py`) falls back to one model's price, which is
 * right for a corpus recorded on that model and wrong for anything else.
 */
export interface ModelPrice {
  /** US dollars per million tokens. */
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface PriceTable {
  /** The day the prices were read, ISO date. */
  asOf: string;
  /** Where they were read. */
  source: string;
  usdPerMillion: Record<string, ModelPrice>;
}

/**
 * The list prices of the models the project has run and checked: the model of
 * the October evaluation, and the two OpenAI models of the end-to-end tests.
 *
 * `asOf` is the day the newest figure was read. OpenAI charges nothing extra
 * to write its cache and reports no cache-write tokens, so that price is 0.
 * A gpt-5.5 request of more than 272,000 input tokens is charged at a higher
 * rate, which the table does not have: a run with such a request costs more
 * than the report says.
 */
export const DEFAULT_PRICES: PriceTable = {
  asOf: "2026-12-10",
  source:
    "claude-sonnet-4-6: research/tools/cost.py, read 2026-10-31; " +
    "gpt-5.5 and gpt-4o: developers.openai.com/api/docs/pricing (standard), read 2026-12-10",
  usdPerMillion: {
    "claude-sonnet-4-6": { input: 3.0, output: 15.0, cacheRead: 0.3, cacheWrite: 3.75 },
    "gpt-5.5": { input: 5.0, output: 30.0, cacheRead: 0.5, cacheWrite: 0 },
    "gpt-4o": { input: 2.5, output: 10.0, cacheRead: 1.25, cacheWrite: 0 },
  },
};

export class PriceError extends Error {
  override name = "PriceError";
}

/** A price table from its parsed file, or a `PriceError` saying what is wrong. */
export function parsePrices(raw: unknown, source = "<prices>"): PriceTable {
  const o = raw as Record<string, unknown> | null;
  if (typeof o !== "object" || o === null || Array.isArray(o))
    throw new PriceError(`${source}: top level must be a mapping`);
  const asOf = o["asOf"];
  if (typeof asOf !== "string" || !/^\d{4}-\d\d-\d\d$/.test(asOf))
    throw new PriceError(`${source}: "asOf" must be the date the prices were read, as YYYY-MM-DD`);
  const models = o["usdPerMillion"];
  if (typeof models !== "object" || models === null || Array.isArray(models))
    throw new PriceError(`${source}: "usdPerMillion" must map a model name to its prices`);
  const usdPerMillion: Record<string, ModelPrice> = {};
  for (const [model, p] of Object.entries(models as Record<string, unknown>)) {
    const r = p as Record<string, unknown> | null;
    const num = (k: string, required: boolean): number => {
      const v = r?.[k];
      if (v === undefined && !required) return 0;
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0)
        throw new PriceError(`${source}: usdPerMillion.${model}.${k} must be a number, 0 or more`);
      return v;
    };
    usdPerMillion[model] = {
      input: num("input", true),
      output: num("output", true),
      cacheRead: num("cacheRead", false),
      cacheWrite: num("cacheWrite", false),
    };
  }
  return {
    asOf,
    source: typeof o["source"] === "string" && o["source"].trim() ? o["source"].trim() : source,
    usdPerMillion,
  };
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

/**
 * The cost of a run's tokens on its model, or null when the table has no price for it.
 *
 * `inputTokens` here is the input WITHOUT its cache reads: the caller takes
 * them out for a provider that counts them inside (`ledger/usage.ts`), or they
 * would be charged twice.
 */
export function costUsd(model: string | null, u: Usage, prices: PriceTable): number | null {
  const p = model ? prices.usdPerMillion[model] : undefined;
  if (!p) return null;
  return (
    (u.inputTokens * p.input +
      u.outputTokens * p.output +
      u.cacheReadTokens * p.cacheRead +
      u.cacheCreationTokens * p.cacheWrite) /
    1e6
  );
}
