import { describe, expect, it } from "vitest";
import { AnthropicModel, type MessageRequest } from "../src/runtime/anthropic.js";
import { OpenAiCompatibleModel, type ChatRequest } from "../src/runtime/openai.js";
import { checkReply, parseReply, type Reply } from "../src/sme/check.js";

/** What the listed cases of 3.3.0 do not say: the text call, and the edges of A-04 to A-07. */

const REQUEST = { system: "Answer from the passages.", user: "Write to jane.doe@acme.example." };

describe("one question as text, with no tools (A-01)", () => {
  it("OpenAI: no tools in the body, scrubbed, text and tokens back", async () => {
    const sent: ChatRequest[] = [];
    const model = new OpenAiCompatibleModel({
      config: { provider: "openai", name: "gpt-5.5" },
      apiKey: "k",
      transport: async (_url, _headers, body) => {
        sent.push(body);
        return {
          status: 200,
          json: {
            choices: [{ message: { content: "the reply" } }],
            usage: { prompt_tokens: 12, completion_tokens: 3 },
          },
        };
      },
    });
    const got = await model.complete(REQUEST);
    expect(got.text).toBe("the reply");
    expect(got.usage).toMatchObject({ inputTokens: 12, outputTokens: 3 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("tools");
    expect(sent[0]?.messages).toEqual([
      { role: "system", content: REQUEST.system },
      { role: "user", content: "Write to [EMAIL]." },
    ]);
  });

  it("Anthropic: the same", async () => {
    const sent: MessageRequest[] = [];
    const model = new AnthropicModel({
      apiKey: "sk-ant-test",
      factory: async () => ({
        async create(body: MessageRequest) {
          sent.push(body);
          return {
            content: [{ type: "text", text: "the reply" }],
            usage: { input_tokens: 12, output_tokens: 3 },
          };
        },
      }),
    });
    const got = await model.complete(REQUEST);
    expect(got.text).toBe("the reply");
    expect(got.usage).toMatchObject({ inputTokens: 12, outputTokens: 3 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("tools");
    expect(sent[0]?.messages).toEqual([{ role: "user", content: "Write to [EMAIL]." }]);
  });
});

describe("the form of a reply (A-04)", () => {
  const form = { result: "answered", sentences: [{ text: "One.", citations: [] }] };

  it("a json fence around the object is taken off", () => {
    expect(parseReply("```json\n" + JSON.stringify(form) + "\n```")).toEqual(form);
  });

  it("not covered may leave the sentences out; answered may not", () => {
    expect(parseReply('{"result":"not_covered"}')).toEqual({
      result: "not_covered",
      sentences: [],
    });
    expect(parseReply('{"result":"answered"}')).toBeUndefined();
  });

  it("a sentence that is no text, or a citation without its quote, does not fit", () => {
    expect(parseReply('{"result":"answered","sentences":["One."]}')).toBeUndefined();
    expect(
      parseReply(
        '{"result":"answered","sentences":[{"text":"One.","citations":[{"passage":"a"}]}]}',
      ),
    ).toBeUndefined();
  });
});

describe("what a sentence states is in its quotes (A-07)", () => {
  const kept = (text: string, quote: string, step = false): boolean => {
    const reply: Reply = {
      result: "answered",
      sentences: [{ text, ...(step ? { step } : {}), citations: [{ passage: "p", quote }] }],
    };
    return checkReply(reply, new Map([["p", quote]])).sentences[0]?.kept ?? false;
  };

  it.each([
    ["The fee is 1000 euro.", "The fee is 1,000 euro.", true],
    ["The fee is 100 euro.", "The fee is 1,000 euro.", false],
    ["The session ends after 24h.", "The session ends after 24 hours.", true],
    ["There is a 45-day limit.", "There is a limit of 30 days.", false],
    ["The rate is 1.5 percent.", "The rate is 11.5 percent.", false],
    ["The rate is 5 percent.", "The rate is 1.5 percent.", false],
    ["The answer is E1042.", "The service answers with E1043.", false],
    ["The answer is NOT_FOUND.", "The service answers NOT_FOUND.", true],
    ["The message is “Choose a later date”.", 'It shows "Choose a later date".', true],
    ["The message is 'Choose a later day'.", 'It shows "Choose a later date".', false],
    ["The policy's holder can cancel.", "The holder can cancel the policy.", true],
  ])("%s / %s: %s", (text, quote, want) => {
    expect(kept(text, quote)).toBe(want);
  });

  it("a step's own number is its place, not a claim; another number in it is one", () => {
    expect(kept("3. Press Save.", "Press Save to keep it.", true)).toBe(true);
    expect(kept("3. Wait 5 minutes.", "Wait 10 minutes and go on.", true)).toBe(false);
  });
});

describe("the documents disagree (A-10)", () => {
  it("only when sentences from two passages are left", () => {
    const at = (passage: string, quote: string): Reply["sentences"][number] => ({
      text: quote,
      citations: [{ passage, quote }],
    });
    const sent = new Map([
      ["a", "Cancel within 30 days."],
      ["b", "Cancel within 14 days."],
    ]);
    const two = [at("a", "Cancel within 30 days."), at("b", "Cancel within 14 days.")];
    expect(checkReply({ result: "disagree", sentences: two }, sent).result).toBe("disagree");
    const wrong = [two[0]!, at("b", "Cancel within 15 days.")];
    expect(checkReply({ result: "disagree", sentences: wrong }, sent).result).toBe("answered");
  });
});
