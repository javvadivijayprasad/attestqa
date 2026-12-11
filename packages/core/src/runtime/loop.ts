import { isBugCreate } from "../governance/bug-view.js";
import { Ledger, sha256 } from "../ledger/ledger.js";
import { renderMarkdown } from "../ledger/replay.js";
import type { Gate, GateVerdict } from "../governance/policy.js";
import type {
  AgentConfig,
  AnyRunEvent,
  PreflightRead,
  RunStatus,
  Skill,
  VerifyPayload,
} from "../types.js";
import { triageAction } from "../triage/step.js";
import { bugTitle, lastFullRun, settleBugs } from "../triage/settle.js";
import { asRecord, completedCalls } from "../verify/evidence.js";
import { EXIT_CODES } from "../types.js";
import type { Approver } from "./approval.js";
import { summarizeCalls } from "./approval.js";
import type { Clock } from "./clock.js";
import { systemClock } from "./clock.js";
import type { ContextBuilder } from "./context.js";
import { OrderedContextBuilder, compactResult, SOURCE_CHARS, STEP_CHARS } from "./context.js";
import { authorizationFailure, deniedOperationReason, operationKey } from "./denials.js";
import { suiteFilesWrittenSince } from "./rerun.js";
import { roleFor, type Role } from "../agents/roles.js";
import {
  redoesDeniedSnapshot,
  shownSnapshots,
  snapshotNote,
  SNAPSHOT_TOOL,
} from "../visual/baselines.js";
import {
  REPAIR_ASK,
  redoesDeniedRepair,
  repairNote,
  repairQuestion,
} from "../heal/repair-approval.js";
import { tokensAgainstLimit } from "../ledger/usage.js";
import type { HistoryItem, ModelClient, ProposedCall } from "./model.js";
import type { ToolClient, ToolDescriptor } from "./tools.js";
import { splitQualified } from "./tools.js";

/**
 * How many times a reviewer may send the test design back before the run
 * stops. Two revisions is generous for a wording objection and short of the
 * loop where a reviewer and a model argue through the terminal.
 */
const MAX_DESIGN_DENIALS = 2;
/**
 * The same for the suite's first run. A reviewer who declines it and says what
 * is wrong with a scenario or a check is asked again after the files change,
 * this many times; then the run stops, as it does for a design.
 */
const MAX_SUITE_DENIALS = 2;
/** The tool that runs the suite — the one `agent.approve_execution` gates. */
const SUITE_TOOL = "pw.run_tests";

export interface LoopDeps {
  /** The natural-language request from the engineer. */
  requestText: string;
  /**
   * The versions that produced this run (attestqa, bdd2pw), written into the
   * request event. A ledger that cannot name its engine cannot be counted:
   * 20261022T101137Z ran the 2.0.0 engine eight minutes after 2.0.1 was
   * published, and only the bug it hit showed which engine it was.
   */
  versions?: Record<string, string>;
  /** The project under test as the run found it (`runtime/project-version.ts`); into the request event. */
  project?: { commit: string; tree?: string; dirty: boolean; changes?: string };
  model: ModelClient;
  tools: ToolClient;
  gate: Gate;
  approver: Approver;
  skill: Skill;
  ledger: Ledger;
  config: AgentConfig;
  workspaceDir: string;
  clock?: Clock;
  context?: ContextBuilder;
  /**
   * A model for one agent's turns, by role name (`agent.models`): a cheaper
   * one for an agent whose work is simple. A role without one uses `model`.
   */
  models?: Record<string, ModelClient>;
  /** Deterministic approval ids for fixtures/tests; default is apr-0001, apr-0002, … */
  approvalIdFor?: (n: number) => string;
}

/** Cycles of pure repetition tolerated before the run is ended as blocked. */
export const MAX_STALE_CYCLES = 3;
/**
 * How many design submissions in a row may be sent back for the SAME problem
 * before the run stops. Each submission differs, so the repeated-call stop
 * never sees it; observed: 50+ refusals for one item's type, the budget spent
 * on a design that was never shown to the reviewer.
 */
/** The same refusal this many times running ends the run (design problems have their own count). */
export const MAX_SAME_REFUSAL = 5;
export const MAX_SAME_DESIGN_PROBLEM = 6;

/** A design problem without its item id, so "D7: …" and "D6: …" match. */
export function designProblemKey(problem: string): string {
  return problem
    .replace(/^D[\w-]*:\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Key-order-independent signature of a call's arguments. */
function stableArgs(args: Record<string, unknown>): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(args).sort(([a], [b]) => a.localeCompare(b))),
  );
}

export interface LoopResult {
  status: RunStatus;
  exitCode: number;
  summary: string;
  runId: string;
  events: number;
}

/**
 * The plan → act → observe → verify cycle (design §4). Owns the stop rules and
 * the ledger; owns no QA knowledge. The model decides the next action only;
 * the gate decides whether it may happen; the verifier decides "done".
 */
