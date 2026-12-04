/**
 * Embedder plug-in for attestqa: Amazon Titan Text Embeddings v2 on Bedrock.
 *
 * An embedder does one thing: it turns text into vectors. Storing the vectors,
 * searching them and merging the result with keyword search are the core's
 * work (ADR-008 §9), so that a project that installs no embedder still has a
 * complete search, and so that no AWS code is in the core.
 *
 * ── The contract ──
 * The package exports `embedder` (the name a config uses) and
 * `createEmbedder(options)`. The object it returns states what the core must
 * record beside the vectors — provider, model, dimension, whether they are
 * normalised — because vectors from two models, or of two sizes, cannot be
 * compared, and a search over a file made by another embedder has to be
 * refused, not answered.
 *
 * It imports nothing from `attestqa`: the contract is the shape below, checked
 * by the loader at run time. The plug-in can therefore be built and published
 * before the release of the core that loads it.
 *
 * ── Authentication ──
 * The AWS credential chain, resolved inside the AWS SDK: environment
 * variables, a shared profile (`AWS_PROFILE`), the cache written by
 * `aws sso login`, or an instance or task role. No key is stored or read here.
 *
 * ── What it refuses ──
 * An empty text, and a text longer than Titan accepts. Neither is cut or
 * skipped without saying so: a passage that was cut would be searched as if it
 * were whole.
 */

/** The embedder name this package answers to. */
export const embedder = "bedrock";

/** Titan Text Embeddings v2. */
export const DEFAULT_MODEL = "amazon.titan-embed-text-v2:0";

/** The vector sizes Titan Text Embeddings v2 offers. */
export const DIMENSIONS = [256, 512, 1024] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export const DEFAULT_DIMENSION: Dimension = 1024;

/** Titan Text Embeddings v2 accepts at most this many characters in one text. */
export const MAX_TEXT_CHARS = 50_000;

/** Titan takes one text per request; this many requests are in flight at once. */
export const DEFAULT_CONCURRENCY = 4;

/** What the core records beside the vectors, and the one call it makes. */
export interface Embedder {
  /** The embedder name, as the config gives it: "bedrock". */
  provider: string;
  /** The Bedrock model id. */
  model: string;
  /** The length of every vector returned. */
  dimension: number;
  /** True: every vector has length 1, so a dot product is the cosine. */
  normalised: boolean;
  /** One vector for each text, in the same order. All of them, or an error. */
  embed(texts: readonly string[]): Promise<Float32Array[]>;
}

/** Sends one request body to a model and returns the response body, both as JSON text. */
export type Invoke = (modelId: string, body: string) => Promise<string>;

export interface EmbedderOptions {
  /** The Bedrock model id. Default: Titan Text Embeddings v2. */
  model?: string;
  /** 256, 512 or 1024. Default 1024. */
  dimension?: number;
  /** AWS region; when unset the AWS SDK resolves it from the environment or profile. */
  region?: string;
  /** Requests in flight at once. Default 4. */
  concurrency?: number;
  /** Injected for tests; the default calls Bedrock through the AWS SDK. */
  invoke?: Invoke;
  /** Passed to the AWS client as it is. For tests: an endpoint and fixed credentials. */
  clientConfig?: Record<string, unknown>;
}

/** An error whose message is written for the person running the command. */
export class EmbedderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmbedderError";
  }
}

interface RuntimeModule {
  BedrockRuntimeClient: new (config: Record<string, unknown>) => {
    send(command: unknown): Promise<{ body?: Uint8Array }>;
  };
  InvokeModelCommand: new (input: {
    modelId: string;
    contentType: string;
    accept: string;
    body: string;
  }) => unknown;
}

/** The AWS region, from the standard AWS variables. */
function regionFromEnv(): string | undefined {
  return process.env["AWS_REGION"] ?? process.env["AWS_DEFAULT_REGION"] ?? undefined;
}

/** The default `Invoke`: the AWS SDK, loaded on the first call and kept. */
function sdkInvoke(region: string | undefined, clientConfig: Record<string, unknown>): Invoke {
  let ready: Promise<{
    mod: RuntimeModule;
    client: InstanceType<RuntimeModule["BedrockRuntimeClient"]>;
  }>;
  return async (modelId, body) => {
    ready ??= (async () => {
      const mod = (await import("@aws-sdk/client-bedrock-runtime")) as unknown as RuntimeModule;
      const client = new mod.BedrockRuntimeClient({
        ...(region ? { region } : {}),
        ...clientConfig,
      });
      return { mod, client };
    })();
    const { mod, client } = await ready;
    const out = await client.send(
      new mod.InvokeModelCommand({
        modelId,
        contentType: "application/json",
        accept: "application/json",
        body,
      }),
    );
    return new TextDecoder().decode(out.body ?? new Uint8Array());
  };
}

