/**
 * `aqa serve`: the local web page for a project.
 *
 * ── What it is ──
 * A small HTTP server on this machine, for the person at this machine. It
 * shows what the run ledgers hold, answers approvals by writing the same file
 * `--approval file` waits on, and starts a run as a separate `aqa run` process.
 * It is not part of the pipeline: no rule, gate or verifier knows it exists,
 * and a run started here is the run the terminal would have started.
 *
 * ── What keeps it local ──
 *  - it listens on 127.0.0.1 only, never on a network address;
 *  - a request whose Host header is not this server's own address is refused,
 *    so a web page that points a name of its own at 127.0.0.1 gets nothing;
 *  - every /api request must carry a token that only the page this server
 *    served holds, and a write must also come from this server's own origin,
 *    so another site open in the same browser can neither read nor write;
 *  - the page runs one script, named by a nonce, and loads nothing from
 *    anywhere.
 *
 * Credentials are never shown here: a started run reads `.env` itself, as it
 * does from the terminal. The set-up screen writes what a person types into
 * `.env` and can test a connection with it (src/setup/web.ts); no response of
 * this server carries a value read from that file.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { TEST_TYPES } from "../design/test-design.js";
import { renderEvalHtml } from "../report/eval-html.js";
import type { EvalResult } from "../report/eval.js";
import {
  approvalsBoard,
  coverageView,
  decide,
  checkAdded,
  KIND_MEANINGS,
  evalView,
  isSafeId,
  KINDS_LATER,
  listRuns,
  memoryView,
  pendingApprovals,
  runEvent,
  runView,
  settingsChange,
  settingsSave,
  settingsView,
  usualRun,
  type ServeContext,
} from "./api.js";
import { storyPreview, type JsonFetcher } from "./story.js";
import { startEvidence } from "./evidence.js";
import { documentsBuild, documentsPaths, documentsSearch, documentsView } from "./documents.js";
import { smeAsk, smeQuestion, smeQuestions, smeView, type SmeSetup } from "./sme.js";
import { renderPage } from "./page.js";
import {
  readValues,
  saveSetup,
  SetupError,
  setupState,
  testConnection,
  type Fetcher,
} from "../setup/web.js";
import { configWithSetup, currentSetup } from "../setup/existing.js";

/** Servers a run can be given on top of its default set, by name. */
export const EXTRA_SERVERS = ["docs", "memory", "synthdata", "tcg"] as const;

export interface LaunchRequest {
  request: string;
  kinds?: string[];
  extraServers?: string[];
  approvalTimeoutSeconds?: number;
}

export interface Launch {
  launchId: string;
  request: string;
  startedAt: string;
  /** Known once the run has printed it. */
  runId?: string;
  state: "running" | "exited";
  exitCode?: number | null;
  /** The last lines the run printed, as the terminal would show them. */
  lines: string[];
}

/** Starts `aqa run` with these arguments; the tests put a stub here. */
export type Spawner = (args: string[]) => ChildProcess;

export interface ServeOptions {
  ctx: ServeContext;
  version: string;
  /** 0 lets the system pick. */
  port: number;
  /** With a busy port: try the next ones instead of failing. */
  searchPorts?: boolean;
  /** The `--env` value a started run is given, unchanged. */
  envFile?: string;
  /** How to start a node process running this CLI: `[execPath, ...args before "run"]`. */
  cli?: { command: string; args: string[] };
  spawner?: Spawner;
  /** What the set-up screen's connection tests call; the tests put a stub here. */
  fetcher?: Fetcher;
  /** Answers a question put to the documents; the tests put a stand-in here. */
  askModel?: SmeSetup["model"];
  /** What the story preview calls; the tests put a stub here. */
  storyFetcher?: JsonFetcher;
  token?: string;
  now?: () => Date;
}

export interface Serving {
  url: string;
  port: number;
  token: string;
  server: Server;
  /** The second local address, which serves a run's Playwright report and nothing else. */
  evidencePort: number;
  launches: () => Launch[];
  close: () => Promise<void>;
}

