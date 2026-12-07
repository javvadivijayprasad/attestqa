import { describe, it, expect } from "vitest";
import { createServer } from "node:http2";
import type { AddressInfo } from "node:net";
import { createEmbedder, DEFAULT_MODEL } from "../src/index.js";

/**
 * The real AWS SDK, offline.
 *
 * The other tests inject a stand-in for Bedrock, so the SDK's own code — the
 * request to `/model/<id>/invoke`, SigV4 signing, reading the response body —
 * never runs in them (the SDK speaks HTTP/2 to Bedrock, so the server here
 * does too). This test points the real `@aws-sdk/client-bedrock-runtime`
 * at a server on localhost with throwaway credentials: the SDK signs with them
 * (no network, nothing is checked), the request arrives here, and a canned
 * Titan response goes back through `embed`. What it cannot show is that Bedrock
 * itself accepts the request; that needs an AWS account with access to the
 * model, and is the manual check in the README.
 */
interface Seen {
  method?: string;
  url?: string;
  authorization?: string;
  body: unknown;
}

async function startServer(dimension: number): Promise<{
  endpoint: string;
  seen: Seen[];
  close: () => Promise<void>;
}> {
  const seen: Seen[] = [];
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => {
      seen.push({
        method: String(req.headers[":method"] ?? ""),
        url: String(req.headers[":path"] ?? ""),
        ...(req.headers["authorization"]
          ? { authorization: String(req.headers["authorization"]) }
          : {}),
        body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      });
      const embedding = new Array<number>(dimension).fill(0);
      embedding[0] = 0.6;
      embedding[1] = 0.8;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ embedding, inputTextTokenCount: 4 }));
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    seen,
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

describe("@attestqa/embedder-bedrock over the real AWS SDK (localhost)", () => {
  it("signs the request, sends Titan's body to the model's invoke path and reads the vector", async () => {
    const server = await startServer(512);
    try {
      const e = createEmbedder({
        dimension: 512,
        region: "us-east-1",
        clientConfig: {
          endpoint: server.endpoint,
          // AWS's documented example credentials: they sign offline and open nothing.
          credentials: {
            accessKeyId: "AKIAIOSFODNN7EXAMPLE",
            secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
          },
        },
      });
      const [vector] = await e.embed(["the allowed length of the phone number"]);

      expect(vector).toBeInstanceOf(Float32Array);
      expect(vector!.length).toBe(512);
      expect(vector![0]).toBeCloseTo(0.6);
      expect(vector![1]).toBeCloseTo(0.8);

      expect(server.seen).toHaveLength(1);
      const request = server.seen[0]!;
      expect(request.method).toBe("POST");
      expect(decodeURIComponent(request.url ?? "")).toBe(`/model/${DEFAULT_MODEL}/invoke`);
      expect(request.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\//);
      expect(request.body).toEqual({
        inputText: "the allowed length of the phone number",
        dimensions: 512,
        normalize: true,
      });
    } finally {
      await server.close();
    }
  }, 30_000);
});
