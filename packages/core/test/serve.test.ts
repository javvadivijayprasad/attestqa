import { describe, it, expect, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { request as httpRequest } from "node:http";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { main, serve } from "../src/cli.js";
import {
  approvalsOf,
  changedLines,
  decide,
  isSafeId,
  listRuns,
  pendingApprovals,
  readEventsTolerant,
  runView,
  settingsChange,
  settingsSave,
  settingsView,
} from "../src/serve/api.js";
import { CLIENT_SCRIPT } from "../src/serve/client.js";
import { renderPage } from "../src/serve/page.js";
import { runArgs, startServer, type Serving } from "../src/serve/server.js";
import { CONFIG, ENDED, FIXTURE, project, RUNNING, waitingApproval } from "./serve-fixture.js";

/**
 * 3.0.0: `aqa serve`, the project in a web page on this machine.
 *
 * The page is another reader of the ledger and another writer of the approval
 * file. These tests hold it to that: what it answers is what `--approval file`
 * reads, what it saves is the config file with one thing changed, and nothing
 * but the page it served can talk to it.
 */
const VALUES = {
  test_types: ["functional", "accessibility"],
  steps: 120,
  tokens: 1500000,
  reserve_steps: 0,
  reserve_tokens: 0,
  approve_execution: false,
  approve_repairs: "off",
  agents_split: false,
  design_scenarios: false,
  own_scenarios: false,
};

describe("what the page reads", () => {
  it("lists the runs, newest first, with the one still going", () => {
    const ctx = project();
    const runs = listRuns(ctx);
    expect(runs.map((r) => r.runId)).toEqual([RUNNING, ENDED]);
    expect(runs.map((r) => r.status)).toEqual(["running", "done"]);
    expect(runs[1]?.events).toBe(FIXTURE.length);
    expect(runs[0]?.startedAt).toBe("2026-12-02T10:00:00Z");
  });

  it("shows a run as its stages, its counts and one line per ledger event", () => {
    const ctx = project();
    const v = runView(ctx, ENDED);
    expect(v?.lines).toHaveLength(FIXTURE.length);
    expect(v?.lines[0]?.text).toContain("Agent started");
    expect(v?.stats.events).toBe(FIXTURE.length);
    expect(v?.status).toBe("done");
    expect(runView(ctx, "20991231T000000Z-00000000")).toBeUndefined();
  });

  it("reads a ledger that is still being written, leaving out a line that is not whole", () => {
    const ctx = project();
    const file = join(ctx.ledgerRoot, "runs", RUNNING, "events.jsonl");
    writeFileSync(
      file,
      FIXTURE.slice(0, 3).join("\n") + '\n{"kind":"call","eventId":4,"pay',
      "utf8",
    );
    expect(readEventsTolerant(file)).toHaveLength(3);
  });

  it("takes a run or approval id only as an id, never as a path", () => {
    const ctx = project();
    for (const id of ["..", "../x", "a/b", "a\\b", "", ".hidden", "a..b", "x".repeat(200)])
      expect(isSafeId(id)).toBe(false);
    expect(isSafeId(ENDED)).toBe(true);
    expect(runView(ctx, "..")).toBeUndefined();
    expect(approvalsOf(ctx, "../..")).toEqual([]);
    expect(decide(ctx, "..", "ap-1", "approved", undefined)).toEqual({
      ok: false,
      message: "not a run or approval of this ledger",
    });
  });
});

describe("answering an approval from the page", () => {
  it("writes the file the waiting run reads: the decision, who, when and the reason", async () => {
    const ctx = project();
    const { answer, file } = waitingApproval(ctx);
    await expect.poll(() => pendingApprovals(ctx).length).toBe(1);
    const shown = pendingApprovals(ctx)[0];
    expect(shown?.note).toBe("D1 is new; D2 is already tested.");
    expect(shown?.calls[0]?.toolName).toBe("aqa.test_design");

    const r = decide(ctx, RUNNING, "ap-1", "denied", "  D1 repeats D2  ", () => new Date(0));
    expect(r.ok).toBe(true);
    const result = await answer;
    expect(result.decision).toBe("denied");
    expect(result.reason).toBe("D1 repeats D2");
    expect(result.by).toMatch(/^web:/);
    expect(result.at).toBe("1970-01-01T00:00:00.000Z");
    // Everything the run wrote is still in the file.
    const record = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    expect(record["summary"]).toBe("Approve 1 call: aqa.test_design");
    expect(record["note"]).toBe("D1 is new; D2 is already tested.");
    expect(pendingApprovals(ctx)).toEqual([]);
  });

  it("never changes an answer that was already given", async () => {
    const ctx = project();
    const { answer } = waitingApproval(ctx);
    await expect.poll(() => pendingApprovals(ctx).length).toBe(1);
    expect(decide(ctx, RUNNING, "ap-1", "approved", undefined).ok).toBe(true);
    expect((await answer).decision).toBe("approved");
    const again = decide(ctx, RUNNING, "ap-1", "denied", "changed my mind");
    expect(again.ok).toBe(false);
    expect((again as { message: string }).message).toMatch(/^already approved by web:/);
  });

  it("refuses anything that is not a decision, and an approval that does not exist", () => {
    const ctx = project();
    expect(decide(ctx, RUNNING, "ap-9", "approved", undefined)).toEqual({
      ok: false,
      message: "no such approval",
    });
    expect(decide(ctx, RUNNING, "ap-9", "yes", undefined).ok).toBe(false);
    expect(decide(ctx, RUNNING, "ap-9", "denied", { a: 1 }).ok).toBe(false);
  });

  it("an approval the run took as denied by timeout is closed, and cannot be answered", () => {
    const ctx = project();
    const dir = join(ctx.ledgerRoot, "runs", RUNNING);
    writeFileSync(
      join(dir, "approvals", "ap-1.json"),
      JSON.stringify({
        approvalId: "ap-1",
        summary: "Approve 1 call: aqa.test_design",
        calls: [{ toolName: "aqa.test_design", args: {} }],
        requestedAt: "2026-12-05T10:00:00.000Z",
        decision: null,
      }),
      "utf8",
    );
    expect(pendingApprovals(ctx)).toHaveLength(1);
    // What the loop appends when FileApprover.ask runs out of time; the file keeps `decision: null`.
    const last = JSON.parse(FIXTURE[9]!) as { eventId: number };
    appendFileSync(
      join(dir, "events.jsonl"),
      JSON.stringify({
        ...last,
        eventId: last.eventId + 1,
        kind: "approval_resolved",
        payload: {
          approvalId: "ap-1",
          decision: "denied",
          by: "timeout",
          at: "2026-12-05T10:30:00.000Z",
        },
      }) + "\n",
      "utf8",
    );
    expect(pendingApprovals(ctx)).toEqual([]);
    expect(listRuns(ctx).find((r) => r.runId === RUNNING)?.waiting).toBe(0);
    expect(approvalsOf(ctx, RUNNING)[0]).toMatchObject({ decision: "denied", by: "timeout" });
    const late = decide(ctx, RUNNING, "ap-1", "approved", undefined);
    expect(late).toEqual({
      ok: false,
      message: "already denied by timeout: the run did not wait any longer",
    });
    const file = JSON.parse(readFileSync(join(dir, "approvals", "ap-1.json"), "utf8")) as {
      decision: unknown;
    };
    expect(file.decision).toBeNull();
  });

  it("a run this page started and whose process has ended is not shown as running", () => {
    const ctx = project();
    const dir = join(ctx.ledgerRoot, "runs", RUNNING, "approvals");
    writeFileSync(
      join(dir, "ap-1.json"),
      JSON.stringify({
        approvalId: "ap-1",
        summary: "s",
        calls: [],
        requestedAt: "",
        decision: null,
      }),
      "utf8",
    );
    expect(listRuns(ctx).find((r) => r.runId === RUNNING)?.status).toBe("running");
    expect(pendingApprovals(ctx)).toHaveLength(1);
    // The process was stopped: it wrote no `end` event.
    ctx.stopped = new Set([RUNNING]);
    expect(listRuns(ctx).find((r) => r.runId === RUNNING)?.status).toBe("stopped");
    expect(runView(ctx, RUNNING)?.status).toBe("stopped");
    expect(pendingApprovals(ctx)).toEqual([]);
    expect(decide(ctx, RUNNING, "ap-1", "approved", undefined)).toEqual({
      ok: false,
      message: "the run has ended (stopped); nobody is waiting for this answer",
    });
    // A run that ended by itself keeps the status it wrote.
    ctx.stopped.add(ENDED);
    expect(listRuns(ctx).find((r) => r.runId === ENDED)?.status).not.toBe("stopped");
  });

  it("does not count an unanswered approval of a run that has ended", () => {
    const ctx = project();
    const dir = join(ctx.ledgerRoot, "runs", ENDED, "approvals");
    writeFileSync(
      join(dir, "old.json"),
      JSON.stringify({
        approvalId: "old",
        summary: "s",
        calls: [],
        requestedAt: "",
        decision: null,
      }),
      "utf8",
    );
    expect(approvalsOf(ctx, ENDED)).toHaveLength(1);
    expect(pendingApprovals(ctx)).toEqual([]);
  });
});

describe("settings", () => {
  it("shows what the config file says", async () => {
    const ctx = project();
    const v = await settingsView(ctx);
    expect("values" in v && v.values).toEqual(VALUES);
    expect("kinds" in v && v.kinds).toContain("functional");
  });

  it("changes only the lines of what was changed, and keeps every comment", async () => {
    const ctx = project();
    const r = await settingsChange(ctx, {
      ...VALUES,
      reserve_steps: 15,
      approve_repairs: "always",
    });
    if (!r.ok) throw new Error(r.message);
    expect(r.changes.every((c) => c.sign === "+")).toBe(true);
    expect(r.changes.map((c) => c.line.trim())).toEqual([
      "reserve:",
      "heal:",
      "steps: 15",
      "tokens: 0",
      "approve_repairs: always",
    ]);
    expect(r.after).toContain("# The project's settings. This comment must survive a save.");
    expect(r.after).toContain("steps: 120 # turns of the model");
    expect(r.after).toContain('work_items: ["1-20"] # the sandbox stories');
    // Shown, not written.
    expect(readFileSync(ctx.configFile, "utf8")).toBe(CONFIG);
  });

  it("an unchanged form changes nothing", async () => {
    const ctx = project();
    const r = await settingsChange(ctx, VALUES);
    expect(r.ok && r.changes).toEqual([]);
    expect(r.ok && r.after).toBe(CONFIG);
  });

  it("refuses values the config loader would refuse, with its message", async () => {
    const ctx = project();
    const tooMuch = await settingsChange(ctx, { ...VALUES, reserve_steps: 120 });
    expect(tooMuch.ok).toBe(false);
    expect((tooMuch as { message: string }).message).toContain(
      "leaves nothing of agent.budgets.steps",
    );
    const unknown = await settingsChange(ctx, {
      ...VALUES,
      test_types: ["functional", "telepathy"],
    });
    expect((unknown as { message: string }).message).toContain('unknown type "telepathy"');
    expect((await settingsChange(ctx, { ...VALUES, steps: 1.5 })).ok).toBe(false);
    expect((await settingsChange(ctx, { ...VALUES, steps: "120" })).ok).toBe(false);
    expect(readFileSync(ctx.configFile, "utf8")).toBe(CONFIG);
  });

  it("saves the change, and the saved file loads as the values asked for", async () => {
    const ctx = project();
    const before = await settingsView(ctx);
    if (!("hash" in before)) throw new Error("no settings");
    const wanted = {
      ...VALUES,
      test_types: ["functional"],
      reserve_steps: 10,
      approve_execution: true,
    };
    const saved = await settingsSave(ctx, wanted, before.hash);
    expect(saved.ok).toBe(true);
    const after = await settingsView(ctx);
    expect("values" in after && after.values).toEqual(wanted);
    // Taking the reserve away again takes its key away, so the config is as it was.
    const back = await settingsSave(
      ctx,
      { ...wanted, reserve_steps: 0 },
      (saved as { hash: string }).hash,
    );
    expect(back.ok).toBe(true);
    expect(readFileSync(ctx.configFile, "utf8")).not.toContain("reserve");
  });

  it("turns the agent split on and off as one line of the file", async () => {
    const ctx = project();
    const on = await settingsChange(ctx, { ...VALUES, agents_split: true });
    if (!on.ok) throw new Error(on.message);
    expect(on.changes).toEqual([{ sign: "+", line: "  agents: split" }]);
    const before = await settingsView(ctx);
    if (!("hash" in before)) throw new Error("no settings");
    const saved = await settingsSave(ctx, { ...VALUES, agents_split: true }, before.hash);
    expect(saved.ok).toBe(true);
    const after = await settingsView(ctx);
    expect("values" in after && after.values.agents_split).toBe(true);
    // Off again: the key goes, and the file is the one the project started with.
    const back = await settingsSave(ctx, VALUES, (saved as { hash: string }).hash);
    expect(back.ok).toBe(true);
    expect(readFileSync(ctx.configFile, "utf8")).toBe(CONFIG);
    // A page that does not send the setting leaves the file's own value alone.
    const older: Record<string, unknown> = { ...VALUES };
    delete older["agents_split"];
    const untouched = await settingsChange(ctx, older);
    expect(untouched.ok && untouched.changes).toEqual([]);
  });

  it("does not overwrite a file somebody edited since the page read it", async () => {
    const ctx = project();
    const before = await settingsView(ctx);
    if (!("hash" in before)) throw new Error("no settings");
    const edited = CONFIG.replace("steps: 120", "steps: 90");
    writeFileSync(ctx.configFile, edited, "utf8");
    const r = await settingsSave(ctx, { ...VALUES, tokens: 5 }, before.hash);
    expect(r).toEqual({
      ok: false,
      message: "the config file changed since this page read it; reload and make the change again",
    });
    expect(readFileSync(ctx.configFile, "utf8")).toBe(edited);
  });

  it("names the lines that differ between two texts", () => {
    expect(changedLines("a\nb\nc", "a\nB\nc\nd")).toEqual([
      { sign: "-", line: "b" },
      { sign: "+", line: "B" },
      { sign: "+", line: "d" },
    ]);
    expect(changedLines("a\r\nb", "a\nb")).toEqual([]);
  });
});

describe("the run a page starts", () => {
  const opts = { ctx: { configFile: "C", workspace: "W", ledgerRoot: "L" }, envFile: "E" };

  it("is aqa run with approvals answered through the file", () => {
    const r = runArgs(opts, {
      request: " Write tests for AB#12 ",
      kinds: ["functional"],
      extraServers: ["memory", "docs"],
      approvalTimeoutSeconds: 600,
    });
    expect(r.ok && r.args).toEqual([
      "run",
      "Write tests for AB#12",
      "--config",
      "C",
      "--workspace",
      "W",
      "--ledger",
      "L",
      "--approval",
      "file",
      "--env",
      "E",
      "--approval-timeout",
      "600",
      "--kinds",
      "functional",
      "--add-servers",
      "memory,docs",
    ]);
  });

  it("refuses a request that would read as a flag, an unknown kind, an unknown server", () => {
    const bad = (w: unknown) => (runArgs(opts, w) as { message: string }).message;
    expect(bad({ request: "--config other.yaml" })).toBe("the request cannot start with a dash");
    expect(bad({ request: "" })).toBe("say what to test, naming the story");
    expect(bad({ request: "x", kinds: ["api"] })).toContain("not a kind of test this version runs");
    expect(bad({ request: "x", kinds: [] })).toBe("tick at least one kind of test");
    expect(bad({ request: "x", extraServers: ["ado; rm -rf"] })).toContain("unknown server");
    expect(bad({ request: "x", approvalTimeoutSeconds: 1 })).toContain("30 to 86400");
    expect(bad(null)).toBe("no request given");
  });
});

// ── Over HTTP ──

interface FakeChild extends EventEmitter {
  stdout: PassThrough;
  stderr: PassThrough;
  killed: boolean;
  kill: () => boolean;
}
function fakeChild(): FakeChild {
  const c = new EventEmitter() as FakeChild;
  c.stdout = new PassThrough();
  c.stderr = new PassThrough();
  c.killed = false;
  c.kill = () => {
    c.killed = true;
    c.emit("exit", null);
    return true;
  };
  return c;
}

describe("the server", () => {
  let serving: Serving | undefined;
  afterEach(async () => {
    await serving?.close();
    serving = undefined;
  });

  async function start(ctx = project()) {
    const spawned: Array<{ args: string[]; child: FakeChild }> = [];
    serving = await startServer({
      ctx,
      version: "9.9.9",
      port: 0,
      envFile: "E",
      spawner: (args) => {
        const child = fakeChild();
        spawned.push({ args, child });
        return child as unknown as ChildProcess;
      },
    });
    const s = serving;
    const call = (path: string, init: RequestInit = {}, token: string | null = s.token) =>
      fetch(s.url + path, {
        ...init,
        headers: {
          ...(token ? { "x-aqa-token": token } : {}),
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...(init.headers as Record<string, string> | undefined),
        },
      });
    return { s, ctx, spawned, call };
  }

  it("listens on this machine only", async () => {
    const { s } = await start();
    expect(s.server.address()).toMatchObject({ address: "127.0.0.1" });
    expect(s.url).toBe(`http://127.0.0.1:${s.port}/`);
  });

  it("serves one page that loads nothing from anywhere and runs one script", async () => {
    const { s } = await start();
    const r = await fetch(s.url);
    const csp = r.headers.get("content-security-policy") ?? "";
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1] ?? "";
    expect(nonce.length).toBeGreaterThan(10);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain("unsafe");
    const html = await r.text();
    expect(html).toContain(`<script nonce="${nonce}">`);
    expect(html).toContain(`data-token="${s.token}"`);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).not.toMatch(/(src|href)="https?:/);
    // A new nonce for every page.
    const again = (await fetch(s.url)).headers.get("content-security-policy") ?? "";
    expect(again).not.toContain(nonce);
  });

  it("answers only the page it served: no token, no data", async () => {
    const { call } = await start();
    expect((await call("api/state")).status).toBe(200);
    expect((await call("api/state", {}, null)).status).toBe(403);
    expect((await call("api/state", {}, "wrong")).status).toBe(403);
    expect((await call("api/runs", {}, null)).status).toBe(403);
  });

  it("refuses a request that reached it under another name", async () => {
    const { s } = await start();
    const status = await new Promise<number>((done, fail) => {
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port: s.port,
          path: "/",
          headers: { host: `evil.example:${s.port}` },
        },
        (res) => {
          res.resume();
          done(res.statusCode ?? 0);
        },
      );
      req.on("error", fail);
      req.end();
    });
    expect(status).toBe(403);
  });

  it("refuses a write sent from another site, even with the token", async () => {
    const { ctx, call } = await start();
    const { answer } = waitingApproval(ctx);
    await expect.poll(() => pendingApprovals(ctx).length).toBe(1);
    const path = `api/runs/${RUNNING}/approvals/ap-1`;
    const body = JSON.stringify({ decision: "approved" });
    const foreign = await call(path, {
      method: "POST",
      body,
      headers: { origin: "http://evil.example" },
    });
    expect(foreign.status).toBe(403);
    expect(pendingApprovals(ctx)).toHaveLength(1);
    // And a form post, which a page can send across sites without asking.
    const form = await call(path, {
      method: "POST",
      body: "decision=approved",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(form.status).toBe(415);
    const ok = await call(path, { method: "POST", body });
    expect(ok.status).toBe(200);
    expect((await answer).decision).toBe("approved");
    expect((await call(path, { method: "POST", body })).status).toBe(409);
  });

  it("gives the runs, one run, one event, and says what is waiting", async () => {
    const { ctx, call } = await start();
    const state = (await (await call("api/state")).json()) as Record<string, unknown>;
    expect(state).toMatchObject({ version: "9.9.9", runs: 2, running: 1, pending: 0 });
    void waitingApproval(ctx).answer.catch(() => undefined);
    await expect
      .poll(async () => ((await (await call("api/state")).json()) as { pending: number }).pending)
      .toBe(1);
    const run = (await (await call(`api/runs/${ENDED}`)).json()) as { lines: unknown[] };
    expect(run.lines).toHaveLength(FIXTURE.length);
    const event = (await (await call(`api/runs/${ENDED}/events/1`)).json()) as { kind: string };
    expect(event.kind).toBe("request");
    expect((await call(`api/runs/${ENDED}/events/9999`)).status).toBe(404);
    expect((await call("api/runs/..%2F..%2Fx")).status).toBe(404);
    expect((await call("api/nothing")).status).toBe(404);
    decide(ctx, RUNNING, "ap-1", "denied", undefined);
  });

  it("starts a run as its own process, follows it to its run id, and can stop it", async () => {
    const { ctx, call, spawned } = await start();
    const r = await call("api/launches", {
      method: "POST",
      body: JSON.stringify({ request: "Write tests for AB#12", extraServers: ["memory"] }),
    });
    expect(r.status).toBe(201);
    const launch = (await r.json()) as { launchId: string; state: string };
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.args.slice(0, 2)).toEqual(["run", "Write tests for AB#12"]);
    expect(spawned[0]?.args).toContain("--add-servers");
    const child = spawned[0]!.child;
    child.stderr.write(
      'aqa: env loaded\naqa run 20261205T101500Z-0a1b2c3d: "Write tests for AB#12"\n',
    );
    const mine = async () =>
      ((await (await call("api/launches")).json()) as { launches: Array<Record<string, unknown>> })
        .launches[0];
    await expect.poll(async () => (await mine())?.["runId"]).toBe("20261205T101500Z-0a1b2c3d");
    const stopped = await call(`api/launches/${launch.launchId}/cancel`, {
      method: "POST",
      body: "{}",
    });
    expect(stopped.status).toBe(200);
    expect(child.killed).toBe(true);
    expect((await mine())?.["state"]).toBe("exited");
    // The page knows this run's process is gone, though it wrote no `end` event.
    expect(ctx.stopped?.has("20261205T101500Z-0a1b2c3d")).toBe(true);
    expect((await call("api/launches/nope/cancel", { method: "POST", body: "{}" })).status).toBe(
      404,
    );
    const bad = await call("api/launches", {
      method: "POST",
      body: JSON.stringify({ request: "-x" }),
    });
    expect(bad.status).toBe(400);
    expect(spawned).toHaveLength(1);
  });

  it("stops the runs it started when it stops", async () => {
    const { s, call, spawned } = await start();
    await call("api/launches", { method: "POST", body: JSON.stringify({ request: "AB#1" }) });
    await s.close();
    serving = undefined;
    expect(spawned[0]?.child.killed).toBe(true);
  });

  it("shows a settings change before it is saved, then saves it", async () => {
    const { ctx, call } = await start();
    const view = (await (await call("api/settings")).json()) as { hash: string };
    const values = { ...VALUES, reserve_steps: 12 };
    const preview = await call("api/settings/preview", {
      method: "POST",
      body: JSON.stringify({ values }),
    });
    expect(((await preview.json()) as { changes: unknown[] }).changes).toHaveLength(4);
    expect(readFileSync(ctx.configFile, "utf8")).toBe(CONFIG);
    const saved = await call("api/settings/save", {
      method: "POST",
      body: JSON.stringify({ values, hash: view.hash }),
    });
    expect(saved.status).toBe(200);
    expect(readFileSync(ctx.configFile, "utf8")).toContain("steps: 12");
    const stale = await call("api/settings/save", {
      method: "POST",
      body: JSON.stringify({ values: VALUES, hash: view.hash }),
    });
    expect(stale.status).toBe(409);
  });

  it("says a port is taken instead of picking another, when the port was named", async () => {
    const { s } = await start();
    await expect(startServer({ ctx: project(), version: "9.9.9", port: s.port })).rejects.toThrow(
      `port ${s.port} is in use`,
    );
    // Without a named port it takes the next free one.
    const next = await startServer({
      ctx: project(),
      version: "9.9.9",
      port: s.port,
      searchPorts: true,
    });
    expect(next.port).not.toBe(s.port);
    await next.close();
  });
});