export async function runLoop(deps: LoopDeps): Promise<LoopResult> {
  const clock = deps.clock ?? systemClock;
  const ctx =
    deps.context ??
    new OrderedContextBuilder(
      deps.skill.sourceTools ? { sourceTools: deps.skill.sourceTools } : {},
    );
  const { ledger, model, tools, gate, approver, skill, config } = deps;
  const approvalIdFor = deps.approvalIdFor ?? ((n) => `apr-${String(n).padStart(4, "0")}`);

  const history: HistoryItem[] = [];
  let steps = 0;
  let tokens = 0;
  // Model turns and tokens by who used them, for `agent.budgets.reserve`: what
  // is kept for the repair stage is kept from everything else.
  const usedBy = { heal: { steps: 0, tokens: 0 }, other: { steps: 0, tokens: 0 } };
  const reserve = config.budgets.reserve;
  // The same, agent by agent: for a budget per agent (`agent.budgets.stages`)
  // and for the end of a run with the agent split to say who used what.
  const usedByAgent: Record<string, { steps: number; tokens: number }> = {};
  const agentBudgets = config.budgets.stages;
  let splitSeen = false;
  let approvals = 0;
  let gaps: string[] | undefined;
  /** What the latest triage asked for, so the next one can replace it in `gaps`. */
  let triageNotes: string[] = [];
  let retriedAfterGaps = false;
  /**
   * Signatures of calls already executed, and how many cycles have produced
   * nothing new. A model that cannot make progress tends to repeat itself
   * rather than stop, and without this the run simply burns its budget doing
   * the same read over and over (observed: the same two files read 29 times).
   */
  const executed = new Set<string>();
  let staleCycles = 0;
  /**
   * Calls the gate refused, with the number of successful calls made at that
   * moment. A refused call is a repeat only while nothing has happened since:
   * once the condition behind the refusal can have changed, proposing it again
   * is the right next step. Run 20261017T163249Z: bdd2pw.scaffold was refused
   * because the feature had not been analyzed; the agent analyzed it, proposed
   * the same scaffold, and was told it had "already made this exact call" —
   * so it analyzed again and again until the run stopped.
   */
  const refusedAt = new Map<string, number>();
  /** Refusals by tool and reason; cleared for a tool when a call to it succeeds. */
  const sameRefusal = new Map<string, number>();
  let succeeded = 0;
  /** Design problems sent back, and in how many submissions running. */
  const designProblemRuns = new Map<string, number>();
  /**
   * Operations the environment has refused on authorization grounds, and the
   * sentence it refused them with. These are closed for the rest of the run:
   * the gate would allow them, the reviewer might approve them, and they would
   * fail again identically (see `denials.ts`).
   */
  const deniedOps = new Map<string, string>();
  /** How many times the reviewer has sent the test design back this run. */
  let designDenials = 0;
  /** The model's own words, cycle by cycle — fed back so it can follow a plan. */
  const notes: string[] = [];
  /**
   * The latest contagious triage verdict: "infrastructure", "environmental", or
   * null. While it is set, NOTHING in the run measured the application, so no
   * failure in it can support a claim about the product.
   */
  let runLevel: string | null = null;
  /**
   * Bugs the agent proposed during the run, held until execution finishes.
   * Put to a human once, at the end, and only if their test is still failing
   * — see `settleBugs` for the run that made this necessary.
   */
  const deferredBugs: ProposedCall[] = [];
  /** Whether any bug was still held when execution finished (see `finish`). */
  let heldAtEnd = false;
  let byName = new Map<string, ToolDescriptor>();
  /** Every tool the skill allows, whatever role is active (see runtimeCall). */
  let skillTools = new Map<string, ToolDescriptor>();

  /** Settle held bug proposals against the FINAL result, then ask once. */
  async function settleDeferredBugs(): Promise<void> {
    if (deferredBugs.length === 0) return;
    heldAtEnd = true;
    const pending = deferredBugs.splice(0);
    const s = settleBugs(pending, ledger.read(), {
      ...(skill.workItem !== undefined ? { workItem: skill.workItem } : {}),
      runLevel,
      workspaceDir: deps.workspaceDir,
    });
    for (const d of s.drop) {
      ledger.append(
        "policy",
        {
          toolName: d.call.toolName,
          class: "write_record",
          decision: "refuse",
          reason: `dropped at end of run — "${bugTitle(d.call)}": ${d.reason}`,
        },
        clock.now(),
      );
    }
    if (s.keep.length === 0) return;

    await askThenExecute(
      s.keep,
      "Execution has FINISHED. These bugs are for tests that are still failing in the final run" +
        (s.stillFailing.length > 0 ? `:\n  - ${s.stillFailing.join("\n  - ")}` : "."),
    );
  }

  /**
   * `agent.approve_execution`: the first suite run of a run waits for a
   * person; after one approval, re-runs (a repair, a re-check) go ahead.
   */
  let executionApproved = false;
  // ---- a declined suite run ---------------------------------------------
  // Before the first run a person can read the scenarios and what each test
  // checks (the web page shows them beside the question). "No, this check is
  // wrong" used to end the run, on the model's own call, or be asked again at
  // once with nothing changed, on the runtime's. A denial WITH a reason is now
  // the reviewer's correction: the agent is told it, and the question is put
  // again once a scenario, a test or a page object has been written, and not
  // before. A denial with no reason still ends the run: there is nothing to
  // change.
  let suiteDenials = 0;
  let suiteDeniedAt: number | undefined;
  let suiteDeniedWhy = "";
  /** A denial the runtime's own run met, for the loop to act on. */
  let suiteDeclined: { approvalId: string; reason: string } | undefined;
  /** Records the denial; the sentence the run ends with when it must end. */
  function suiteDenial(approvalId: string, reason: string): string | undefined {
    if (!reason.trim()) return `approval ${approvalId} denied by reviewer`;
    if (suiteDenials >= MAX_SUITE_DENIALS)
      return (
        `running the tests was denied ${suiteDenials + 1} times (last reason: ${reason}) — a person ` +
        "and the agent disagree about what these tests should be, and that is not something " +
        "another change settles"
      );
    suiteDenials++;
    suiteDeniedWhy = reason;
    const seen = ledger.read();
    suiteDeniedAt = seen[seen.length - 1]?.eventId ?? 0;
    return undefined;
  }
  /** True while the reviewer's correction has not been followed by a change. */
  function awaitingSuiteChange(): boolean {
    return suiteDeniedAt !== undefined && !suiteFilesWrittenSince(ledger.read(), suiteDeniedAt);
  }
  const SUITE_CHANGE_FIRST =
    "Change the scenario, the test or the page object as the reviewer asked. The reviewer is " +
    "asked again once one of those files has changed";
  function withExecutionApproval(
    call: { toolName: string },
    v: ReturnType<typeof gate.judge>,
  ): ReturnType<typeof gate.judge> {
    if (!config.approve_execution || executionApproved) return v;
    if (call.toolName !== SUITE_TOOL || v.decision !== "execute") return v;
    return {
      ...v,
      decision: "ask",
      reason:
        "agent.approve_execution: the first run of the suite waits for a person; later runs in " +
        "this run go ahead under that approval",
    };
  }

  /**
   * An approved image for a visual test is a person's decision, whatever the
   * policy table says about workspace writes: every `pw.approve_snapshots`
   * waits for one. An image a person declined is not put to them again.
   */
  function withSnapshotApproval(
    call: ProposedCall,
    v: ReturnType<typeof gate.judge>,
  ): ReturnType<typeof gate.judge> {
    if (call.toolName !== SNAPSHOT_TOOL || v.decision === "refuse") return v;
    // Before anything else, and whatever the policy table already decided: a
    // project that asks for every workspace write would otherwise be asked for
    // a declined image again.
    const declined = redoesDeniedSnapshot(call, ledger.read());
    if (declined.length > 0)
      return {
        ...v,
        decision: "refuse",
        reason:
          `a person declined ${declined.join(", ")} as the approved image in this run. That is final: ` +
          "leave the test as it is; it stays failing and is reported.",
      };
    // What the reviewer is shown is what may be written. The hash of each
    // waiting picture is fixed on the call here, before anybody is asked, and
    // recorded with it; the tool writes a picture only if it still has that
    // hash. Anything the model put there itself is replaced.
    call.args = { ...call.args, shown: shownSnapshots(call, deps.workspaceDir) };
    if (v.decision === "ask") return v;
    return {
      ...v,
      decision: "ask",
      reason:
        "an approved image is a person's decision: they look at the picture before it becomes the baseline",
    };
  }

  /**
   * `agent.approve_repairs`: an edit the healer makes waits for a person —
   * always, or only when the evidence behind it is in doubt
   * (`heal/repair-approval.ts`). Once a reviewer has said no to a repair, the
   * same selector may not be changed again in this run, in any role.
   */
  function withRepairApproval(
    call: ProposedCall,
    v: ReturnType<typeof gate.judge>,
    role: string,
  ): ReturnType<typeof gate.judge> {
    const mode = config.approve_repairs ?? "off";
    if (mode === "off" || v.decision !== "execute") return v;
    const seen = ledger.read();
    const denied = redoesDeniedRepair(call, seen);
    if (denied)
      return {
        ...v,
        decision: "refuse",
        reason:
          `${REPAIR_ASK}: a reviewer denied a repair of this locator for "${denied.test}"` +
          (denied.reason ? ` — ${denied.reason}` : "") +
          ". Leave the test as it is; it stays failing and is reported.",
      };
    if (role !== "heal") return v;
    const why = repairQuestion(mode, call, seen);
    return why ? { ...v, decision: "ask", reason: why } : v;
  }

  /**
   * A call the RUNTIME makes on its own account, mid-run — today, the suite.
   *
   * Judged by the gate, put to a reviewer when the policy says `ask`, written
   * to the ledger as an ordinary call, and pushed into the model's history so
   * its next turn reads the result as a fact rather than as something it must
   * remember to ask for. The only difference from a model-proposed call is who
   * decided to make it.
   */
  async function runtimeCall(
    toolName: string,
    args: Record<string, unknown>,
    why?: string,
    opts: { coveredBy?: string } = {},
  ): Promise<boolean> {
    // The runtime's own calls are judged against the skill's whole toolset,
    // not the current role's: the heal role sees five tools, and the run's
    // closing post to Jira was refused as "unknown tool" because a healer
    // happened to be active when the run ended (20261013T024302Z).
    const tool = byName.get(toolName) ?? skillTools.get(toolName);
    const call = withRuntimeArgs({ toolName, args }, tool);
    let verdict = withSnapshotApproval(call, withExecutionApproval(call, gate.judge(call, tool)));
    // Covered by an approval the reviewer has already given (see Skill.afterApproved).
    if (verdict.decision === "ask" && opts.coveredBy)
      verdict = {
        ...verdict,
        decision: "execute",
        reason: `${verdict.reason} — covered by approval ${opts.coveredBy}`,
      };
    const approvalId = verdict.decision === "ask" ? approvalIdFor(++approvals) : undefined;
    ledger.append(
      "policy",
      {
        toolName: call.toolName,
        class: verdict.class,
        decision: verdict.decision,
        reason: verdict.reason,
        ...(approvalId ? { approvalId } : {}),
      },
      clock.now(),
    );
    if (verdict.decision === "refuse") {
      history.push({
        toolName: call.toolName,
        args: call.args,
        ok: false,
        summary: `the runtime tried to run this and the gate refused it: ${verdict.reason}`,
        ledgerRef: `ledger://${ledger.runId}/policy`,
        gate: { decision: "refuse", reason: verdict.reason },
      });
      return false;
    }
    if (approvalId) {
      const summary = summarizeCalls([call]);
      ledger.append("approval_requested", { approvalId, summary, calls: [call] }, clock.now());
      const result = await approver.ask({ approvalId, summary, calls: [call] });
      ledger.append(
        "approval_resolved",
        {
          approvalId,
          decision: result.decision,
          by: result.by,
          at: result.at,
          ...(result.reason ? { reason: result.reason } : {}),
        },
        clock.now(),
      );
      if (result.decision === "approved" && call.toolName === SUITE_TOOL) {
        executionApproved = true;
        suiteDeniedAt = undefined;
      }
      if (result.decision !== "approved") {
        if (call.toolName === SUITE_TOOL)
          suiteDeclined = { approvalId, reason: result.reason ?? "" };
        history.push({
          toolName: call.toolName,
          args: call.args,
          ok: false,
          summary:
            `the reviewer declined the run${result.reason ? `: ${result.reason}` : ""}` +
            (call.toolName === SUITE_TOOL && result.reason ? `. ${SUITE_CHANGE_FIRST}.` : ""),
          ledgerRef: `ledger://${ledger.runId}/approval/${approvalId}`,
          gate: { decision: "denied", reason: result.reason ?? "approval denied" },
        });
        return false;
      }
    }
    const target = splitQualified(call.toolName);
    if (!target) return false;
    const startedAt = clock.now();
    const callEvent = ledger.append(
      "call",
      {
        server: target.server,
        toolName: target.name,
        args: call.args,
        startedAt,
        origin: "runtime",
        ...(why ? { why } : {}),
      },
      startedAt,
    );
    let ok = false;
    let result: unknown;
    let artefacts: string[] = [];
    try {
      const r = await tools.call(target.server, target.name, call.args);
      ok = r.ok;
      result = r.result;
      artefacts = r.artefacts;
    } catch (e) {
      result = { message: (e as Error).message };
    }
    const endedAt = clock.now();
    const obs = ledger.append(
      "observation",
      { eventIdOfCall: callEvent.eventId, ok, result, artefacts, durationMs: endedAt - startedAt },
      endedAt,
    );
    history.push({
      toolName: call.toolName,
      args: call.args,
      ok,
      summary: compactResult(result, STEP_CHARS),
      ledgerRef: `ledger://${ledger.runId}/${obs.eventId}`,
    });
    return ok;
  }

  /** Triage whatever the last run produced, and note what it asks for. */
  async function triageNow(): Promise<void> {
    if (!skill.verifier.triage) return;
    const triaged = await skill.verifier.triage({
      events: ledger.read(),
      workspaceDir: deps.workspaceDir,
    });
    if (!triaged) return;
    ledger.append("triage", triaged, clock.now());
    runLevel = triaged.runLevel;
    const action = triageAction(triaged);
    // The latest triage is the one that stands. When the runtime runs the
    // suite twice before the model's turn (the first failure, run again), the
    // first report's "run it again unchanged" must not sit beside the second
    // report's verdicts: that run has been made.
    const kept = (gaps ?? []).filter((g) => !triageNotes.includes(g));
    triageNotes = action.notes;
    gaps = kept.length + action.notes.length > 0 ? [...kept, ...action.notes] : undefined;
  }

  /**
   * Put calls to the reviewer once, and execute them if approved. Used only at
   * the END of a run — for held bugs and for the run report — where there is no
   * model turn left to feed a refusal back to.
   */
  async function askThenExecute(proposed: ProposedCall[], note: string): Promise<void> {
    // As in runtimeCall: the end of a run is judged against the whole toolset.
    const toolOf = (name: string) => byName.get(name) ?? skillTools.get(name);
    const calls = proposed.map((c) => withRuntimeArgs(c, toolOf(c.toolName)));
    const approvalId = approvalIdFor(++approvals);
    const verdicts = calls.map((call) => ({
      call,
      v: gate.judge(call, toolOf(call.toolName)),
    }));
    for (const { call, v } of verdicts) {
      ledger.append(
        "policy",
        {
          toolName: call.toolName,
          class: v.class,
          decision: v.decision === "refuse" ? "refuse" : "ask",
          reason: v.reason,
          ...(v.decision === "refuse" ? {} : { approvalId }),
        },
        clock.now(),
      );
    }
    const askable = verdicts.filter((x) => x.v.decision !== "refuse").map((x) => x.call);
    if (askable.length === 0) return;
    const summary = summarizeCalls(askable);
    ledger.append("approval_requested", { approvalId, summary, calls: askable }, clock.now());
    const result = await approver.ask({ approvalId, summary, calls: askable, note });
    ledger.append(
      "approval_resolved",
      {
        approvalId,
        decision: result.decision,
        by: result.by,
        at: result.at,
        ...(result.reason ? { reason: result.reason } : {}),
      },
      clock.now(),
    );
    if (result.decision !== "approved") return;

    for (const call of askable) {
      const target = splitQualified(call.toolName);
      if (!target) continue;
      const startedAt = clock.now();
      const callEvent = ledger.append(
        "call",
        { server: target.server, toolName: target.name, args: call.args, startedAt },
        startedAt,
      );
      let ok = false;
      let r: unknown;
      let artefacts: string[] = [];
      try {
        const out = await tools.call(target.server, target.name, call.args);
        ok = out.ok;
        r = out.result;
        artefacts = out.artefacts;
      } catch (e) {
        r = { message: (e as Error).message };
      }
      const endedAt = clock.now();
      ledger.append(
        "observation",
        {
          eventIdOfCall: callEvent.eventId,
          ok,
          result: r,
          artefacts,
          durationMs: endedAt - startedAt,
        },
        endedAt,
      );
    }
  }

  /** The approval an earlier runtime call to this same tool was covered by, if any. */
  function coveringApproval(toolName: string): string | undefined {
    const target = splitQualified(toolName);
    if (!target) return undefined;
    for (const e of [...ledger.read()].reverse()) {
      if (e.kind !== "call") continue;
      const p = e.payload as unknown as Record<string, unknown>;
      if (p["server"] !== target.server || p["toolName"] !== target.name) continue;
      const m = /covered by approval (\S+)/.exec(String(p["why"] ?? ""));
      if (m?.[1]) return m[1];
    }
    return undefined;
  }

  /** The run report, posted by the runtime once everything else is over. */
  async function postFinalReport(status: RunStatus): Promise<void> {
    if (!skill.finalReport) return;
    const agentNote = notes[notes.length - 1];
    const call = skill.finalReport(ledger.read(), {
      runId: ledger.runId,
      status,
      ...(agentNote ? { agentNote } : {}),
    });
    if (!call) return;
    // The Jira QA record's results were promised in the design approval
    // ("…and this run's results there at the end"): post them under it.
    const covering = coveringApproval(call.toolName);
    if (covering) {
      await runtimeCall(call.toolName, call.args, `covered by approval ${covering}`, {
        coveredBy: covering,
      });
      return;
    }
    await askThenExecute(
      [call],
      "The run is over. This is its report, composed from the ledger, for the story's discussion.",
    );
  }

  const finish = async (status: RunStatus, summary: string): Promise<LoopResult> => {
    // Execution is over, whatever the reason: now, and only now, is there a
    // final result to judge a proposed bug against.
    if (status !== "error") {
      const filedBefore = bugsFiled(ledger.read());
      try {
        await settleDeferredBugs();
      } catch {
        /* a failure here must not lose the end-of-run record */
      }
      // A run may end "done" with red tests because bugs about them were held
      // for the reviewer (verify/story-to-tests.ts). If none was filed — every
      // one denied, or dropped against the final result — the tests are red
      // with nothing reported, and the run did not finish.
      if (
        status === "done" &&
        heldAtEnd &&
        bugsFiled(ledger.read()) === filedBefore &&
        !finalRunGreen(ledger.read())
      ) {
        status = "blocked";
        summary =
          "the suite is red and none of the bugs proposed for its failing tests was filed; " +
          "the failures stay with the reviewer";
      }
      // Last of all, so the report can say how the bug decision went.
      try {
        await postFinalReport(status);
      } catch {
        /* likewise */
      }
    }
    ledger.append(
      "end",
      {
        status,
        summary,
        exitCode: EXIT_CODES[status],
        ...(reserve ? { budget: { reserve, used: usedBy } } : {}),
        ...(splitSeen || agentBudgets ? { agents: usedByAgent } : {}),
      },
      clock.now(),
    );
    ledger.writeSummary(renderMarkdown(ledger.read()));
    return {
      status,
      exitCode: EXIT_CODES[status],
      summary,
      runId: ledger.runId,
      events: ledger.read().length,
    };
  };

  try {
    // ---- request -----------------------------------------------------------
    const text = deps.requestText;
    ledger.append(
      "request",
      {
        text,
        skill: skill.name,
        configHash: `sha256:${sha256(JSON.stringify(config))}`,
        ...(deps.versions ? { versions: deps.versions } : {}),
        ...(deps.project ? { project: deps.project } : {}),
      },
      clock.now(),
    );

    // Tools visible to this skill only.
    const all = await tools.listTools();
    const allowed = new Set(skill.allowedTools);
    const visible: ToolDescriptor[] = all.filter((t) => allowed.has(`${t.server}.${t.name}`));
    byName = new Map<string, ToolDescriptor>(visible.map((t) => [`${t.server}.${t.name}`, t]));
    skillTools = new Map(byName);
    // Primary sources are what the job is ABOUT — the story, a file, a parsed
    // feature — so they get a much larger window than a step result.
    const sourceTools = new Set(skill.sourceTools ?? []);

    // ---- preflight ---------------------------------------------------------
    // Context the RUNTIME gathers, before the model's first turn.
    //
    // A skill can name reads that must happen on every run; asking the model to
    // make them proved unreliable (it read the story and the comments, took the
    // open bugs' ids without reading one, and skipped the epic and the tasks).
    // Each read below is judged by the gate and written to the ledger exactly
    // like a model-proposed call; only a `read`-class tool that the gate would
    // execute is allowed, so preflight can observe and never act.
    if (skill.preflight) {
      const read: PreflightRead = async (toolName, requested, readOpts) => {
        let args = requested;
        const tool = byName.get(toolName);
        const call = withRuntimeArgs({ toolName, args }, tool);
        args = call.args;
        const judged = gate.judge(call, tool);
        // A read of an item reached through the story's OWN links — its epic,
        // the epic's other stories, its tasks, its test cases — is allowed even
        // when the item is outside agent.scope.work_items. Bounded three ways:
        // it is a read, it is made by the runtime and not the model, and the
        // item was reached from the in-scope story rather than named freely.
        // Listing every test case id in the config by hand does not scale; they
        // get new ids every run. The model's own calls still obey the scope
        // exactly as written.
        const linkedOverride =
          readOpts?.linkedToStory === true &&
          judged.class === "read" &&
          judged.decision === "refuse" &&
          /not in the allowed work_items/i.test(judged.reason);
        const verdict = linkedOverride
          ? {
              ...judged,
              decision: "execute" as const,
              reason:
                `reached from the in-scope story — its epic, its tasks, its test cases, or the ` +
                `project's own open-bug query (${judged.reason}; runtime reads of linked items are allowed)`,
            }
          : judged;
        const allowed = verdict.decision === "execute" && verdict.class === "read";
        ledger.append(
          "policy",
          {
            toolName,
            class: verdict.class,
            decision: allowed ? "execute" : "refuse",
            reason: allowed
              ? `preflight: ${verdict.reason}`
              : `preflight may only make reads the gate would execute (${verdict.class}/${verdict.decision}): ${verdict.reason}`,
          },
          clock.now(),
        );
        if (!allowed) return { ok: false, result: { message: verdict.reason } };
        const target = splitQualified(toolName);
        if (!target) return { ok: false, result: { message: `not a qualified tool: ${toolName}` } };
        const startedAt = clock.now();
        const callEvent = ledger.append(
          "call",
          { server: target.server, toolName: target.name, args, startedAt },
          startedAt,
        );
        let ok = false;
        let result: unknown;
        try {
          const r = await tools.call(target.server, target.name, args);
          ok = r.ok;
          result = r.result;
        } catch (e) {
          result = { message: (e as Error).message };
        }
        const endedAt = clock.now();
        ledger.append(
          "observation",
          {
            eventIdOfCall: callEvent.eventId,
            ok,
            result,
            artefacts: [],
            durationMs: endedAt - startedAt,
          },
          endedAt,
        );
        // The model re-proposing a read the runtime already made is repetition,
        // not progress, and the stale-cycle detector should see it that way.
        executed.add(`${toolName} ${stableArgs(args)}`);
        if (ok) succeeded++;
        return { ok, result };
      };

      const digest = await skill.preflight(read);
      if (digest) {
        const at = clock.now();
        const callEvent = ledger.append(
          "call",
          {
            server: "aqa",
            toolName: digest.toolName.replace(/^aqa\./, ""),
            args: {},
            startedAt: at,
          },
          at,
        );
        const obs = ledger.append(
          "observation",
          {
            eventIdOfCall: callEvent.eventId,
            ok: true,
            result: {
              kind: "preflight",
              summary: digest.summary,
              text: digest.text,
              ...(digest.facts !== undefined ? { facts: digest.facts } : {}),
            },
            artefacts: [],
            durationMs: 0,
          },
          at,
        );
        sourceTools.add(digest.toolName);
        history.push({
          toolName: digest.toolName,
          ok: true,
          summary: digest.text,
          ledgerRef: `ledger://${ledger.runId}/${obs.eventId}`,
        });
      }
    }

    // ---- route -------------------------------------------------------------
    // The path, chosen by code from what preflight just observed. Recorded
    // before the model has had a turn, so what the run did with the project it
    // found is a fact and not an inference about a prompt.
    let visibleAfterRoute = visible;
    /**
     * The role the previous turn was in, so a change is written down once.
     * Starts as nothing, not as "default": every run records the role its first
     * turn belongs to, so a reader never has to infer which agent acted from
     * the absence of an event.
     */
    let currentRole = "";
    if (skill.route) {
      const decision = skill.route(ledger.read());
      const routeEvent = ledger.append(
        "route",
        {
          path: decision.path,
          reason: decision.reason,
          because: decision.because,
          denied: decision.deny,
        },
        clock.now(),
      );
      if (decision.stop) return finish("blocked", decision.stop);
      if (decision.note)
        history.push({
          toolName: "aqa.route",
          ok: true,
          summary: decision.note,
          ledgerRef: `ledger://${ledger.runId}/${routeEvent.eventId}`,
        });
      if (decision.deny.length > 0) {
        const denied = new Set(decision.deny);
        visibleAfterRoute = visible.filter((t) => !denied.has(`${t.server}.${t.name}`));
        byName = new Map(visibleAfterRoute.map((t) => [`${t.server}.${t.name}`, t]));
      }
    }

    // ---- plan --------------------------------------------------------------
    const planInput = ctx.build({
      request: text,
      skillInstructions: skill.instructions,
      tools: visibleAfterRoute,
      history,
    }).input;
    const plan = await model.plan(planInput);
    const planTokens = tokensAgainstLimit(plan.usage, model.provider);
    tokens += planTokens;
    usedBy.other.tokens += planTokens;
    ledger.append("plan", { steps: plan.steps }, clock.now());

    // ---- cycles ------------------------------------------------------------
    for (;;) {
      if (steps >= config.budgets.steps)
        return finish(
          "budget",
          `step budget of ${config.budgets.steps} exhausted after ${steps} steps`,
        );
      if (tokens >= config.budgets.tokens)
        return finish(
          "budget",
          `token budget of ${config.budgets.tokens} exhausted (${tokens} used)`,
        );
      steps++;

      // ---- a second route, once the design says more is needed ---------------
      const again = skill.reroute?.(ledger.read());
      if (again) {
        ledger.append(
          "route",
          { path: again.path, reason: again.reason, because: again.because, denied: again.deny },
          clock.now(),
        );
        const denied = new Set(again.deny);
        visibleAfterRoute = visible.filter((t) => !denied.has(`${t.server}.${t.name}`));
        byName = new Map(visibleAfterRoute.map((t) => [`${t.server}.${t.name}`, t]));
      }

      // ---- the runtime's own call ------------------------------------------
      // Running the suite is not a decision, so it is not a turn. The skill
      // says WHEN (a design is approved, a spec exists, something changed since
      // the last run); the gate, the approval and the ledger are the same as
      // for any model-proposed call.
      //
      // Twice at most before a turn: the run itself, and — when it is the
      // suite's first failure — the same run again, so the model's first look
      // at a failure is at one that came back.
      for (let i = 0; i < 2; i++) {
        // Declined, and nothing written since: the same files are the same question.
        if (awaitingSuiteChange()) break;
        const auto = skill.autoRun?.(ledger.read());
        if (!auto) break;
        await runtimeCall(auto.toolName, auto.args, auto.why);
        if (suiteDeclined) {
          const declined = suiteDeclined;
          suiteDeclined = undefined;
          const stop = suiteDenial(declined.approvalId, declined.reason);
          if (stop) return finish("blocked", stop);
          break;
        }
        // Triage after it, exactly as after a model-proposed run: the verdicts
        // are what the next turn reads.
        await triageNow();
      }

      // ---- role -----------------------------------------------------------
      // Which agent this turn belongs to, decided from the ledger. A role
      // narrows the tools AND the instructions: the healer is shown five tools
      // and twenty lines, not the whole skill, so the instructions for
      // authoring cannot be read as permission while repairing.
      const repair = roleFor(
        ledger.read(),
        skill.workItem,
        new Set(visibleAfterRoute.map((t) => `${t.server}.${t.name}`)),
      );
      // A turn that is not a repair's belongs to one of the skill's own agents
      // when the skill divides its work (the agent split). A repair comes
      // first, as it always has: a broken locator is the healer's whichever
      // agent the run would otherwise be.
      const staged =
        repair.name === "default" && skill.stage
          ? skill.stage(ledger.read(), { afterGaps: retriedAfterGaps })
          : undefined;
      const role: Role = staged ? (staged as Role) : repair;
      if (staged) splitSeen = true;
      // ---- the reserve ----------------------------------------------------
      // What is kept for the repair stage is not the other stages' to spend:
      // a stage that got stuck used to take the whole budget, and a locator
      // that broke afterwards had no turn left. The check sits here because
      // this is where the turn's role is known. With no reserve set, nothing
      // below changes what a run does.
      const spender = role.name === "heal" ? "heal" : "other";
      if (reserve && spender === "other") {
        const stepsLeft = config.budgets.steps - reserve.heal.steps;
        const tokensLeft = config.budgets.tokens - reserve.heal.tokens;
        if (usedBy.other.steps >= stepsLeft)
          return finish(
            "budget",
            `the stages other than repair have used their ${stepsLeft} of ${config.budgets.steps} steps; ` +
              `${reserve.heal.steps} are kept for the repair stage (agent.budgets.reserve.heal), which has nothing to repair`,
          );
        if (usedBy.other.tokens >= tokensLeft)
          return finish(
            "budget",
            `the stages other than repair have used their ${tokensLeft} of ${config.budgets.tokens} tokens ` +
              `(${usedBy.other.tokens} used); ${reserve.heal.tokens} are kept for the repair stage ` +
              "(agent.budgets.reserve.heal), which has nothing to repair",
          );
      }
      // An agent's own budget, when the project set one: an agent that is
      // stuck ends the run at its limit, not at the run's.
      const mine = (usedByAgent[role.name] ??= { steps: 0, tokens: 0 });
      const cap = agentBudgets?.[role.name];
      if (cap && cap.steps > 0 && mine.steps >= cap.steps)
        return finish(
          "budget",
          `the ${role.name} agent has used its ${cap.steps} steps (agent.budgets.stages.${role.name})`,
        );
      if (cap && cap.tokens > 0 && mine.tokens >= cap.tokens)
        return finish(
          "budget",
          `the ${role.name} agent has used its ${cap.tokens} tokens ` +
            `(${mine.tokens} used; agent.budgets.stages.${role.name})`,
        );
      mine.steps++;
      usedBy[spender].steps++;
      const turnModel = deps.models?.[role.name] ?? model;

      if (role.name !== currentRole) {
        currentRole = role.name;
        ledger.append(
          "agent",
          {
            role: role.name,
            because: role.because || "the skill's own tools and instructions",
            tools: role.tools,
          },
          clock.now(),
        );
      }
      const roleTools =
        role.tools.length === 0
          ? visibleAfterRoute
          : visibleAfterRoute.filter((t) => role.tools.includes(`${t.server}.${t.name}`));
      byName = new Map(roleTools.map((t) => [`${t.server}.${t.name}`, t]));

      const built = ctx.build({
        request: text,
        // A role of the agent split brings its whole brief; heal adds its own
        // to the skill's.
        skillInstructions: role.replaces
          ? role.instructions
          : role.instructions
            ? `${skill.instructions}\n\n${role.instructions}`
            : skill.instructions,
        tools: roleTools,
        history,
        ...(gaps ? { gaps } : {}),
        ...(notes.length > 0 ? { notes } : {}),
      });
      ledger.append("context", built.event, clock.now());

      const decision = await turnModel.decide(built.input);
      const turnTokens = tokensAgainstLimit(decision.usage, turnModel.provider);
      tokens += turnTokens;
      usedBy[spender].tokens += turnTokens;
      mine.tokens += turnTokens;
      if (decision.note) notes.push(decision.note);

      // Goal reached → verify.
      if (decision.calls.length === 0) {
        ledger.append(
          "inference",
          {
            model: turnModel.model,
            ...(turnModel.provider ? { provider: turnModel.provider } : {}),
            promptVersion: turnModel.promptVersion,
            toolName: null,
            args: null,
            usage: decision.usage,
            ...(decision.note ? { note: decision.note } : {}),
          },
          clock.now(),
        );
        // The healer ending its turn is not the run ending. It has said there
        // is no locator to change for the test it was held for; that test goes
        // back to the run's own agent, which can correct it or propose a bug,
        // and the verifier is asked only when that agent has finished.
        if (role.name === "heal" && role.test) {
          ledger.append(
            "agent",
            {
              role: "heal",
              because: `the repair step proposed no change for "${role.test}"`,
              tools: role.tools,
              stoodDown: role.test,
            },
            clock.now(),
          );
          continue;
        }
        // Triage first, and write it down before anything reads it. The
        // verifier then sees the verdicts in `events` like any other fact about
        // the run, rather than being handed them — which is what lets a later
        // attempt compare itself against an earlier one.
        if (skill.verifier.triage) {
          const triaged = await skill.verifier.triage({
            events: ledger.read(),
            workspaceDir: deps.workspaceDir,
          });
          if (triaged) {
            ledger.append("triage", triaged, clock.now());
            runLevel = triaged.runLevel;
          }
        }
        const verdict: VerifyPayload = await skill.verifier.verify({
          events: ledger.read(),
          workspaceDir: deps.workspaceDir,
        });
        ledger.append("verify", verdict, clock.now());
        if (verdict.done)
          return finish("done", closingWords(decision.note ?? "") || "goal verified");
        if (retriedAfterGaps)
          return finish(
            "blocked",
            `verifier gaps remain after retry: ${verdict.gaps.map((g) => g.code).join(", ")}`,
          );
        retriedAfterGaps = true;
        gaps = verdict.gaps.map((g) => `${g.code}: ${g.message}`);
        continue;
      }
      gaps = undefined;

      // One inference event per proposed call (parallel tool use), then gate each.
      // Server-configured defaults are merged FIRST, so the gate judges — and
      // the ledger records — the arguments that will actually be sent.
      const verdicts: Array<{ call: ProposedCall; verdict: GateVerdict }> = [];
      for (const proposed of decision.calls) {
        const tool = byName.get(proposed.toolName);
        const call = withRuntimeArgs(proposed, tool);
        ledger.append(
          "inference",
          {
            model: turnModel.model,
            ...(turnModel.provider ? { provider: turnModel.provider } : {}),
            promptVersion: turnModel.promptVersion,
            toolName: call.toolName,
            args: call.args,
            usage: decision.usage,
            // On the first call of the cycle only: the reasoning belongs to the
            // decision, not to each call it produced.
            ...(decision.note && verdicts.length === 0 ? { note: decision.note } : {}),
          },
          clock.now(),
        );
        // An operation the environment has already refused is refused here,
        // BEFORE the approval batch is assembled — so the reviewer is never
        // asked to approve a call that is known to be dead on arrival.
        const judged = withSnapshotApproval(
          call,
          withRepairApproval(call, withExecutionApproval(call, gate.judge(call, tool)), role.name),
        );
        // A tool the run has but this agent of the split does not: say that,
        // not "unknown tool" — the tool exists, and the model has just read
        // its name in the steps it was given.
        const anothers =
          !tool &&
          role.replaces === true &&
          visibleAfterRoute.some((t) => `${t.server}.${t.name}` === call.toolName);
        const gateVerdict: GateVerdict = anothers
          ? {
              ...judged,
              decision: "refuse",
              reason:
                `${call.toolName} is not one of the ${role.name} agent's tools. It belongs to ` +
                "another agent of this run, and the runtime moves the run there when the record " +
                "shows this part is done. Do your own part with the tools you were given.",
            }
          : judged;
        const quoted = deniedOps.get(operationKey(call.toolName, call.args));
        const unchanged =
          call.toolName === SUITE_TOOL &&
          gateVerdict.decision !== "refuse" &&
          awaitingSuiteChange();
        verdicts.push({
          call,
          verdict: quoted
            ? {
                ...gateVerdict,
                decision: "refuse",
                reason: deniedOperationReason(operationKey(call.toolName, call.args), quoted),
              }
            : unchanged
              ? {
                  ...gateVerdict,
                  decision: "refuse",
                  reason:
                    `the reviewer declined to run the tests and said why: "${suiteDeniedWhy}". ` +
                    "No scenario, test or page object has been written since, so a run now would " +
                    `put the same question again. ${SUITE_CHANGE_FIRST}`,
                }
              : gateVerdict,
        });
      }

      // Stop rule: a cycle whose calls were ALL made before has advanced
      // nothing. Feed that back once, then end the run rather than spending the
      // remaining budget on repetition.
      const signatures = verdicts.map((v) => `${v.call.toolName} ${stableArgs(v.call.args)}`);
      const allRepeats =
        signatures.length > 0 &&
        signatures.every((sig) => executed.has(sig) || refusedAt.get(sig) === succeeded);
      if (allRepeats) {
        staleCycles++;
        if (staleCycles >= MAX_STALE_CYCLES) {
          return finish(
            "blocked",
            `no progress: the same call(s) were proposed ${staleCycles} cycles running (${signatures[0]}). Their results are already in the ledger.`,
          );
        }
        for (const { call } of verdicts) {
          // W24 (F-0109/F-0111/F-0124): six runs ended with the agent, stuck on
          // a failing test, re-reading the same file three cycles running until
          // this guard stopped it. The guard works; the model's response to
          // being stuck is to re-read rather than act. A file read gets a nudge
          // that names the file it already has and says the next call must
          // change something or end the run — a cheap experiment, aimed at the
          // one behaviour the ledgers show, measured in 2.1.0.
          const repeatedRead = /(?:^|\.)read_file$/.test(call.toolName);
          history.push({
            toolName: call.toolName,
            args: call.args,
            ok: false,
            summary: "",
            ledgerRef: `e${ledger.read().length}`,
            gate: {
              decision: "refuse",
              reason: repeatedRead
                ? "you have this file — its content is already in your context, so reading it again " +
                  "cannot tell you anything new. The next call must change something (edit the file, " +
                  "run the suite, propose a bug, file the cases) or end the run and say what is " +
                  "blocking you."
                : "you have already made this exact call and its result is in your context; repeating it cannot change anything — do something different or stop and explain what is blocking you",
            },
          });
        }
        continue;
      }
      staleCycles = 0;

      // A defect claim is never batched with anything else.
      //
      // Approvals are batched per cycle so a reviewer sees one request rather
      // than four (design §7). That is right for four test cases — same kind,
      // same question, one answer. It is wrong the moment a proposed BUG joins
      // them, because the reviewer is then being asked two questions with one
      // key: "may I record what these tests check" and "do you accept that the
      // product is broken". Those carry different stakes and routinely deserve
      // opposite answers.
      //
      // Observed in apr-0001 of run 20260918T231318Z: four sound test cases
      // batched with a bug that turned out to be a test defect. Approving would
      // have filed a false defect; denying threw away four good test cases. The
      // reviewer had no way to answer correctly, which means the gate was not
      // really asking.
      //
      // So a bug in a mixed cycle is refused HERE, with a reason that tells the
      // agent to propose it alone. It costs one cycle and keeps the loop's
      // one-approval-per-cycle shape intact.
      // Skill-specific refusals decided from what the run has already seen.
      if (skill.refuse) {
        const seen = ledger.read();
        for (const v of verdicts) {
          if (v.verdict.decision === "refuse") continue;
          const reason = skill.refuse(v.call, seen);
          if (reason) v.verdict = { ...v.verdict, decision: "refuse", reason };
        }
      }

      // Bugs wait for the end of the run.
      //
      // A proposal made mid-run is recorded and held; it is put to a human
      // after execution finishes, and only if its test is still failing then
      // (`settleDeferredBugs`). The agent is told so and carries on.
      for (const v of verdicts) {
        if (v.verdict.decision === "refuse" || !isBugCreation(v.call)) continue;
        const title = bugTitle(v.call);
        const already = deferredBugs.some((b) => bugTitle(b) === title);
        if (!already) deferredBugs.push(v.call);
        v.verdict = {
          ...v.verdict,
          decision: "refuse",
          reason: already
            ? `deferred: a bug titled "${title}" is already held for the end of the run — do not propose it again.`
            : `deferred until execution finishes: "${title}" is recorded and will be put to the reviewer ` +
              "at the end of the run, and only if its test is still failing in the final report. " +
              "Carry on with the rest of the suite.",
        };
      }

      // A run that measured nothing cannot claim a defect.
      //
      // When triage returns a contagious verdict — `infrastructure` or
      // `environmental` — the suite did not exercise the application at all, so
      // every failure in it is a statement about the harness. A bug filed from
      // that describes the test environment while pointing at the product, and
      // it lands in a backlog someone has to triage by hand.
      //
      // Observed in run 20260918T233715Z: all ten tests died before loading a
      // page because the Playwright browsers were not installed, and the agent
      // filed a Bug titled "Playwright browser binaries not installed in test
      // environment" whose own body reads "This is NOT an application defect...
      // The application itself was not tested and cannot be judged from this
      // failure." It filed a defect record that argues it is not a defect. The
      // instruction in step 8 did not stop it, so the capability is withdrawn
      // instead: the environment is fixed and the suite re-run, and only then
      // is there anything to have an opinion about.
      if (runLevel) {
        for (const v of verdicts) {
          if (v.verdict.decision === "refuse" || !isBugCreation(v.call)) continue;
          v.verdict = {
            ...v.verdict,
            decision: "refuse",
            reason:
              `triage classified this run "${runLevel}": the suite never exercised the ` +
              "application, so nothing in it is evidence about the product and no bug can be " +
              "raised from it. Report the environment problem and what it blocked in your " +
              "final summary — that reaches a human without putting a false defect in the " +
              "backlog.",
          };
        }
      }

      const mixedBug =
        verdicts.some((v) => v.verdict.decision === "ask" && isBugCreation(v.call)) &&
        verdicts.some((v) => v.verdict.decision === "ask" && !isBugCreation(v.call));
      if (mixedBug) {
        for (const v of verdicts) {
          if (v.verdict.decision !== "ask" || !isBugCreation(v.call)) continue;
          v.verdict = {
            ...v.verdict,
            decision: "refuse",
            reason:
              "a bug must be proposed on its own, not alongside other writes: batching them " +
              "asks the reviewer to answer two different questions with one key. The other " +
              "calls in this cycle are going ahead — propose the bug again by itself.",
          };
        }
      }

      // Every refusal is known by now (gate, skill, bug rules). A refused call
      // may be proposed again once something has happened since.
      verdicts.forEach((v, i) => {
        const sig = signatures[i] as string;
        if (v.verdict.decision === "refuse") refusedAt.set(sig, succeeded);
        else executed.add(sig);
      });
      // The same refusal, again and again, with the arguments reworded each
      // time so no two calls are identical: the repeat rule never fires and the
      // budget goes. 20261018T154651Z proposed a bug eighteen times against one
      // refusal and ended on the token budget. The design has its own count.
      for (const { call, verdict } of verdicts) {
        if (verdict.decision !== "refuse" || call.toolName === "aqa.test_design") continue;
        // A held bug is not stuck: it is waiting for the end of the run.
        if (verdict.reason.startsWith("deferred")) continue;
        const key = `${call.toolName}\u0000${verdict.reason.slice(0, 160)}`;
        const n = (sameRefusal.get(key) ?? 0) + 1;
        sameRefusal.set(key, n);
        if (n >= MAX_SAME_REFUSAL)
          return finish(
            "blocked",
            `no progress: ${call.toolName} was proposed ${n} times and refused each time for the same ` +
              `reason — ${verdict.reason.slice(0, 240)}`,
          );
      }

      // Batch every "ask" in this cycle into ONE approval (design §7).
      const asks = verdicts.filter((v) => v.verdict.decision === "ask");
      let approvalId: string | undefined;
      let approved = true;
      let denialReason = "";
      if (asks.length > 0) approvalId = approvalIdFor(++approvals);

      for (const { verdict } of verdicts) {
        const payload = {
          toolName: verdict.toolName,
          class: verdict.class,
          decision: verdict.decision,
          reason: verdict.reason,
        };
        ledger.append(
          "policy",
          verdict.decision === "ask" && approvalId ? { ...payload, approvalId } : payload,
          clock.now(),
        );
      }

      // Stop rule for the design stage: the same problem on every submission
      // means the agent is not going to fix it; say which, and stop.
      const designVerdict = verdicts.find((v) => v.call.toolName === "aqa.test_design");
      if (designVerdict) {
        const problems =
          designVerdict.verdict.decision === "refuse"
            ? designVerdict.verdict.reason.split("\n- ").slice(1).map(designProblemKey)
            : [];
        for (const k of [...designProblemRuns.keys()])
          if (!problems.includes(k)) designProblemRuns.delete(k);
        for (const k of new Set(problems))
          designProblemRuns.set(k, (designProblemRuns.get(k) ?? 0) + 1);
        const stuck = [...designProblemRuns].find(([, n]) => n >= MAX_SAME_DESIGN_PROBLEM);
        if (stuck)
          return finish(
            "blocked",
            `no progress on the test design: it was sent back ${stuck[1]} times running for the same problem — ${stuck[0]}`,
          );
      }

      if (asks.length > 0 && approvalId) {
        const calls = asks.map((a) => a.call);
        const summary = summarizeCalls(calls);
        ledger.append("approval_requested", { approvalId, summary, calls }, clock.now());
        // What the reviewer needs to know about these calls before deciding —
        // for a test design, which items are already covered by tests on disk.
        const extra = skill.approvalNote?.(calls, ledger.read());
        // For a locator repair: what the two rankers said, and the edit itself.
        const repairs = repairNote(
          asks.filter((a) => a.verdict.reason.startsWith(REPAIR_ASK)).map((a) => a.call),
          ledger.read(),
        );
        // For an approved image: the picture files to look at.
        const pictures = snapshotNote(calls, deps.workspaceDir);
        const note = [extra?.note, repairs, pictures].filter(Boolean).join("\n\n");
        const result = await approver.ask({
          approvalId,
          summary,
          calls,
          ...(note ? { note } : {}),
          ...(extra?.covered ? { covered: extra.covered } : {}),
          ...(extra?.adding ? { adding: extra.adding } : {}),
        });
        // Scenarios the person added to the design they approved (3.2.0): each
        // is put in the call as an item, checked by the skill's design rules,
        // and the call that then executes — and is the record of the approved
        // design — has them. One the rules refuse is left out and said.
        let addedOutcome: ReturnType<NonNullable<typeof skill.withAdded>>["added"] = [];
        if (
          result.decision === "approved" &&
          result.added &&
          result.added.length > 0 &&
          extra?.adding &&
          skill.withAdded
        ) {
          const target = asks.find((a) => a.call.toolName === "aqa.test_design");
          if (target) {
            const merged = skill.withAdded(
              target.call,
              result.added,
              result.by,
              ledger.read(),
              approvalId,
            );
            target.call = { ...target.call, args: merged.call.args };
            addedOutcome = merged.added;
          }
        }
        ledger.append(
          "approval_resolved",
          {
            approvalId,
            decision: result.decision,
            by: result.by,
            at: result.at,
            ...(result.reason ? { reason: result.reason } : {}),
            ...(addedOutcome.length > 0 ? { added: addedOutcome } : {}),
          },
          clock.now(),
        );
        const leftOut = addedOutcome.filter((a) => a.left);
        if (leftOut.length > 0)
          notes.push(
            "The reviewer approved the design and added scenario(s) the design rules did not accept; " +
              "they are NOT in the design and no test is owed for them: " +
              leftOut.map((a) => `"${a.title}" (${a.left})`).join("; "),
          );
        approved = result.decision === "approved";
        denialReason = result.reason ?? "";
        if (approved && calls.some((c) => c.toolName === SUITE_TOOL)) {
          executionApproved = true;
          suiteDeniedAt = undefined;
        }
      }

      // Execute in order; refused/denied calls are fed back to the model as history.
      const approvedAndDone: ProposedCall[] = [];
      for (const { call, verdict } of verdicts) {
        if (verdict.decision === "refuse") {
          history.push({
            toolName: call.toolName,
            args: call.args,
            ok: false,
            summary: `refused by governance gate: ${verdict.reason}`,
            ledgerRef: `ledger://${ledger.runId}/policy`,
            gate: { decision: "refuse", reason: verdict.reason },
          });
          continue;
        }
        if (verdict.decision === "ask" && !approved) {
          history.push({
            toolName: call.toolName,
            args: call.args,
            ok: false,
            summary: denialReason
              ? `approval denied by reviewer: ${denialReason}`
              : "approval denied by reviewer",
            ledgerRef: `ledger://${ledger.runId}/approval/${approvalId}`,
            gate: {
              decision: "denied",
              reason: denialReason ? `approval denied — ${denialReason}` : "approval denied",
            },
          });
          continue;
        }
        const target = splitQualified(call.toolName)!; // gate refused unknown tools already
        const startedAt = clock.now();
        const callEvent = ledger.append(
          "call",
          { server: target.server, toolName: target.name, args: call.args, startedAt },
          startedAt,
        );
        let ok = false;
        let result: unknown;
        let artefacts: string[] = [];
        try {
          const r = await tools.call(target.server, target.name, call.args);
          ok = r.ok;
          result = r.result;
          artefacts = r.artefacts;
        } catch (e) {
          ok = false;
          result = { message: (e as Error).message };
        }
        const endedAt = clock.now();
        const obs = ledger.append(
          "observation",
          {
            eventIdOfCall: callEvent.eventId,
            ok,
            result,
            artefacts,
            durationMs: endedAt - startedAt,
          },
          endedAt,
        );
        // A failure the environment will repeat for any arguments closes the
        // operation for the rest of the run, and the model is told so in the
        // same breath as the failure — otherwise it does the reasonable thing
        // and tries again with different arguments (observed: four times).
        if (verdict.decision === "ask" && ok) approvedAndDone.push(call);
        const refusedForever = ok ? undefined : authorizationFailure(result);
        const opKey = operationKey(call.toolName, call.args);
        if (refusedForever) deniedOps.set(opKey, refusedForever);
        history.push({
          toolName: call.toolName,
          args: call.args,
          ok,
          summary: refusedForever
            ? deniedOperationReason(opKey, refusedForever)
            : compactResult(result, sourceTools.has(call.toolName) ? SOURCE_CHARS : STEP_CHARS),
          ledgerRef: `ledger://${ledger.runId}/${obs.eventId}`,
        });

        // A call that CHANGED something invalidates the repeat memo: running
        // the same suite again after editing a spec is the same call with a
        // different meaning, and refusing it strands the agent — observed, with
        // the model rewriting the file thirteen times trying to get a re-run
        // past the rule.
        const changedTheWorld =
          artefacts.length > 0 || (byName.get(call.toolName)?.policyClass ?? "read") !== "read";
        if (ok) succeeded++;
        if (ok)
          for (const k of [...sameRefusal.keys()])
            if (k.startsWith(`${call.toolName}\u0000`)) sameRefusal.delete(k);
        if (ok && changedTheWorld) executed.clear();
      }

      // What the approval just given also covers — e.g. posting the approved
      // test cases to the story's QA sub-task — done now, without asking again.
      if (approved && approvalId && approvedAndDone.length > 0 && skill.afterApproved) {
        for (const follow of skill.afterApproved(approvedAndDone, ledger.read()))
          await runtimeCall(follow.toolName, follow.args, `covered by approval ${approvalId}`, {
            coveredBy: approvalId,
          });
      }

      // If a denied approval blocked every call this cycle and nothing else can happen, stop.
      //
      // With ONE exception: the test design exists to be reviewed, and a
      // reviewer saying "not like that" is the mechanism working, not the run
      // failing. Denying a design ended the run outright (20260925T194528Z) —
      // the reviewer rejected one hedged expectation and lost the whole run,
      // which teaches a reviewer to approve rather than to read. A denied design
      // goes back to the model with the reason, twice; a third denial stops the
      // run, because by then the disagreement is not something another draft
      // settles.
      if (asks.length > 0 && !approved && asks.length === verdicts.length) {
        const allDesign = asks.every((a) => a.call.toolName === "aqa.test_design");
        // A denied locator repair is the reviewer answering the question they
        // were asked, not the run failing: the test stays failing, the heal
        // role ends for it (`roleFor`), and the rest of the run goes on.
        const allRepairs = asks.every((a) => a.verdict.reason.startsWith(REPAIR_ASK));
        // The same for an image a person declined as the approved one: the
        // visual test stays failing and is reported; the rest of the run goes on.
        const allSnapshots = asks.every((a) => a.call.toolName === SNAPSHOT_TOOL);
        // And for the suite's first run, when the reviewer says what is wrong:
        // the correction goes to the agent and the question comes back after
        // the change (`suiteDenial`).
        const allSuite = asks.every((a) => a.call.toolName === SUITE_TOOL);
        const suiteStop =
          allSuite && approvalId && denialReason.trim()
            ? suiteDenial(approvalId, denialReason)
            : undefined;
        if (allSuite && denialReason.trim() && !suiteStop) {
          notes.push(
            `The reviewer DECLINED to run the tests: ${denialReason}. ${SUITE_CHANGE_FIRST}. ` +
              "Change what was objected to and keep the rest.",
          );
        } else if (suiteStop) {
          return finish("blocked", suiteStop);
        } else if (allSnapshots) {
          notes.push(
            `The reviewer DENIED the image${
              denialReason ? `: ${denialReason}` : ""
            }. Do not ask for it again and do not change the test to pass without it. ` +
              "Leave the visual test failing; it is reported as it stands.",
          );
        } else if (allRepairs) {
          notes.push(
            `The reviewer DENIED the locator repair${
              denialReason ? `: ${denialReason}` : ""
            }. Do not change that locator again. Leave the test failing; it is reported as it stands.`,
          );
        } else if (allDesign && designDenials < MAX_DESIGN_DENIALS) {
          designDenials++;
          notes.push(
            `The reviewer DENIED the test design${
              denialReason ? `: ${denialReason}` : ""
            }. Revise it and submit again — change what was objected to, keep the rest.`,
          );
        } else {
          return finish(
            "blocked",
            allDesign
              ? `the test design was denied ${designDenials + 1} times${
                  denialReason ? ` (last reason: ${denialReason})` : ""
                } — a person and the runtime disagree about what these tests should check, and that is not something another draft settles`
              : `approval ${approvalId} denied by reviewer`,
          );
        }
      }

      // ---- triage ----------------------------------------------------------
      // After every cycle, not only when the model says it is finished.
      //
      // The first version of this ran inside the verifier, which the loop only
      // reaches once the model declares the goal reached. On a run where the
      // model keeps repairing, that moment never comes: run
      // 20260918T154354Z-1f5d7538 spent 33 inferences, four suite runs and
      // fifteen rewrites of one spec without producing a single triage event.
      // A stop rule that can only speak after the loop has ended is not a stop
      // rule, so it speaks here instead.
      //
      // It is cheap — a file hash, and a no-op when the report has not changed
      // since the last verdict — so the loop does not need to know which tool
      // produces a report or when.
      // Triage never ends the run. It asks for a re-run the first time, and
      // after that tells the agent what is off limits and what to propose.
      // Whether a persistent failure is a defect is a person's call, put to
      // them as an approval — not a rule decided here.
      await triageNow();
    }
  } catch (e) {
    return finish("error", (e as Error).message);
  }
}

