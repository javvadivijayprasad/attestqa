import { describe, it, expect } from "vitest";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.js";
import { ScriptedModel, type ModelDecision } from "../src/runtime/model.js";
import { StubTools } from "../src/runtime/tools.js";

/**
 * The agent split, end to end through `aqa run`: the config asks for it, the
 * CLI builds the skill with it, the loop gives each turn to an agent, a person
 * approves the design from the approval file, and the ledger and the live
 * lines say which agent did what. The model is scripted, so nothing is paid
 * for and nothing here shows how a real model behaves with the smaller briefs.
 */
const usage = { inputTokens: 10, outputTokens: 5 };
const call = (toolName: string, args: Record<string, unknown>): ModelDecision => ({
  calls: [{ toolName, args }],
  usage,
});
const stop = (note: string): ModelDecision => ({ calls: [], note, usage });

const DESIGN = {
  items: [
    {
      id: "D1",
      covers: "AC-1",
      type: "functional",
      technique: "equivalence-partitioning",
      conditions: [
        "a registered user's email and password are entered",
        "the Log in button is clicked",
      ],
      expected: "the account menu is displayed",
      source: "AC-1",
      rationale: "AB#1 is sign-in: AC-1 says a registered user reaches their account",
    },
  ],
  excluded: [],
};

function tools(): StubTools {
  const t = (server: string, name: string, policyClass: "read" | "write_workspace") => ({
    server,
    name,
    description: `${server} ${name}`,
    inputSchema: { type: "object" },
    policyClass,
  });
  const ok = { ok: true, result: {}, artefacts: [] };
  return new StubTools()
    .add(
      {
        ...t("ado", "wit_work_item", "read"),
        actionArg: "action",
        actions: { get: { policyClass: "read", scopeArgs: { workItem: "id" } } },
      },
      {
        ok: true,
        result: {
          id: 1,
          fields: {
            "System.Title": "Sign in",
            "System.WorkItemType": "User Story",
            "System.State": "Active",
            "Microsoft.VSTS.Common.AcceptanceCriteria":
              "AC-1: A registered user who signs in sees the account menu.",
          },
        },
        artefacts: [],
      },
    )
    .add(t("fs", "read_file", "read"), ok)
    .add(t("fs", "write_file", "write_workspace"), ok)
    .add(t("fs", "replace_in_file", "write_workspace"), ok)
    .add(t("bdd2pw", "scaffold", "write_workspace"), ok)
    .add(t("pw", "run_tests", "read"), ok);
}

/** Answers every approval the run writes, as a person at the approval file would. */
function approveAll(ledgerRoot: string): () => void {
  const timer = setInterval(() => {
    const runs = join(ledgerRoot, "runs");
    if (!existsSync(runs)) return;
    for (const run of readdirSync(runs)) {
      const dir = join(runs, run, "approvals");
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
        const file = join(dir, f);
        try {
          const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
          if (raw["decision"]) continue;
          writeFileSync(
            file,
            JSON.stringify({
              ...raw,
              decision: "approved",
              by: "tester",
              at: "2026-12-05T00:00:00Z",
            }),
          );
        } catch {
          /* being written: the next tick reads it */
        }
      }
    }
  }, 25);
  return () => clearInterval(timer);
}

