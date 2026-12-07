/**
 * Playwright's HTML report of a run, served for a person to open.
 *
 * It is served from a second local address, not from the page's own. The
 * report is a web page with scripts of its own (and the trace viewer registers
 * a service worker); served beside the page it would share the page's origin,
 * and a script in it could call the page's API. From another port it is another
 * origin: it can read its own files and nothing else.
 *
 * Only files under `<ledger>/runs/<run>/evidence/report/` are served, only to
 * this computer, and only at an address that carries a token of its own, given
 * to the page with the run. Nothing here writes.
 */
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, realpathSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve, sep } from "node:path";
import { runDir } from "../ledger/ledger.js";
import { EVIDENCE_DIR, REPORT_DIR } from "../mcp/adapters/pw.js";
import { isSafeId } from "./api.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webm": "video/webm",
  ".mp4": "video/mp4",
  ".zip": "application/zip",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

export interface EvidenceServing {
  port: number;
  /** The address of a run's report, when the run has one. */
  report: (runId: string) => string | undefined;
  close: () => Promise<void>;
  server: Server;
}

/** The folder a run's report is in. */
export const reportRoot = (ledgerRoot: string, runId: string): string =>
  join(runDir(ledgerRoot, runId), EVIDENCE_DIR, REPORT_DIR);

export async function startEvidence(
  ledgerRoot: string,
  token: string = randomBytes(18).toString("base64url"),
): Promise<EvidenceServing> {
  let port = 0;
  const server = createServer((req, res) => {
    const refuse = (status: number): void => {
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
      res.end(status === 404 ? "not found" : "not allowed");
    };
    try {
      const own = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!own.includes(req.headers.host ?? "")) return refuse(403);
      if (req.method !== "GET" && req.method !== "HEAD") return refuse(405);
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
      const parts = url.pathname.split("/").slice(1).map(decodeURIComponent);
      const [given, runId, ...rest] = parts;
      if (given !== token || !runId || !isSafeId(runId)) return refuse(404);
      if (rest.some((p) => p === ".." || p.includes("\\") || p.includes("\0"))) return refuse(404);
      const root = reportRoot(ledgerRoot, runId);
      if (!existsSync(root)) return refuse(404);
      let file = resolve(root, ...rest);
      if (file !== root && !file.startsWith(root + sep)) return refuse(404);
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (!existsSync(file)) return refuse(404);
      // A link inside the report folder must not lead out of it.
      const real = realpathSync(file);
      const realRoot = realpathSync(root);
      if (!real.startsWith(realRoot + sep)) return refuse(404);
      const size = statSync(real).size;
      const headers: Record<string, string> = {
        "content-type": TYPES[extname(real).toLowerCase()] ?? "application/octet-stream",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cross-origin-resource-policy": "same-origin",
        "accept-ranges": "bytes",
      };
      // A video is asked for in ranges.
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
      let start = 0;
      let end = size - 1;
      let status = 200;
      if (range && size > 0 && (range[1] !== "" || range[2] !== "")) {
        if (range[1] === "") start = Math.max(0, size - Number(range[2]));
        else {
          start = Number(range[1]);
          if (range[2] !== "") end = Math.min(end, Number(range[2]));
        }
        if (start > end || start >= size) {
          res.writeHead(416, { "content-range": `bytes */${size}` });
          res.end();
          return;
        }
        status = 206;
        headers["content-range"] = `bytes ${start}-${end}/${size}`;
      }
      headers["content-length"] = String(size === 0 ? 0 : end - start + 1);
      res.writeHead(status, headers);
      if (req.method === "HEAD" || size === 0) {
        res.end();
        return;
      }
      createReadStream(real, { start, end })
        .on("error", () => res.destroy())
        .pipe(res);
    } catch {
      if (!res.headersSent) refuse(404);
      else res.end();
    }
  });
  port = await new Promise<number>((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => ok((server.address() as AddressInfo).port));
  });
  return {
    port,
    server,
    report: (runId) =>
      isSafeId(runId) && existsSync(join(reportRoot(ledgerRoot, runId), "index.html"))
        ? `http://127.0.0.1:${port}/${token}/${runId}/index.html`
        : undefined,
    close: () =>
      new Promise((ok) => {
        server.close(() => ok());
        server.closeAllConnections?.();
      }),
  };
}