describe("the page's script", () => {
  it("is valid JavaScript", () => {
    // Compiled, not run: it needs a browser (serve-browser.test.ts runs it).
    expect(() => new Function(CLIENT_SCRIPT)).not.toThrow();
  });

  it("puts text on the page only as text", () => {
    for (const unsafe of [
      "innerHTML",
      "outerHTML",
      "insertAdjacentHTML",
      "document.write",
      "eval(",
    ])
      expect(CLIENT_SCRIPT).not.toContain(unsafe);
    expect(CLIENT_SCRIPT.toLowerCase()).not.toContain("</script");
    // It talks to this server only.
    expect(CLIENT_SCRIPT).not.toMatch(/https?:\/\//);
  });

  it("carries the token and the nonce as attributes, cleaned", () => {
    const html = renderPage({ token: 'a"><script>x', nonce: 'n" onload="y', version: "3.0.0" });
    expect(html).toContain('data-token="ascriptx"');
    expect(html).toContain('nonce="nonload=y"');
  });
});

describe("the commands", () => {
  const io = () => {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, io: { out: (s: string) => out.push(s), err: (s: string) => err.push(s) } };
  };

  it("aqa serve needs a folder that exists and a port that is one", async () => {
    // No config is no longer an error: the page then opens on Set up (setup-web.test.ts).
    const a = io();
    expect(await serve(["--workspace", "no-such-folder-anywhere"], a.io)).toBe(1);
    expect(a.err.join("")).toContain("no folder at");
    const c = io();
    const ctx = project();
    expect(await serve(["--config", ctx.configFile, "--port", "banana"], c.io)).toBe(1);
  });

  it("aqa serve prints its address, serves until it is stopped, and exits 0", async () => {
    const ctx = project();
    const a = io();
    let stop: () => void = () => undefined;
    const stopped = new Promise<void>((done) => (stop = done));
    let status = 0;
    const code = await serve(
      [
        "--config",
        ctx.configFile,
        "--workspace",
        ctx.workspace,
        "--ledger",
        ctx.ledgerRoot,
        "--port",
        "0",
        "--no-open",
      ],
      a.io,
      {
        stopped,
        started: (url) => {
          void fetch(url).then((r) => {
            status = r.status;
            stop();
          });
        },
      },
    );
    expect(code).toBe(0);
    expect(status).toBe(200);
    expect(a.out.join("")).toMatch(/^aqa serve: http:\/\/127\.0\.0\.1:\d+\/\n$/);
  });

  it("aqa run --kinds refuses a kind this version does not have, before anything is started", async () => {
    const ctx = project();
    const a = io();
    const code = await main(
      [
        "run",
        "Write tests for AB#1",
        "--config",
        ctx.configFile,
        "--kinds",
        "functional,telepathy",
        "--env",
        join(ctx.workspace, "none.env"),
      ],
      a.io,
    );
    expect(code).toBe(1);
    expect(a.err.join("")).toContain("--kinds has unknown kind(s) telepathy");
  });
});