/**
 * A proposal to CREATE a Bug — the one call that must never share an approval.
 *
 * Matched on the action and the work item type rather than the tool name alone:
 * `ado.wit_work_item_write` is also how a run would create anything else, and
 * the manifest already confines it to "create" + "Bug". This is the loop
 * recognising the same shape so it can keep the question separate.
 */
/** Bug creations that went through, counted from the ledger. */
function bugsFiled(events: AnyRunEvent[]): number {
  return completedCalls(events).filter(
    (c) => c.ok && isBugCreate({ toolName: c.toolName, args: c.args }),
  ).length;
}

/** Whether the last unfiltered suite run was green. */
function finalRunGreen(events: AnyRunEvent[]): boolean {
  return asRecord(lastFullRun(events)?.result)?.["green"] === true;
}

function isBugCreation(call: ProposedCall): boolean {
  // Either tracker: a Jira bug is held and asked about exactly like an ADO one.
  return isBugCreate(call);
}

/**
 * The arguments that will actually be sent: runtime defaults, then the model's
 * arguments, then the runtime's PINNED arguments — which win.
 *
 * Done before the gate sees the call, so the policy decision, the approval
 * prompt and the ledger all describe what is sent rather than what was asked.
 */
export function withRuntimeArgs(
  proposed: ProposedCall,
  tool: ToolDescriptor | undefined,
): ProposedCall {
  if (!tool?.defaultArgs && !tool?.pinnedArgs) return proposed;
  return {
    toolName: proposed.toolName,
    args: { ...(tool.defaultArgs ?? {}), ...proposed.args, ...(tool.pinnedArgs ?? {}) },
  };
}

/**
 * A run's closing summary, without the words a model says to itself before it:
 * "No further tool calls." (run 20261208T162208Z-dd6ddce6) and "Stopping here."
 * (20261208T205006Z-b64f5142) opened the summary a person reads on the run's
 * page and in the tracker. Only those openings are taken off; the rest is the
 * model's own account, unchanged.
 */
export function closingWords(note: string): string {
  return note
    .replace(/^\s*(?:(?:no further tool calls(?: are needed)?|stopping here)\s*[.:!]\s*)+/i, "")
    .trim();
}