const MAX_BODY = 256 * 1024;
const MAX_LINES = 400;
const RUN_ID = /aqa run (\d{8}T\d{6}Z-[0-9a-f]{8})/;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The input the message is about, when the page can point at it. */
    readonly field?: string,
  ) {
    super(message);
  }
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? ""))
    throw new HttpError(415, "send JSON");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = chunk as Buffer;
    size += b.length;
    if (size > MAX_BODY) throw new HttpError(413, "the request is too large");
    chunks.push(b);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "the request is not JSON");
  }
}

/** The arguments of the `aqa run` a launch request becomes, or why it cannot be one. */
export function runArgs(
  opts: Pick<ServeOptions, "ctx" | "envFile">,
  wanted: unknown,
): { ok: true; args: string[]; request: string } | { ok: false; message: string } {
  if (!wanted || typeof wanted !== "object") return { ok: false, message: "no request given" };
  const w = wanted as Record<string, unknown>;
  const request = typeof w["request"] === "string" ? w["request"].trim() : "";
  if (!request) return { ok: false, message: "say what to test, naming the story" };
  if (request.length > 500)
    return { ok: false, message: "the request is too long (500 characters)" };
  // The request is one argument of the command; it must not read as a flag.
  if (request.startsWith("-"))
    return { ok: false, message: "the request cannot start with a dash" };
  const args = [
    "run",
    request,
    "--config",
    opts.ctx.configFile,
    "--workspace",
    opts.ctx.workspace,
    "--ledger",
    opts.ctx.ledgerRoot,
    "--approval",
    "file",
  ];
  if (opts.envFile) args.push("--env", opts.envFile);
  else {
    // A run reads `.env` from where it was started. When the page serves a
    // project in another folder, that is not where the set-up screen wrote it.
    const own = join(opts.ctx.workspace, ".env");
    if (resolve(".env") !== resolve(own) && existsSync(own)) args.push("--env", own);
  }
  const timeout = w["approvalTimeoutSeconds"];
  if (timeout !== undefined) {
    if (
      typeof timeout !== "number" ||
      !Number.isInteger(timeout) ||
      timeout < 30 ||
      timeout > 86400
    )
      return { ok: false, message: "the approval wait is 30 to 86400 seconds" };
    args.push("--approval-timeout", String(timeout));
  }
  const kinds = w["kinds"];
  if (kinds !== undefined) {
    if (!Array.isArray(kinds) || !kinds.every((k) => typeof k === "string"))
      return { ok: false, message: "kinds must be a list" };
    const known: readonly string[] = TEST_TYPES;
    const unknown = (kinds as string[]).filter((k) => !known.includes(k));
    if (unknown.length > 0)
      return { ok: false, message: `not a kind of test this version runs: ${unknown.join(", ")}` };
    if (kinds.length === 0) return { ok: false, message: "tick at least one kind of test" };
    args.push("--kinds", (kinds as string[]).join(","));
  }
  const extra = w["extraServers"];
  if (extra !== undefined) {
    if (!Array.isArray(extra) || !extra.every((s) => typeof s === "string"))
      return { ok: false, message: "extraServers must be a list" };
    const known: readonly string[] = EXTRA_SERVERS;
    const unknown = (extra as string[]).filter((s) => !known.includes(s));
    if (unknown.length > 0) return { ok: false, message: `unknown server: ${unknown.join(", ")}` };
    if (extra.length > 0) args.push("--add-servers", (extra as string[]).join(","));
  }
  return { ok: true, args, request };
}

/**
 * Ends a run and what it started. On Windows `kill()` ends the one process and
 * leaves its children (the MCP servers, Playwright and its browsers) running.
 */
function stop(child: ChildProcess): void {
  if (process.platform !== "win32" || !child.pid) {
    child.kill();
    return;
  }
  const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
    stdio: "ignore",
    windowsHide: true,
  });
  killer.on("error", () => child.kill());
  killer.on("exit", (code) => {
    if (code !== 0) child.kill();
  });
}