async function aqaRun(agent: Record<string, unknown>, decisions: ModelDecision[]) {
  const dir = mkdtempSync(join(tmpdir(), "aqa-split-e2e-"));
  writeFileSync(join(dir, "playwright.config.ts"), "export default {};\n");
  const cfg = join(dir, "c.json");
  writeFileSync(
    cfg,
    JSON.stringify({
      agent: {
        scope: { work_items: ["1"], repos: [], test_plans: [], branches_writable: [] },
        budgets: { steps: 12, tokens: 100000 },
        test_types: ["functional"],
        ...agent,
      },
    }),
  );
  const model = new ScriptedModel({ plan: { steps: ["design, write, run"], usage }, decisions });
  const buf = { out: "", err: "" };
  const done = approveAll(join(dir, ".aqa"));
  let code: number;
  try {
    code = await run(
      [
        "Write tests for AB#1",
        "--config",
        cfg,
        "--workspace",
        dir,
        "--ledger",
        join(dir, ".aqa"),
        "--servers",
        "fs",
        "--env",
        join(dir, "no.env"),
        "--approval",
        "file",
        "--approval-timeout",
        "20",
      ],
      { out: (s) => (buf.out += s), err: (s) => (buf.err += s) },
      {
        buildTools: async () => ({ tools: tools(), close: async () => {} }),
        buildModel: () => model,
      },
    );
  } finally {
    done();
  }
  const runs = readdirSync(join(dir, ".aqa", "runs"));
  const events = readFileSync(join(dir, ".aqa", "runs", runs[0] as string, "events.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map(
      (l) => JSON.parse(l) as { eventId: number; kind: string; payload: Record<string, unknown> },
    );
  return { code, buf, events, model };
}

const SCRIPT: ModelDecision[] = [
  // The author asks to run the suite: it has no such tool.
  call("pw.run_tests", { spec: "tests/epic.spec.ts" }),
  // The author submits the design; a person approves it.
  call("aqa.test_design", DESIGN),
  // Now the implementer. It asks to change the design: it has no such tool.
  call("aqa.test_design", { ...DESIGN, items: [...DESIGN.items] }),
  // It gives up; the verifier finds the work missing and allows one retry.
  stop("I cannot go further"),
  stop("nothing more"),
];

describe("aqa run with agent.agents: split", () => {
  it("gives each turn to an agent, and the ledger and the live lines say which", async () => {
    const r = await aqaRun({ agents: "split" }, SCRIPT);
    const agents = r.events
      .filter((e) => e.kind === "agent")
      .map((e) => e.payload as { role: string; because: string; tools: string[] });
    expect(agents.map((a) => `${a.role}: ${a.because}`)).toEqual([
      "author: no test design is approved yet",
      "implement: the suite has not run in full in this run",
      "default: the verifier sent the run back with gaps; the retry has every tool of the skill, " +
        "so no gap is out of its reach",
    ]);
    // What each agent was shown.
    expect(agents[0]?.tools).toContain("aqa.test_design");
    expect(agents[0]?.tools).not.toContain("pw.run_tests");
    expect(agents[0]?.tools).not.toContain("fs.write_file");
    expect(agents[1]?.tools).toContain("fs.write_file");
    expect(agents[1]?.tools).toContain("bdd2pw.scaffold");
    expect(agents[1]?.tools).not.toContain("aqa.test_design");

    // What each agent read.
    const brief = (i: number) => r.model.inputs[i]?.skillInstructions ?? "";
    const shown = (i: number) => r.model.inputs[i]?.tools.map((t) => `${t.server}.${t.name}`);
    expect(brief(0)).toContain("YOU ARE THE AUTHOR AGENT");
    expect(brief(0)).toContain("1c. STAGE 2 — DESIGN THE TESTS");
    expect(brief(0)).not.toContain("3. Generate the spec with bdd2pw.scaffold");
    expect(shown(0)).not.toContain("pw.run_tests");
    expect(brief(2)).toContain("YOU ARE THE IMPLEMENT AGENT");
    expect(brief(2)).toContain("3. Generate the spec with bdd2pw.scaffold");
    expect(brief(2)).not.toContain("1c. STAGE 2 — DESIGN THE TESTS");
    expect(shown(2)).not.toContain("aqa.test_design");
    // The retry reads the whole method.
    expect(brief(4)).not.toContain("YOU ARE THE");
    expect(brief(4)).toContain("1c. STAGE 2 — DESIGN THE TESTS");
    expect(brief(4)).toContain("8. IF IT STILL FAILS THE SECOND TIME");
    expect(shown(4)).toContain("aqa.test_design");
    expect(brief(0).length).toBeLessThan(brief(4).length / 2);

    // The two calls for a tool the agent did not have never happened; the design did.
    const calls = r.events
      .filter((e) => e.kind === "call")
      .map((e) => `${String(e.payload["server"])}.${String(e.payload["toolName"])}`)
      .filter((c) => c === "pw.run_tests" || c === "aqa.test_design");
    expect(calls).toEqual(["aqa.test_design"]);
    // And each was told why, in the agent's own terms.
    const refused = r.events
      .filter((e) => e.kind === "policy" && e.payload["decision"] === "refuse")
      .map((e) => String(e.payload["reason"]));
    expect(refused).toContain(
      "pw.run_tests is not one of the author agent's tools. It belongs to another agent of this " +
        "run, and the runtime moves the run there when the record shows this part is done. Do " +
        "your own part with the tools you were given.",
    );
    expect(refused.some((x) => x.startsWith("aqa.test_design is not one of the implement"))).toBe(
      true,
    );
    const approvals = r.events.filter((e) => e.kind === "approval_resolved");
    expect(approvals.map((e) => e.payload["decision"])).toEqual(["approved"]);

    // The run ends where the verifier leaves it, and says what each agent used.
    expect(r.code).toBe(2);
    const end = r.events[r.events.length - 1]?.payload as {
      status: string;
      agents?: Record<string, { steps: number; tokens: number }>;
    };
    expect(end.status).toBe("blocked");
    expect(end.agents).toEqual({
      author: { steps: 2, tokens: 30 },
      implement: { steps: 2, tokens: 30 },
      default: { steps: 1, tokens: 15 },
    });
    expect(r.buf.err).toContain("== Agent: author — no test design is approved yet");
    expect(r.buf.err).toContain("== Agent: implement — the suite has not run in full in this run");
    expect(r.buf.err).toContain(
      "Agents        : author 2 steps, 30 tokens; implement 2 steps, 30 tokens; the retry 1 steps, 15 tokens",
    );
  }, 60000);

  it("the same script without the key: one agent, the whole brief, no agent totals", async () => {
    const r = await aqaRun({}, SCRIPT);
    const roles = r.events
      .filter((e) => e.kind === "agent")
      .map((e) => (e.payload as { role: string }).role);
    expect(roles).toEqual(["default"]);
    for (const input of r.model.inputs) {
      expect(input.skillInstructions).not.toContain("YOU ARE THE");
      expect(input.skillInstructions).toContain("8. IF IT STILL FAILS THE SECOND TIME");
      expect(input.tools.map((t) => `${t.server}.${t.name}`)).toContain("aqa.test_design");
    }
    const end = r.events[r.events.length - 1]?.payload as Record<string, unknown>;
    expect("agents" in end).toBe(false);
    expect(r.buf.err).not.toContain("== Agent:");
  }, 60000);
});