/** What AWS said, with what to do about the two failures a first run usually meets. */
function explain(err: unknown, model: string): EmbedderError {
  const name = (err as { name?: string } | null)?.name ?? "";
  const said = (err as { message?: string } | null)?.message ?? String(err);
  if (name === "AccessDeniedException")
    return new EmbedderError(
      `Bedrock refused the call to ${model}: ${said}. Check that this AWS account has access to ` +
        `the model in this region (Bedrock console, Model access) and that the signed-in role ` +
        `may call bedrock:InvokeModel.`,
    );
  if (name === "CredentialsProviderError" || /could not load credentials/i.test(said))
    return new EmbedderError(
      `No AWS credentials were found for the call to ${model}: ${said}. Sign in first ` +
        `(for example: aws sso login) or set AWS_PROFILE.`,
    );
  return new EmbedderError(
    `Bedrock failed the call to ${model}: ${name ? `${name}: ` : ""}${said}`,
  );
}

/** The vector in a Titan response, checked: the right length, every value a finite number. */
function vectorFrom(responseBody: string, dimension: number, model: string): Float32Array {
  let parsed: unknown;
  try {
    parsed = JSON.parse(responseBody);
  } catch {
    throw new EmbedderError(`${model} returned a response that is not JSON`);
  }
  const values = (parsed as { embedding?: unknown } | null)?.embedding;
  if (!Array.isArray(values))
    throw new EmbedderError(`${model} returned a response with no "embedding" list`);
  if (values.length !== dimension)
    throw new EmbedderError(
      `${model} returned a vector of ${values.length} values where ${dimension} were asked for`,
    );
  const out = new Float32Array(dimension);
  for (let i = 0; i < dimension; i++) {
    const v = values[i];
    if (typeof v !== "number" || !Number.isFinite(v))
      throw new EmbedderError(`${model} returned a vector whose value ${i} is not a number`);
    out[i] = v;
  }
  return out;
}

/**
 * The embedder. Nothing is loaded and no call is made until `embed` is called,
 * so naming the plug-in in a config costs nothing on a run that never searches.
 */
export function createEmbedder(options: EmbedderOptions = {}): Embedder {
  const model = options.model ?? DEFAULT_MODEL;
  const dimension = options.dimension ?? DEFAULT_DIMENSION;
  if (!(DIMENSIONS as readonly number[]).includes(dimension))
    throw new EmbedderError(
      `The vector size must be one of ${DIMENSIONS.join(", ")}; ${String(dimension)} was given`,
    );
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  if (!Number.isInteger(concurrency) || concurrency < 1)
    throw new EmbedderError(`concurrency must be a whole number of 1 or more`);
  const invoke =
    options.invoke ?? sdkInvoke(options.region ?? regionFromEnv(), options.clientConfig ?? {});

  async function one(text: string): Promise<Float32Array> {
    const body = JSON.stringify({ inputText: text, dimensions: dimension, normalize: true });
    let response: string;
    try {
      response = await invoke(model, body);
    } catch (err) {
      throw err instanceof EmbedderError ? err : explain(err, model);
    }
    return vectorFrom(response, dimension, model);
  }

  return {
    provider: embedder,
    model,
    dimension,
    normalised: true,
    async embed(texts) {
      // Checked before the first request, so a bad text costs nothing.
      texts.forEach((t, i) => {
        if (typeof t !== "string" || !t.trim())
          throw new EmbedderError(`Text ${i + 1} of ${texts.length} is empty; nothing was sent`);
        if (t.length > MAX_TEXT_CHARS)
          throw new EmbedderError(
            `Text ${i + 1} of ${texts.length} has ${t.length} characters; ${model} accepts at ` +
              `most ${MAX_TEXT_CHARS}. Nothing was sent`,
          );
      });
      const out = new Array<Float32Array>(texts.length);
      let next = 0;
      let failed = false;
      const worker = async (): Promise<void> => {
        while (!failed) {
          const i = next++;
          if (i >= texts.length) return;
          try {
            out[i] = await one(texts[i]!);
          } catch (err) {
            failed = true;
            throw err;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, texts.length) }, worker));
      return out;
    },
  };
}