export async function startServer(opts: ServeOptions): Promise<Serving> {
  const { ctx } = opts;
  const now = opts.now ?? (() => new Date());
  const token = opts.token ?? randomBytes(24).toString("base64url");
  const children = new Map<string, { launch: Launch; child: ChildProcess }>();
  let port = opts.port;

  const spawner: Spawner =
    opts.spawner ??
    ((args) => {
      const cli = opts.cli ?? { command: process.execPath, args: [] };
      return spawn(cli.command, [...cli.args, ...args], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    });

  function launch(wanted: unknown): Launch {
    const built = runArgs(opts, wanted);
    if (!built.ok) throw new HttpError(400, built.message);
    const record: Launch = {
      launchId: randomBytes(6).toString("hex"),
      request: built.request,
      startedAt: now().toISOString(),
      state: "running",
      lines: [],
    };
    const child = spawner(built.args);
    const take = (chunk: Buffer): void => {
      for (const line of chunk.toString("utf8").split(/\r?\n/)) {
        if (!line.trim()) continue;
        record.lines.push(line);
        if (!record.runId) {
          const m = RUN_ID.exec(line);
          if (m) record.runId = m[1] as string;
        }
      }
      if (record.lines.length > MAX_LINES) record.lines.splice(0, record.lines.length - MAX_LINES);
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    child.on("error", (e) => {
      record.lines.push(`aqa serve: the run could not be started: ${e.message}`);
      record.state = "exited";
      record.exitCode = null;
    });
    child.on("exit", (code) => {
      record.state = "exited";
      record.exitCode = code;
      // Stopped or dead, the run wrote no `end` event: the views must not go
      // on showing it as running, with approvals nobody is waiting for.
      if (record.runId) (ctx.stopped ??= new Set()).add(record.runId);
    });
    children.set(record.launchId, { launch: record, child });
    return record;
  }

  const launches = (): Launch[] =>
    [...children.values()]
      .map((c) => c.launch)
      .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));

  function send(res: ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(text);
  }

  async function api(
    method: string,
    parts: string[],
    req: IncomingMessage,
  ): Promise<{ status?: number; body: unknown }> {
    const [a, b, c, d, e] = parts;
    const get = method === "GET";
    const post = method === "POST";
    if (get && a === "state" && !b) {
      const runs = listRuns(ctx);
      const board = approvalsBoard(ctx, 0);
      return {
        body: {
          version: opts.version,
          workspace: ctx.workspace,
          configFile: ctx.configFile,
          ledgerRoot: ctx.ledgerRoot,
          runs: runs.length,
          running: runs.filter((r) => r.status === "running").length,
          pending: board.waiting.length,
          waiting: board.waiting,
          kindMeanings: KIND_MEANINGS,
          launches: launches(),
          kinds: [...TEST_TYPES],
          kindsLater: KINDS_LATER,
          extraServers: [...EXTRA_SERVERS],
          setupNeeded: !existsSync(ctx.configFile),
        },
      };
    }
    if (a === "setup") {
      try {
        if (get && !b) {
          // On a project that is set up, the form shows what the files say now.
          const current = await currentSetup(ctx.workspace, ctx.configFile);
          return {
            body: { ...setupState(ctx.workspace, ctx.configFile), ...(current ? { current } : {}) },
          };
        }
        if (post && b === "test" && !c) {
          const body = (await bodyOf(req)) as Record<string, unknown> | null;
          return {
            body: await testConnection(
              body?.["part"],
              readValues(body?.["values"]),
              ctx.workspace,
              opts.fetcher,
            ),
          };
        }
        if (post && b === "save" && !c) {
          const body = (await bodyOf(req)) as Record<string, unknown> | null;
          const values = readValues(body?.["values"]);
          const replaceConfig = body?.["replaceConfig"] === true;
          // A config that exists is edited in place: only what the form changed.
          // Worked out first, so a value that will not do stops before any file is written.
          const configChange = replaceConfig
            ? undefined
            : await configWithSetup(
                ctx.workspace,
                ctx.configFile,
                values,
                typeof (body?.["values"] as Record<string, unknown> | undefined)?.["tokens"] ===
                  "number",
              );
          return {
            body: saveSetup(ctx.workspace, ctx.configFile, values, {
              replaceConfig,
              now,
              ...(configChange ? { configChange } : {}),
            }),
          };
        }
      } catch (e) {
        if (e instanceof SetupError) throw new HttpError(400, e.message, e.field);
        throw e;
      }
    }
    if (get && a === "runs" && !b) return { body: { runs: listRuns(ctx) } };
    if (get && a === "runs" && b && !c) {
      const view = runView(ctx, b);
      if (!view) throw new HttpError(404, "no such run");
      const report = evidence.report(b);
      return { body: report ? { ...view, report } : view };
    }
    if (get && a === "runs" && b && c === "events" && d) {
      const e = runEvent(ctx, b, Number(d));
      if (!e) throw new HttpError(404, "no such event");
      return { body: e };
    }
    if (post && a === "runs" && b && c === "approvals" && d && !e) {
      const body = (await bodyOf(req)) as Record<string, unknown> | null;
      const r = decide(ctx, b, d, body?.["decision"], body?.["reason"], now, body?.["added"]);
      if (!r.ok) throw new HttpError(409, r.message);
      return { body: r.record };
    }
    // What the run would make of scenarios a person wants to add: nothing is written.
    if (post && a === "runs" && b && c === "approvals" && d && e === "added") {
      const body = (await bodyOf(req)) as Record<string, unknown> | null;
      const r = checkAdded(ctx, b, d, body?.["added"]);
      if (!r.ok) throw new HttpError(409, r.message);
      return { body: { scenarios: r.scenarios } };
    }
    if (get && a === "approvals" && !b)
      return { body: { approvals: pendingApprovals(ctx), ...approvalsBoard(ctx) } };
    if (get && a === "usual" && !b) return { body: usualRun(ctx) };
    if (get && a === "story" && b && !c) {
      const cfg = await settingsView(ctx);
      if (!("scope" in cfg)) throw new HttpError(409, `the config cannot be read: ${cfg.problem}`);
      const found = await storyPreview(ctx.workspace, cfg.scope.work_items, b, opts.storyFetcher);
      if (!found.ok) throw new HttpError(404, found.message);
      return { body: found.story };
    }
    if (a === "sme") {
      const setup: SmeSetup = {
        ctx,
        version: opts.version,
        now,
        ...(opts.envFile ? { envFile: opts.envFile } : {}),
        ...(opts.askModel ? { model: opts.askModel } : {}),
      };
      if (get && !b) return { body: await smeView(setup) };
      if (get && b === "questions" && !c) return { body: { questions: smeQuestions(ctx) } };
      if (get && b === "questions" && c && !d) {
        const answer = smeQuestion(ctx, Number(c));
        if (!answer) throw new HttpError(404, "no such question");
        return { body: { answer } };
      }
      if (post && b === "ask" && !c) {
        const body = (await bodyOf(req)) as Record<string, unknown> | null;
        const r = await smeAsk(setup, body?.["question"]);
        if (!r.ok) throw new HttpError(409, r.message);
        return { body: r };
      }
    }
    if (get && a === "documents" && !b) return { body: await documentsView(ctx) };
    if (post && a === "documents" && b && !c) {
      const body = (await bodyOf(req)) as Record<string, unknown> | null;
      const r =
        b === "paths"
          ? await documentsPaths(ctx, body?.["paths"])
          : b === "build"
            ? await documentsBuild(ctx, opts.version, now)
            : b === "search"
              ? documentsSearch(
                  ctx,
                  body?.["query"],
                  typeof body?.["limit"] === "number" ? body["limit"] : undefined,
                )
              : undefined;
      if (!r) throw new HttpError(404, "not found");
      if (!r.ok) throw new HttpError(409, r.message);
      return { body: r };
    }
    if (get && a === "coverage" && !b) return { body: { stories: coverageView(ctx) } };
    if (get && a === "memory" && !b) return { body: memoryView(ctx) };
    if (get && a === "eval" && !b) {
      const e = evalView(ctx);
      return { body: e ? { file: e.file, found: true } : { found: false } };
    }
    if (get && a === "settings" && !b) return { body: await settingsView(ctx) };
    if (post && a === "settings" && (b === "preview" || b === "save") && !c) {
      const body = (await bodyOf(req)) as Record<string, unknown> | null;
      const r =
        b === "preview"
          ? await settingsChange(ctx, body?.["values"])
          : await settingsSave(ctx, body?.["values"], body?.["hash"]);
      if (!r.ok) throw new HttpError(409, r.message);
      return { body: r };
    }
    if (post && a === "launches" && !b) return { status: 201, body: launch(await bodyOf(req)) };
    if (get && a === "launches" && !b) return { body: { launches: launches() } };
    if (post && a === "launches" && b && c === "cancel" && !d) {
      const found = isSafeId(b) ? children.get(b) : undefined;
      if (!found) throw new HttpError(404, "this page did not start that run");
      if (found.launch.state === "running") stop(found.child);
      return { body: found.launch };
    }
    throw new HttpError(404, "not found");
  }

  const evidence = await startEvidence(ctx.ledgerRoot);

  const server = createServer((req, res) => {
    void (async () => {
      try {
        const own = [`127.0.0.1:${port}`, `localhost:${port}`];
        if (!own.includes(req.headers.host ?? "")) throw new HttpError(403, "not this server");
        const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
        const method = req.method ?? "GET";
        if (url.pathname.startsWith("/api/")) {
          const given = req.headers["x-aqa-token"];
          if (typeof given !== "string" || !sameText(given, token))
            throw new HttpError(403, "open the page from the address aqa serve printed");
          if (method !== "GET") {
            const origin = req.headers.origin;
            if (origin !== undefined && !own.map((h) => `http://${h}`).includes(origin))
              throw new HttpError(403, "not from this page");
          }
          const parts = url.pathname
            .slice("/api/".length)
            .split("/")
            .map((p) => decodeURIComponent(p));
          if (parts.some((p) => p !== "" && !isSafeId(p))) throw new HttpError(404, "not found");
          const r = await api(method, parts, req);
          send(res, r.status ?? 200, r.body);
          return;
        }
        if (method !== "GET") throw new HttpError(405, "not allowed");
        if (url.pathname === "/") {
          const nonce = randomBytes(16).toString("base64");
          res.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "x-frame-options": "DENY",
            "referrer-policy": "no-referrer",
            "content-security-policy":
              `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; ` +
              `connect-src 'self'; img-src 'self' data:; frame-src 'self'; base-uri 'none'; form-action 'none'`,
          });
          res.end(renderPage({ token, nonce, version: opts.version }));
          return;
        }
        if (url.pathname === "/eval") {
          // The page `aqa eval --html` writes, made from the same eval.json.
          const e = evalView(ctx);
          if (!e) throw new HttpError(404, "no evaluation result yet: run aqa eval");
          res.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "content-security-policy":
              "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox allow-scripts",
          });
          res.end(renderEvalHtml(e.result as EvalResult));
          return;
        }
        throw new HttpError(404, "not found");
      } catch (e) {
        const status = e instanceof HttpError ? e.status : 500;
        const field = e instanceof HttpError ? e.field : undefined;
        if (!res.headersSent)
          send(res, status, { message: (e as Error).message, ...(field ? { field } : {}) });
        else res.end();
      }
    })();
  });

  const listen = (p: number): Promise<number> =>
    new Promise((ok, fail) => {
      const onError = (e: Error): void => fail(e);
      server.once("error", onError);
      server.listen(p, "127.0.0.1", () => {
        server.removeListener("error", onError);
        ok((server.address() as AddressInfo).port);
      });
    });

  let tries = 0;
  for (;;) {
    try {
      port = await listen(opts.port === 0 ? 0 : opts.port + tries);
      break;
    } catch (e) {
      const busy = (e as NodeJS.ErrnoException).code === "EADDRINUSE";
      if (!busy || !opts.searchPorts || opts.port === 0 || ++tries >= 20)
        throw busy
          ? new Error(
              `port ${opts.port + (opts.searchPorts ? tries - 1 : 0)} is in use; name another with --port`,
            )
          : e;
    }
  }

  return {
    url: `http://127.0.0.1:${port}/`,
    port,
    token,
    server,
    evidencePort: evidence.port,
    launches,
    close: () =>
      new Promise((ok) => {
        // Runs this page started end with it: nobody would be left to answer them.
        for (const c of children.values()) if (c.launch.state === "running") stop(c.child);
        void evidence.close();
        server.close(() => ok());
        server.closeAllConnections?.();
      }),
  };
}
