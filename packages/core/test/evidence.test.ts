import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandRunner } from "../src/mcp/adapters/process.js";
import { PwTools } from "../src/mcp/adapters/pw.js";
import { reportRoot, startEvidence, type EvidenceServing } from "../src/serve/evidence.js";
import { startServer } from "../src/serve/server.js";
import { ENDED, project, RUNNING } from "./serve-fixture.js";

/**
 * Evidence of a test run (3.1.0): Playwright's HTML report is written into the
 * run's own folder, and the page opens it from a second local address.
 */
describe("pw.run_tests writes Playwright's report into the run's folder", () => {
  const SUITE = JSON.stringify({
    stats: { expected: 1, unexpected: 1, skipped: 0 },
    suites: [
      {
        file: "cart.spec.ts",
        specs: [
          {
            title: "the cart is emptied by Remove",
            ok: false,
            tests: [
              {
                status: "unexpected",
                results: [
                  {
                    status: "failed",
                    error: { message: "Error: expected 0" },
                    attachments: [
                      { name: "screenshot", path: "/w/test-results/a/test-failed-1.png" },
                      { name: "video", path: "/w/test-results/a/video.webm" },
                      { name: "trace", path: "/w/test-results/a/trace.zip" },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });

  function runner(write?: string) {
    const seen: Array<{ args: string[]; env?: Record<string, string> }> = [];
    const fn: CommandRunner = async (_command, args, opts) => {
      seen.push({ args, ...(opts.env ? { env: opts.env } : {}) });
      if (write) {
        mkdirSync(write, { recursive: true });
        writeFileSync(join(write, "index.html"), "<html>report</html>");
      }
      return { code: 1, stdout: SUITE, stderr: "" };
    };
    return { fn, seen };
  }

  it("without an evidence folder it runs as it always did", async () => {
    const r = runner();
    const out = await new PwTools(mkdtempSync(join(tmpdir(), "aqa-ev-")), { runner: r.fn }).call(
      "pw",
      "run_tests",
      {},
    );
    expect(r.seen[0]?.args).toEqual(["playwright", "test", "--reporter=json"]);
    expect(r.seen[0]?.env).toBeUndefined();
    expect((out.result as { report?: string }).report).toBeUndefined();
  });

  it("with one: the HTML reporter is added, told where to write and never to open a browser", async () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-ev-"));
    const evidenceDir = join(ws, ".aqa", "runs", "r1", "evidence");
    const r = runner(join(evidenceDir, "report"));
    const out = await new PwTools(ws, { runner: r.fn, evidenceDir }).call("pw", "run_tests", {});
    expect(r.seen[0]?.args).toEqual(["playwright", "test", "--reporter=json,html"]);
    expect(r.seen[0]?.env).toEqual({
      PLAYWRIGHT_HTML_OPEN: "never",
      PW_TEST_HTML_REPORT_OPEN: "never",
      PLAYWRIGHT_HTML_OUTPUT_DIR: join(evidenceDir, "report"),
      PLAYWRIGHT_HTML_REPORT: join(evidenceDir, "report"),
    });
    const s = out.result as {
      report?: string;
      failed: number;
      failures: Array<{ video?: string }>;
    };
    expect(s.failed).toBe(1);
    expect(s.report).toBe(join(evidenceDir, "report", "index.html"));
    expect(s.failures[0]?.video).toBe("/w/test-results/a/video.webm");
  });

  it("a report an earlier call left is not said to be this call's", async () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-ev-"));
    const evidenceDir = join(ws, ".aqa", "runs", "r1", "evidence");
    mkdirSync(join(evidenceDir, "report"), { recursive: true });
    writeFileSync(join(evidenceDir, "report", "index.html"), "old");
    const { utimesSync } = await import("node:fs");
    const hourAgo = new Date(Date.now() - 3_600_000);
    utimesSync(join(evidenceDir, "report", "index.html"), hourAgo, hourAgo);
    const out = await new PwTools(ws, { runner: runner().fn, evidenceDir }).call(
      "pw",
      "run_tests",
      {},
    );
    expect((out.result as { report?: string }).report).toBeUndefined();
  });
});

describe("the report is served from a second local address", () => {
  let root: string;
  let ev: EvidenceServing;
  const RUN = "20261207T101500Z-abcdef12";

  const get = (
    path: string,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; type: string; body: string; headers: Record<string, unknown> }> =>
    new Promise((ok, fail) => {
      const req = request(
        { host: "127.0.0.1", port: ev.port, path, method: "GET", headers },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () =>
            ok({
              status: res.statusCode ?? 0,
              type: String(res.headers["content-type"] ?? ""),
              body: Buffer.concat(chunks).toString("utf8"),
              headers: res.headers,
            }),
          );
        },
      );
      req.on("error", fail);
      req.end();
    });

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "aqa-evs-"));
    const report = reportRoot(root, RUN);
    mkdirSync(join(report, "data"), { recursive: true });
    writeFileSync(join(report, "index.html"), "<html>the report</html>");
    writeFileSync(join(report, "data", "shot.png"), "PNGDATA");
    writeFileSync(join(report, "data", "video.webm"), "0123456789");
    // Beside the report, in the same run: must not be reachable.
    writeFileSync(join(root, "runs", RUN, "events.jsonl"), '{"secret":true}\n');
    ev = await startEvidence(root, "tok");
  });
  afterEach(async () => {
    await ev.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("serves the report's own files, with their types, and a part of a video", async () => {
    expect(ev.report(RUN)).toBe(`http://127.0.0.1:${ev.port}/tok/${RUN}/index.html`);
    expect(ev.report("20261207T101500Z-00000000")).toBeUndefined();
    const page = await get(`/tok/${RUN}/index.html`);
    expect(page).toMatchObject({ status: 200, type: "text/html; charset=utf-8" });
    expect(page.body).toBe("<html>the report</html>");
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    // No header lets another site read it.
    expect(page.headers["access-control-allow-origin"]).toBeUndefined();
    expect((await get(`/tok/${RUN}/`)).body).toBe("<html>the report</html>");
    expect(await get(`/tok/${RUN}/data/shot.png`)).toMatchObject({
      status: 200,
      type: "image/png",
    });
    const part = await get(`/tok/${RUN}/data/video.webm`, { range: "bytes=2-5" });
    expect(part).toMatchObject({ status: 206, body: "2345" });
    expect(part.headers["content-range"]).toBe("bytes 2-5/10");
  });

  it("serves nothing else: not without the token, not outside the report, not to another host name", async () => {
    for (const path of [
      `/${RUN}/index.html`,
      `/wrong/${RUN}/index.html`,
      `/tok/${RUN}/../events.jsonl`,
      `/tok/${RUN}/..%2F..%2Fevents.jsonl`,
      `/tok/${RUN}/%2e%2e/%2e%2e/events.jsonl`,
      `/tok/${RUN}/..%5C..%5Cevents.jsonl`,
      `/tok/..%2F${RUN}/index.html`,
      `/tok/${RUN}/missing.html`,
      `/tok/nosuchrun/index.html`,
    ]) {
      const r = await get(path);
      expect([path, r.status]).toEqual([path, 404]);
      expect(r.body).not.toContain("secret");
    }
    expect((await get(`/tok/${RUN}/index.html`, { host: "evil.example" })).status).toBe(403);
  });
});

describe("a run's view names its report when it has one", () => {
  it("gives the address on the second port, and nothing for a run without a report", async () => {
    const ctx = project();
    const report = reportRoot(ctx.ledgerRoot, ENDED);
    mkdirSync(report, { recursive: true });
    writeFileSync(join(report, "index.html"), "<html>the report</html>");
    const serving = await startServer({ ctx, version: "9.9.9", port: 0 });
    try {
      const view = async (run: string): Promise<{ report?: string }> =>
        (await (
          await fetch(`${serving.url}api/runs/${run}`, {
            headers: { "x-aqa-token": serving.token },
          })
        ).json()) as { report?: string };
      const withReport = await view(ENDED);
      expect(withReport.report).toMatch(
        new RegExp(
          `^http://127\\.0\\.0\\.1:${serving.evidencePort}/[\\w-]+/${ENDED}/index\\.html$`,
        ),
      );
      expect(serving.evidencePort).not.toBe(serving.port);
      expect(await (await fetch(withReport.report as string)).text()).toBe(
        "<html>the report</html>",
      );
      expect((await view(RUNNING)).report).toBeUndefined();
      // The page's own address does not serve the report.
      expect((await fetch(`${serving.url}${ENDED}/index.html`)).status).toBe(404);
    } finally {
      await serving.close();
    }
  });
});
