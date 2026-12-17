/**
 * What a model provider's failure was, read from its error text, and what a
 * person is told about the kinds that mean the same wherever they happen. Used
 * by the page for a run that ended in an error (`serve/plain.ts`) and by a
 * question put to the documents (`sme/answer.ts`), so both say one thing.
 */
export type ProviderFailure = "key" | "model" | "quota" | "declined" | "network";

export function providerFailure(text: string): ProviderFailure | undefined {
  if (
    /\b401\b|\b403\b|invalid_api_key|incorrect api key|expired|unauthori[sz]ed|authentication/i.test(
      text,
    )
  )
    return "key";
  if (/model_not_found|model.{0,40}(not found|does not exist|not exist)|unknown model/i.test(text))
    return "model";
  if (/\b429\b|quota|rate.?limit|billing/i.test(text)) return "quota";
  // 20261210T154102Z-87040179 (SCRUM-46): "openai gpt-5.5: Your request was
  // flagged by our safety system." after the design was approved; the same
  // story ran through when it was started again four minutes later.
  if (
    /flagged by (our|the) safety system|content[ _](management )?policy|content[ _]filter|safety (system|filter)/i.test(
      text,
    )
  )
    return "declined";
  if (
    /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNRESET|fetch failed|could not be reached|network/i.test(
      text,
    )
  )
    return "network";
  return undefined;
}

export const KEY_REFUSED =
  "The model provider refused the key. Put a working key in the project's .env file " +
  "(never in the config file).";
export const MODEL_UNKNOWN =
  "The model name is not one this key can use. On the Set up screen change the model " +
  'name, press "Test the key", then Save.';
export const QUOTA_REACHED =
  "The model provider turned the request away for quota or rate. Check the account's " +
  "billing and limits, and wait a few minutes.";
