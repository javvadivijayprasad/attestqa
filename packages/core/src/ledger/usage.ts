/**
 * What a provider's `inputTokens` means, where the two conventions differ.
 *
 * The ledger records usage as the provider reports it, and the providers do
 * not agree on one thing: whether the tokens read from the prompt cache are
 * part of `inputTokens`.
 *
 *   - Anthropic reports them apart: `inputTokens` is the input that was NOT
 *     read from cache, and `cacheReadTokens` is beside it.
 *   - The OpenAI wire format (`openai`, `azure-openai`, `local`, `gateway`,
 *     `vscode-copilot`: all one client) reports them inside: `inputTokens` is
 *     the whole prompt, and `cacheReadTokens` is the part of it that was cached.
 *
 * Read one way for both, a gpt-5.5 run with 484,128 input tokens of which
 * 404,224 were cached showed "46% of input" for 83%, and its cached tokens
 * would be priced twice: once as input and once as cache reads.
 *
 * The record is not changed, so ledgers already written read correctly: the
 * provider is on every inference event, and these two functions turn either
 * convention into the same two numbers.
 *
 * A provider this file does not name (one added by a `@attestqa/provider-*`
 * package) is read the Anthropic way, which is how `ModelUsage` was first
 * defined. Such a package reports `inputTokens` without the cache reads.
 */
interface Recorded {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
}

/** The providers whose `inputTokens` already holds the tokens read from cache. */
const CACHE_INSIDE_INPUT = new Set([
  "openai",
  "azure-openai",
  "local",
  "gateway",
  "vscode-copilot",
]);

/** True when this provider counts cache reads inside `inputTokens`. Absent: Anthropic. */
export function cacheInsideInput(provider: string | undefined): boolean {
  return provider !== undefined && CACHE_INSIDE_INPUT.has(provider);
}

/** The input of a turn with its cache reads: what "share of input read from cache" divides by. */
export function inputWithCacheReads(usage: Recorded, provider: string | undefined): number {
  const input = usage.inputTokens ?? 0;
  return cacheInsideInput(provider) ? input : input + (usage.cacheReadTokens ?? 0);
}

/** The input of a turn without its cache reads: what the full input price is charged on. */
export function inputWithoutCacheReads(usage: Recorded, provider: string | undefined): number {
  const input = usage.inputTokens ?? 0;
  return cacheInsideInput(provider) ? Math.max(0, input - (usage.cacheReadTokens ?? 0)) : input;
}

/**
 * What a turn counts against the run's token limit: the whole prompt and the answer.
 *
 * The whole prompt is the same number whichever way the provider reports it:
 * for the OpenAI wire format it is `inputTokens`; for Anthropic it is
 * `inputTokens` with the tokens read from cache and the tokens written to it,
 * which Anthropic reports beside. Until 3.1.5 the limit added `inputTokens` as
 * reported, so the same work counted between 1.6 and 3.7 times less on a
 * cached Anthropic run than on an OpenAI-format one (the seven recorded
 * October runs), and one limit meant two different things.
 */
export function tokensAgainstLimit(usage: Recorded, provider: string | undefined): number {
  const written = cacheInsideInput(provider) ? 0 : (usage.cacheCreationTokens ?? 0);
  return inputWithCacheReads(usage, provider) + written + (usage.outputTokens ?? 0);
}
