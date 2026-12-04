import { describe, it, expect } from "vitest";
import {
  createEmbedder,
  embedder,
  DEFAULT_MODEL,
  EmbedderError,
  MAX_TEXT_CHARS,
  type Invoke,
} from "../src/index.js";

/** A stand-in for Bedrock: the vector's first value is the text's length. */
function fake(dimension = 1024): { invoke: Invoke; bodies: Array<Record<string, unknown>> } {
  const bodies: Array<Record<string, unknown>> = [];
  const invoke: Invoke = async (_model, body) => {
    const sent = JSON.parse(body) as { inputText: string };
    bodies.push(sent);
    const embedding = new Array<number>(dimension).fill(0);
    embedding[0] = sent.inputText.length;
    return JSON.stringify({ embedding, inputTextTokenCount: 3 });
  };
  return { invoke, bodies };
}

describe("what the embedder says about itself", () => {
  it("answers to the name bedrock and defaults to Titan v2 at 1,024 values, normalised", () => {
    const e = createEmbedder({ invoke: fake().invoke });
    expect(embedder).toBe("bedrock");
    expect(e).toMatchObject({
      provider: "bedrock",
      model: DEFAULT_MODEL,
      dimension: 1024,
      normalised: true,
    });
  });

  it("refuses a vector size Titan does not offer", () => {
    expect(() => createEmbedder({ dimension: 768 })).toThrow(/256, 512, 1024/);
  });

  it("loads nothing and calls nothing until a text is embedded", () => {
    let calls = 0;
    createEmbedder({
      invoke: async () => {
        calls++;
        return "{}";
      },
    });
    expect(calls).toBe(0);
  });
});

describe("embed", () => {
  it("sends each text with the size asked for, and asks for normalised vectors", async () => {
    const { invoke, bodies } = fake(256);
    await createEmbedder({ invoke, dimension: 256 }).embed(["the phone number"]);
    expect(bodies).toEqual([{ inputText: "the phone number", dimensions: 256, normalize: true }]);
  });

  it("returns one vector per text, in the order given, whatever order the answers arrive in", async () => {
    const slowFirst: Invoke = async (_m, body) => {
      const { inputText } = JSON.parse(body) as { inputText: string };
      await new Promise((r) => setTimeout(r, inputText === "a" ? 30 : 1));
      const embedding = new Array<number>(256).fill(0);
      embedding[0] = inputText.length;
      return JSON.stringify({ embedding });
    };
    const out = await createEmbedder({ invoke: slowFirst, dimension: 256 }).embed([
      "a",
      "bb",
      "ccc",
    ]);
    expect(out.map((v) => v[0])).toEqual([1, 2, 3]);
    expect(out.every((v) => v instanceof Float32Array && v.length === 256)).toBe(true);
  });

  it("never has more requests in flight than the limit", async () => {
    let now = 0;
    let most = 0;
    const invoke: Invoke = async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return JSON.stringify({ embedding: new Array<number>(256).fill(0) });
    };
    await createEmbedder({ invoke, dimension: 256, concurrency: 2 }).embed(
      Array.from({ length: 9 }, (_, i) => `text ${i}`),
    );
    expect(most).toBe(2);
  });

  it("returns an empty list for no texts, without a call", async () => {
    const { invoke, bodies } = fake();
    expect(await createEmbedder({ invoke }).embed([])).toEqual([]);
    expect(bodies).toEqual([]);
  });
});

describe("what embed refuses", () => {
  it("an empty text, before anything is sent", async () => {
    const { invoke, bodies } = fake();
    await expect(createEmbedder({ invoke }).embed(["one", "  "])).rejects.toThrow(
      /Text 2 of 2 is empty; nothing was sent/,
    );
    expect(bodies).toEqual([]);
  });

  it("a text longer than Titan accepts, and does not cut it", async () => {
    const { invoke, bodies } = fake();
    await expect(
      createEmbedder({ invoke }).embed(["x".repeat(MAX_TEXT_CHARS + 1)]),
    ).rejects.toThrow(/50001 characters; .* accepts at most 50000/);
    expect(bodies).toEqual([]);
  });

  it("a vector of the wrong length", async () => {
    await expect(createEmbedder({ invoke: fake(512).invoke }).embed(["one"])).rejects.toThrow(
      /a vector of 512 values where 1024 were asked for/,
    );
  });

  it("a response without a vector, and one that is not JSON", async () => {
    await expect(createEmbedder({ invoke: async () => "{}" }).embed(["one"])).rejects.toThrow(
      /no "embedding" list/,
    );
    await expect(createEmbedder({ invoke: async () => "<html>" }).embed(["one"])).rejects.toThrow(
      /not JSON/,
    );
  });

  it("a vector holding something that is not a number", async () => {
    const invoke: Invoke = async () =>
      JSON.stringify({ embedding: [...new Array<number>(255).fill(0), null] });
    await expect(createEmbedder({ invoke, dimension: 256 }).embed(["one"])).rejects.toThrow(
      /value 255 is not a number/,
    );
  });
});

describe("a failed call", () => {
  const failing = (name: string, message: string): Invoke => {
    return async () => {
      throw Object.assign(new Error(message), { name });
    };
  };

  it("says how to get access when Bedrock denies the model", async () => {
    const e = createEmbedder({ invoke: failing("AccessDeniedException", "no access to model") });
    await expect(e.embed(["one"])).rejects.toThrow(/Model access.*bedrock:InvokeModel/s);
  });

  it("says to sign in when there are no credentials", async () => {
    const e = createEmbedder({
      invoke: failing("CredentialsProviderError", "Could not load credentials from any providers"),
    });
    await expect(e.embed(["one"])).rejects.toThrow(/aws sso login/);
  });

  it("passes any other failure on with its name, as an EmbedderError", async () => {
    const e = createEmbedder({ invoke: failing("ThrottlingException", "slow down") });
    await expect(e.embed(["one"])).rejects.toThrow(EmbedderError);
    await expect(e.embed(["one"])).rejects.toThrow(/ThrottlingException: slow down/);
  });

  it("stops sending after the first failure", async () => {
    let calls = 0;
    const invoke: Invoke = async () => {
      calls++;
      throw Object.assign(new Error("slow down"), { name: "ThrottlingException" });
    };
    await expect(
      createEmbedder({ invoke, concurrency: 1 }).embed(["a", "b", "c", "d"]),
    ).rejects.toThrow(/slow down/);
    expect(calls).toBe(1);
  });
});
