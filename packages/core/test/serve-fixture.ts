import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileApprover } from "../src/runtime/approvers.js";
import type { ServeContext } from "../src/serve/api.js";

/** A project for the `aqa serve` tests: a config with comments, one ended run, one still going. */
export const FIXTURE = readFileSync("examples/fixture-ledger/events.jsonl", "utf8")
  .split(/\r?\n/)
  .filter(Boolean);
export const ENDED = "20261201T100000Z-aaaaaaaa";
export const RUNNING = "20261202T100000Z-bbbbbbbb";

export const CONFIG = `# The project's settings. This comment must survive a save.
agent:
  budgets:
    steps: 120 # turns of the model
    tokens: 1500000
  test_types: ["functional", "accessibility"]
  scope:
    work_items: ["1-20"] # the sandbox stories
    urls: ["http://localhost"]
`;

export function project(): ServeContext {
  const root = mkdtempSync(join(tmpdir(), "aqa-serve-"));
  const ledgerRoot = join(root, ".aqa");
  for (const [runId, lines] of [
    [ENDED, FIXTURE],
    [RUNNING, FIXTURE.slice(0, 10)],
  ] as const) {
    mkdirSync(join(ledgerRoot, "runs", runId, "approvals"), { recursive: true });
    writeFileSync(join(ledgerRoot, "runs", runId, "events.jsonl"), lines.join("\n") + "\n", "utf8");
  }
  const configFile = join(root, "ai-quality.config.yaml");
  writeFileSync(configFile, CONFIG, "utf8");
  return { configFile, workspace: root, ledgerRoot };
}

/** A run waiting on a person, exactly as `--approval file` waits. */
export function waitingApproval(ctx: ServeContext, approvalId = "ap-1") {
  const approver = new FileApprover({
    dir: join(ctx.ledgerRoot, "runs", RUNNING, "approvals"),
    pollMs: 20,
    timeoutMs: 20000,
  });
  const answer = approver.ask({
    approvalId,
    summary: "Approve 1 call: aqa.test_design",
    calls: [{ toolName: "aqa.test_design", args: { items: [{ id: "D1" }] } }],
    note: "D1 is new; D2 is already tested.",
  });
  return { answer, file: approver.path(approvalId) };
}
