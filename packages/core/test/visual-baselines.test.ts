import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "@playwright/test";
import { TableGate } from "../src/governance/policy.js";
import { Ledger } from "../src/ledger/ledger.js";
import { FsTools } from "../src/mcp/adapters/fs.js";
import { PwTools } from "../src/mcp/adapters/pw.js";
import { ScriptedApprover } from "../src/runtime/approval.js";
import { runLoop, type LoopDeps } from "../src/runtime/loop.js";
import { ScriptedModel, type ModelDecision } from "../src/runtime/model.js";
import { StubTools } from "../src/runtime/tools.js";
import { ScriptedVerifier } from "../src/verify/scripted.js";
import type { AnyRunEvent, Skill } from "../src/types.js";
import { DEFAULT_POLICY } from "../src/types.js";
import {
  approveSnapshots,
  CANDIDATES_DIR,
  deniedBaselines,
  failedComparisons,
  readBaselines,
  redoesDeniedSnapshot,
  shownSnapshots,
  snapshotNote,
  waitingCandidates,
  withholdBaselines,
} from "../src/visual/baselines.js";
import { fixtureConfig } from "../examples/fixture-ledger/scenario.js";

/**
 * 3.0.0, the visual kind: an approved image is created or changed only when a
 * person approves that exact image. No run of the suite does it.
 *
 * Left alone, Playwright writes a missing baseline on the first run and passes
 * against it on the second, so the first picture a test ever takes becomes
 * "what the page should look like" with nobody having looked at it.
 */
const A = Buffer.from("picture A");
const B = Buffer.from("picture B, after the page changed");
const BASE = "tests/home.spec.ts-snapshots/hero-chromium-win32.png";

function workspace(): string {
  const ws = mkdtempSync(join(tmpdir(), "aqa-visual-"));
  mkdirSync(join(ws, "tests", "home.spec.ts-snapshots"), { recursive: true });
  return ws;
}
const put = (ws: string, rel: string, bytes: Buffer): void => {
  mkdirSync(join(ws, rel, ".."), { recursive: true });
  writeFileSync(join(ws, rel), bytes);
};

describe("what a run of the suite may do to an approved image: nothing", () => {
  it("an image the run wrote is taken out again and kept as a candidate", () => {
    const ws = workspace();
    const before = readBaselines(ws);
    put(ws, BASE, A); // Playwright: "a snapshot doesn't exist, writing actual"
    const made = withholdBaselines(ws, before, undefined);
    expect(existsSync(join(ws, BASE))).toBe(false);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ baseline: BASE, state: "new" });
    expect(readFileSync(join(ws, made[0]!.candidate)).equals(A)).toBe(true);
    expect(made[0]!.candidate.startsWith(".aqa-report/snapshot-candidates/")).toBe(true);
    expect(waitingCandidates(ws)).toEqual(made);
  });

  it("an image the run replaced is put back, and the new picture kept as a candidate", () => {
    const ws = workspace();
    put(ws, BASE, A);
    const before = readBaselines(ws);
    put(ws, BASE, B); // an update mode set somewhere
    const made = withholdBaselines(ws, before, undefined);
    expect(readFileSync(join(ws, BASE)).equals(A)).toBe(true);
    expect(made[0]).toMatchObject({ baseline: BASE, state: "changed" });
    expect(readFileSync(join(ws, made[0]!.candidate)).equals(B)).toBe(true);
  });

  it("an image the run deleted is put back", () => {
    const ws = workspace();
    put(ws, BASE, A);
    const before = readBaselines(ws);
    rmSync(join(ws, BASE));
    expect(withholdBaselines(ws, before, undefined)).toEqual([]);
    expect(readFileSync(join(ws, BASE)).equals(A)).toBe(true);
  });

  it("a comparison that failed leaves the picture it took as a candidate, with the difference", () => {
    const ws = workspace();
    put(ws, BASE, A);
    put(ws, "test-results/x/hero-actual.png", B);
    put(ws, "test-results/x/hero-diff.png", Buffer.from("diff"));
    const report = {
      suites: [
        {
          specs: [
            {
              title: "the hero looks as approved",
              tests: [
                {
                  results: [
                    {
                      attachments: [
                        { name: "hero-expected.png", path: resolve(ws, BASE) },
                        {
                          name: "hero-actual.png",
                          path: resolve(ws, "test-results/x/hero-actual.png"),
                        },
                        {
                          name: "hero-diff.png",
                          path: resolve(ws, "test-results/x/hero-diff.png"),
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(failedComparisons(report)).toHaveLength(1);
    const made = withholdBaselines(ws, readBaselines(ws), report);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({
      baseline: BASE,
      state: "changed",
      test: "the hero looks as approved",
    });
    expect(made[0]!.diff).toBeDefined();
    expect(readFileSync(join(ws, BASE)).equals(A)).toBe(true);
    // An attachment that points at a file which is not one of the baselines is not taken.
    const stray = JSON.parse(
      JSON.stringify(report).replace(/hero-chromium-win32/g, "elsewhere"),
    ) as unknown;
    expect(withholdBaselines(ws, readBaselines(ws), stray)).toEqual([]);
  });

  it("a run that touches no image reports none, and writes no folder", () => {
    const ws = workspace();
    put(ws, BASE, A);
    expect(withholdBaselines(ws, readBaselines(ws), { suites: [] })).toEqual([]);
    expect(existsSync(join(ws, CANDIDATES_DIR))).toBe(false);
  });

  it("only images in a baseline folder are baselines", () => {
    const ws = workspace();
    put(ws, BASE, A);
    put(ws, "tests/__screenshots__/a.png", A);
    put(ws, "docs/diagram.png", A);
    put(ws, "node_modules/x/y-snapshots/z.png", A);
    put(ws, "test-results/run-snapshots/z.png", A);
    expect(
      [...readBaselines(ws).keys()].map((k) =>
        k.replace(/\\/g, "/").split("/").slice(-2).join("/"),
      ),
    ).toEqual(
      expect.arrayContaining([
        "home.spec.ts-snapshots/hero-chromium-win32.png",
        "__screenshots__/a.png",
      ]),
    );
    expect(readBaselines(ws).size).toBe(2);
  });
});

describe("approving a picture", () => {
  function waiting(): { ws: string; candidate: string } {
    const ws = workspace();
    const before = readBaselines(ws);
    put(ws, BASE, A);
    const [c] = withholdBaselines(ws, before, undefined);
    return { ws, candidate: c!.candidate };
  }

  /** What the loop fixes on the call when a person is asked. */
  const seen = (ws: string): Record<string, string> =>
    shownSnapshots({ toolName: "pw.approve_snapshots", args: { baselines: [BASE] } }, ws);

  it("makes the candidate — the same bytes — the approved image", () => {
    const { ws } = waiting();
    const r = approveSnapshots(ws, [BASE], seen(ws));
    expect(r.written).toHaveLength(1);
    expect(r.written[0]).toMatchObject({ baseline: BASE, state: "new" });
    expect(readFileSync(join(ws, BASE)).equals(A)).toBe(true);
    expect(waitingCandidates(ws)).toEqual([]);
    // Nothing is waiting any more, so a second approval writes nothing.
    expect(approveSnapshots(ws, [BASE], seen(ws)).written).toEqual([]);
  });

  it("writes nothing for a picture nobody was shown", () => {
    const { ws } = waiting();
    const r = approveSnapshots(ws, [BASE], {});
    expect(r.written).toEqual([]);
    expect(r.notWritten[0]?.why).toContain("no picture was shown to a person");
    expect(existsSync(join(ws, BASE))).toBe(false);
  });

  it("refuses when the index was pointed at another picture after the person was asked", () => {
    const { ws } = waiting();
    const shown = seen(ws);
    // What a write to the index between the question and the call would do:
    // another picture, with its own hash, under the same baseline.
    const other = join(CANDIDATES_DIR, "other.png");
    put(ws, other, B);
    const index = join(ws, CANDIDATES_DIR, "index.json");
    const list = JSON.parse(readFileSync(index, "utf8")) as Array<Record<string, unknown>>;
    list[0] = {
      ...list[0],
      candidate: other.replace(/\\/g, "/"),
      sha256: createHash("sha256").update(B).digest("hex"),
    };
    writeFileSync(index, JSON.stringify(list), "utf8");
    const r = approveSnapshots(ws, [BASE], shown);
    expect(r.written).toEqual([]);
    expect(r.notWritten[0]?.why).toContain("not the picture that was shown");
    expect(existsSync(join(ws, BASE))).toBe(false);
  });

  it("the agent's file tool cannot write the waiting pictures or their index", async () => {
    const { ws } = waiting();
    const fs = new FsTools(ws, { records: [resolve(ws, CANDIDATES_DIR)] });
    const r = await fs.call("fs", "write_file", {
      path: ".aqa-report/snapshot-candidates/index.json",
      content: "[]",
    });
    expect(r.ok).toBe(false);
    expect(waitingCandidates(ws)).toHaveLength(1);
  });

  it("refuses a candidate that changed after it was taken: it is not the picture that was shown", () => {
    const { ws, candidate } = waiting();
    const shown = seen(ws);
    writeFileSync(join(ws, candidate), B);
    const r = approveSnapshots(ws, [BASE], shown);
    expect(r.written).toEqual([]);
    expect(r.notWritten[0]?.why).toContain("changed after it was taken");
    expect(existsSync(join(ws, BASE))).toBe(false);
  });

  it("writes nothing for a baseline with no picture waiting", () => {
    const { ws } = waiting();
    const r = approveSnapshots(ws, ["tests/other.spec.ts-snapshots/none.png"], seen(ws));
    expect(r.written).toEqual([]);
    expect(r.notWritten[0]?.why).toContain("no picture is waiting");
  });

  it("the reviewer is told which file to open for each image", () => {
    const { ws, candidate } = waiting();
    const note = snapshotNote(
      [{ toolName: "pw.approve_snapshots", args: { baselines: [BASE] } }],
      ws,
    );
    expect(note).toContain("Open each file and look at it first");
    expect(note).toContain(`${BASE} — FIRST image: there is none approved yet`);
    expect(note).toContain(resolve(ws, candidate));
    expect(snapshotNote([{ toolName: "pw.run_tests", args: {} }], ws)).toBe("");
  });
});

describe("the adapter", () => {
  /** A stand-in for Playwright that writes a baseline, as a first visual run does. */
  function pw(
    ws: string,
    during: () => void,
    report: unknown = { stats: { expected: 0, unexpected: 1 }, suites: [] },
  ) {
    return new PwTools(ws, {
      runner: async () => {
        during();
        return { code: 1, stdout: JSON.stringify(report), stderr: "" };
      },
    });
  }

  it("a run returns the pictures waiting for a person and leaves no image behind", async () => {
    const ws = workspace();
    const r = await pw(ws, () => put(ws, BASE, A)).call("pw", "run_tests", {});
    const result = r.result as {
      snapshots?: Array<Record<string, unknown>>;
      snapshotsNote?: string;
    };
    expect(result.snapshots).toHaveLength(1);
    expect(result.snapshots?.[0]).toMatchObject({ baseline: BASE, state: "new" });
    expect(result.snapshotsNote).toContain("an approved image is never written by a run");
    expect(existsSync(join(ws, BASE))).toBe(false);
  });

  it("pw.approve_snapshots writes the image, and only from a candidate", async () => {
    const ws = workspace();
    const tools = pw(ws, () => put(ws, BASE, A));
    await tools.call("pw", "run_tests", {});
    const none = await tools.call("pw", "approve_snapshots", { baselines: [] });
    expect(none.ok).toBe(false);
    const outside = await tools.call("pw", "approve_snapshots", { baselines: ["../../etc/x.png"] });
    expect(outside.ok).toBe(false);
    // Without the hash the loop fixes when a person is asked, nothing is written.
    const unseen = await tools.call("pw", "approve_snapshots", { baselines: [BASE] });
    expect(unseen.ok).toBe(false);
    expect(existsSync(join(ws, BASE))).toBe(false);
    const call = { toolName: "pw.approve_snapshots", args: { baselines: [BASE] } };
    const ok = await tools.call("pw", "approve_snapshots", {
      baselines: [BASE],
      shown: shownSnapshots(call, ws),
    });
    expect(ok.ok).toBe(true);
    expect(readFileSync(join(ws, BASE)).equals(A)).toBe(true);
    const listed = (await tools.listTools()).find((t) => t.name === "approve_snapshots");
    expect(listed?.policyClass).toBe("write_workspace");
  });
});

describe("in a run: an approved image is always a person's decision", () => {
  const u = { inputTokens: 10, outputTokens: 1 };
  const approve = (baseline: string): ModelDecision => ({
    calls: [{ toolName: "pw.approve_snapshots", args: { baselines: [baseline] } }],
    usage: u,
  });
  const skill: Skill = {
    name: "t",
    instructions: "test skill",
    allowedTools: ["pw.approve_snapshots"],
    verifier: new ScriptedVerifier([{ done: true, gaps: [] }]),
  };

  async function go(
    decisions: ModelDecision[],
    answers: Array<"approved" | "denied">,
    policy = DEFAULT_POLICY,
  ) {
    const ledger = new Ledger(mkdtempSync(join(tmpdir(), "aqa-visual-run-")), "run-v");
    const approver = new ScriptedApprover(
      answers.map((decision) => ({ decision, by: "tester", at: "2026-01-01T00:00:00Z" })),
    );
    const executed: Array<Record<string, unknown>> = [];
    const tools = new StubTools().add(
      {
        server: "pw",
        name: "approve_snapshots",
        description: "",
        inputSchema: {},
        policyClass: "write_workspace",
      },
      (args: Record<string, unknown>) => {
        executed.push(args);
        return { ok: true, result: { written: args["baselines"] }, artefacts: [] };
      },
    );
    const deps: LoopDeps = {
      requestText: "do the thing",
      model: new ScriptedModel({ plan: { steps: ["a"], usage: u }, decisions }),
      tools,
      gate: new TableGate(),
      approver,
      skill,
      ledger,
      // write_workspace executes without asking: the question comes from the rule, not the table.
      config: { ...fixtureConfig, policy },
      workspaceDir: workspace(),
    };
    await runLoop(deps);
    return { events: ledger.read(), approver, executed };
  }
  const policies = (events: AnyRunEvent[]) =>
    events
      .filter((e) => e.kind === "policy")
      .map((e) => e.payload as { toolName: string; decision: string; reason: string })
      .filter((p) => p.toolName === "pw.approve_snapshots");

  it("the call waits for a person even though workspace writes do not", async () => {
    expect(DEFAULT_POLICY.write_workspace).toBe("execute");
    const r = await go([approve(BASE)], ["approved"]);
    expect(r.approver.asked).toHaveLength(1);
    expect(policies(r.events)[0]).toMatchObject({ decision: "ask" });
    expect(policies(r.events)[0]?.reason).toContain("an approved image is a person's decision");
    expect(r.executed).toEqual([{ baselines: [BASE], shown: {} }]);
  });

  it("what was shown is fixed by the run, never taken from the model", async () => {
    const claimed: ModelDecision = {
      calls: [
        {
          toolName: "pw.approve_snapshots",
          args: { baselines: [BASE], shown: { [BASE]: "f".repeat(64) } },
        },
      ],
      usage: u,
    };
    const r = await go([claimed], ["approved"]);
    // No picture is waiting in this workspace, so nothing was shown.
    expect(r.executed).toEqual([{ baselines: [BASE], shown: {} }]);
    const asked = r.events.find((e) => e.kind === "approval_requested")?.payload as {
      calls: Array<{ args: Record<string, unknown> }>;
    };
    expect(asked.calls[0]?.args["shown"]).toEqual({});
  });

  it("a declined image is not asked for again when the project asks for every workspace write", async () => {
    const r = await go([approve(BASE), approve(BASE)], ["denied", "approved"], {
      ...DEFAULT_POLICY,
      write_workspace: "ask",
    });
    expect(policies(r.events).map((x) => x.decision)).toEqual(["ask", "refuse"]);
    expect(r.approver.asked).toHaveLength(1);
    expect(r.executed).toEqual([]);
  });

  it("a denial is final: the same image is not put to a person again in that run", async () => {
    // Asked again in other words: the declined image together with another.
    const reworded: ModelDecision = {
      calls: [{ toolName: "pw.approve_snapshots", args: { baselines: ["x.png", BASE] } }],
      usage: u,
    };
    const r = await go(
      [approve(BASE), reworded, approve("tests/b.spec.ts-snapshots/b.png")],
      ["denied", "approved"],
    );
    expect(r.executed).toEqual([{ baselines: ["tests/b.spec.ts-snapshots/b.png"], shown: {} }]);
    const p = policies(r.events);
    expect(p.map((x) => x.decision)).toEqual(["ask", "refuse", "ask"]);
    expect(p[1]?.reason).toContain(`a person declined ${BASE} as the approved image in this run`);
    expect(r.approver.asked).toHaveLength(2);
    expect([...deniedBaselines(r.events)]).toEqual([BASE]);
    expect(
      redoesDeniedSnapshot(
        { toolName: "pw.approve_snapshots", args: { baselines: [`./${BASE}`] } },
        r.events,
      ),
    ).toEqual([BASE]);
  });
});

// ── With Playwright itself ──

const HAS_CHROMIUM = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();
const HAS_FIREFOX = (() => {
  try {
    return existsSync(firefox.executablePath());
  } catch {
    return false;
  }
})();

describe.skipIf(!HAS_CHROMIUM)("with Playwright itself, in two projects", () => {
  // Inside the package so the spec can import @playwright/test, in a folder git
  // ignores (Playwright itself never looks under node_modules). Removed afterwards.
  const ws = resolve("coverage", `aqa-visual-e2e-${process.pid}`);
  const second = HAS_FIREFOX ? "firefox" : "chromium";
  const spec = (heading: string): string => `import { test, expect } from "@playwright/test";
test("the page has its heading", async ({ page }) => {
  await page.setContent("<h1>${heading}</h1>");
  await expect(page.getByRole("heading")).toHaveText("${heading}");
});
test("the page looks as approved", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 200 });
  await page.setContent("<h1 style='font-family:monospace'>${heading}</h1>");
  await expect(page).toHaveScreenshot("page.png");
});
`;

  it("reports per browser, withholds the first image, compares after approval, and withholds a change", async () => {
    rmSync(ws, { recursive: true, force: true });
    mkdirSync(join(ws, "tests"), { recursive: true });
    // A project of its own, so Playwright is started here and not in the package.
    writeFileSync(
      join(ws, "package.json"),
      '{ "name": "aqa-visual-e2e", "private": true }',
      "utf8",
    );
    writeFileSync(
      join(ws, "playwright.config.ts"),
      `import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  workers: 1,
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "second-${second}", use: { browserName: "${second}" } },
  ],
});
`,
      "utf8",
    );
    writeFileSync(join(ws, "tests", "page.spec.ts"), spec("Rooms"), "utf8");
    const tools = new PwTools(ws);
    type Summary = {
      passed: number;
      failed: number;
      green: boolean;
      projects?: string[];
      tests: Array<{
        title: string;
        status: string;
        browsers?: Array<{ project: string; status: string }>;
      }>;
      failures: Array<{ title: string; projects?: string[] }>;
      snapshots?: Array<{ baseline: string; candidate: string; state: string }>;
    };
    try {
      // 1. The first run: no approved image exists.
      const first = (await tools.call("pw", "run_tests", {})).result as Summary;
      expect(first.projects).toEqual(["chromium", `second-${second}`]);
      const heading = first.tests.find((t) => t.title === "the page has its heading");
      expect(heading?.status).toBe("passed");
      expect(heading?.browsers).toEqual([
        { project: "chromium", status: "passed" },
        { project: `second-${second}`, status: "passed" },
      ]);
      expect(first.failures).toHaveLength(1);
      expect(first.failures[0]?.projects).toEqual(["chromium", `second-${second}`]);
      expect(first.snapshots?.map((s) => s.state)).toEqual(["new", "new"]);
      expect(readBaselines(ws).size).toBe(0);
      expect(first.green).toBe(false);

      // 2. Run again without approval: still no image, still failing. Nothing was written quietly.
      const again = (await tools.call("pw", "run_tests", {})).result as Summary;
      expect(again.failures).toHaveLength(1);
      expect(readBaselines(ws).size).toBe(0);

      // 3. A person approves; the same pictures become the images.
      const baselines = (again.snapshots ?? []).map((s) => s.baseline);
      // As the loop does when it asks: the hash of each picture shown goes on the call.
      const shown = shownSnapshots({ toolName: "pw.approve_snapshots", args: { baselines } }, ws);
      expect(Object.keys(shown)).toHaveLength(2);
      const approved = await tools.call("pw", "approve_snapshots", { baselines, shown });
      expect((approved.result as { written: unknown[] }).written).toHaveLength(2);
      expect(readBaselines(ws).size).toBe(2);
      const green = (await tools.call("pw", "run_tests", {})).result as Summary;
      expect(green.green).toBe(true);
      expect(green.snapshots).toBeUndefined();
      expect(green.passed).toBe(4);

      // 4. The page changes: the test fails, the approved image stays, the new picture waits.
      const kept = [...readBaselines(ws).values()].map((b) => b.toString("base64"));
      writeFileSync(join(ws, "tests", "page.spec.ts"), spec("Rooms and suites"), "utf8");
      const changed = (await tools.call("pw", "run_tests", {})).result as Summary;
      expect(changed.failures.map((f) => f.title)).toEqual(["the page looks as approved"]);
      expect(changed.snapshots?.map((s) => s.state)).toEqual(["changed", "changed"]);
      expect([...readBaselines(ws).values()].map((b) => b.toString("base64"))).toEqual(kept);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  }, 300000);
});
