/**
 * The agent split (3.0.0): author, implement, execute and defect, beside heal.
 *
 * ── What it is ──
 * `roles.ts` took the repair of a locator out of the one long brief and gave
 * it its own tools and instructions. This does the same for the rest of the
 * story → tests skill. Which agent a turn belongs to is decided here, in code,
 * from what the run has recorded — an approved design, a full run of the
 * suite, the verdicts on its failures — and never by the model. Each change is
 * an `agent` event, exactly as it is for heal.
 *
 * ── What it is not ──
 * It is not a second gate. Every call is still judged by the same gate, the
 * same rules and the same approvals; an agent that is not shown a tool cannot
 * call it, and that is all a role adds. It is off unless the project asks for
 * it (`agent.agents: split`): a run without the key has one agent and heal, as
 * before, and reads the brief it always read.
 *
 * ── The one way back ──
 * A role can be wrong about what the run needs: the verifier may ask for
 * something the agent in force has no tool for (that is how the heal role once
 * ended three runs — see `roles.ts`). So when the verifier has sent the run
 * back with gaps, the single retry it allows is given to the skill's own role,
 * with every tool, and the `agent` event says so.
 */

import type { AnyRunEvent } from "../types.js";
import { asArray, asRecord } from "../verify/evidence.js";
import { approvedDesign } from "../design/test-design.js";
import { bugIsAbout, lastFullRun, ownTestTitles } from "../triage/settle.js";
import { exhaustedTests, quarantinedTitles, titleOf } from "../triage/quarantine.js";
import type { Role } from "./roles.js";

export const STAGE_ROLES = ["author", "implement", "execute", "defect"] as const;
export type StageRole = (typeof STAGE_ROLES)[number];

export { AGENT_NAMES, type AgentName } from "./names.js";

export function isStageRole(v: string): v is StageRole {
  return (STAGE_ROLES as readonly string[]).includes(v);
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

/** Reads every agent has: the story, the files, what earlier runs and documents say. */
const READS = [
  "ado.wit_work_item",
  "ado.wit_query",
  "jira.get_issue",
  "jira.list_comments",
  "jira.search",
  "aqa.run_summary",
  "aqa.defect_context",
  "fs.read_file",
  "fs.list_dir",
  "pw.list_tests",
  "bdd2pw.analyze",
  "docs.search",
  "memory.recall",
];

/** Looking at the application: nothing here operates it. */
const LOOK = [
  "playwright.browser_navigate",
  "playwright.browser_snapshot",
  "playwright.browser_find",
  "playwright.browser_take_screenshot",
  "playwright.browser_console_messages",
];

const BUGS = ["ado.wit_work_item_write", "jira.create_bug"];

/** The tracker's record of the work: test cases, plans, suites, the QA record. */
const RECORD = [
  "ado.testplan",
  "ado.testplan_test_plan_write",
  "ado.testplan_test_suite_write",
  "ado.testplan_test_case_write",
  "ado.wit_work_item_comment_write",
  "jira.record_qa",
];

const OWN: Record<StageRole, readonly string[]> = {
  // Designs. Cannot write a file, run the suite or file a bug.
  author: [
    ...LOOK,
    "aqa.test_design",
    "tcg.generate_cases",
    "synthdata.examples",
    "synthdata.generate",
  ],
  // Writes the scenarios and the tests. Cannot change the design or file a bug.
  implement: [
    ...LOOK,
    "fs.write_file",
    "fs.replace_in_file",
    "bdd2pw.scaffold",
    "pw.run_tests",
    "tcg.generate_cases",
    "synthdata.examples",
    "synthdata.generate",
  ],
  // Works the results out. Cannot change the design or regenerate the spec.
  // It may propose a bug: triage tells it to, for a test it has shown to be
  // right (`triageAction`), and a proposal is held to the end of the run
  // whoever makes it. It also holds the tracker's record, because a green
  // suite is its to close: in the real runs replayed when this was written, a
  // suite went green and the same agent then corrected a test that passed but
  // did not match its design, and only after that recorded the cases. Green is
  // not the end of the editing, so no agent without an edit tool can be given
  // a green run.
  execute: [
    ...LOOK,
    "fs.write_file",
    "fs.replace_in_file",
    "aqa.heal_locator",
    "pw.run_tests",
    "pw.approve_snapshots",
    "synthdata.generate",
    ...BUGS,
    ...RECORD,
  ],
  // The record. Cannot edit a file or run the suite.
  defect: [...BUGS, ...RECORD],
};

/**
 * The tools of one agent, out of the tools the skill allows — in the skill's
 * own order, so the list a model reads is ordered as it always was.
 */
export function stageTools(stage: StageRole, allowed: readonly string[]): string[] {
  const mine = new Set([...READS, ...OWN[stage]]);
  return allowed.filter((t) => mine.has(t));
}

// ---------------------------------------------------------------------------
// Instructions
// ---------------------------------------------------------------------------

/** Where the skill's brief divides. Each is the first words of a line of it. */
const MARKS = {
  method: "METHOD",
  author: "1. START FROM THE STORY CONTEXT",
  implement: "2. ONE FEATURE FILE PER EPIC",
  todo: "4. Implement the steps bdd2pw left as TODO",
  failure: "4g. READ THE PAGE THE FAILURE HANDS YOU.",
  bug: "8. IF IT STILL FAILS THE SECOND TIME",
  tail: "7. DO NOT POST A RUN REPORT",
} as const;

/** Where the tracker's record begins inside the bug step; one of the two, by tracker. */
const RECORD_MARKS = [
  "   THE GRAIN IS ONE CASE PER ACCEPTANCE CRITERION",
  "   NOTHING ELSE IS RECORDED IN JIRA",
];

export interface BriefParts {
  /** The goal and the definition of done: every agent reads it. */
  head: string;
  /** Steps 1 to 1c: the story context and the design. */
  design: string;
  /** Steps 2 to 3: the feature file and the generated spec. */
  write: string;
  /** Steps 4 to 4f: implementing a step, and what a test may assert. */
  body: string;
  /** Steps 4g to 7: a failure, a repair, a re-run. */
  failures: string;
  /** Step 8, the bug. */
  bug: string;
  /** The tracker's record: test cases, or the note that Jira keeps none. */
  record: string;
  /** The report, the calling convention and the working rules: every agent reads it. */
  tail: string;
}

/**
 * The skill's brief, divided at its own step headings. Nothing is rewritten:
 * the parts joined in order are the brief, character for character.
 *
 * Undefined when a heading is missing or out of order — the brief was changed
 * without this being changed with it. The skill then offers no split and the
 * run has one agent, which is the safe reading of "I cannot tell where the
 * parts are".
 */
export function briefParts(full: string): BriefParts | undefined {
  const at = (mark: string, from: number): number => {
    const i = full.indexOf(`\n${mark}`, from);
    return i < 0 ? -1 : i + 1;
  };
  const method = at(MARKS.method, 0);
  const author = method < 0 ? -1 : at(MARKS.author, method);
  const implement = author < 0 ? -1 : at(MARKS.implement, author);
  const todo = implement < 0 ? -1 : at(MARKS.todo, implement);
  const failure = todo < 0 ? -1 : at(MARKS.failure, todo);
  const bug = failure < 0 ? -1 : at(MARKS.bug, failure);
  const tail = bug < 0 ? -1 : at(MARKS.tail, bug);
  if (tail < 0) return undefined;
  let record = tail;
  for (const m of RECORD_MARKS) {
    const i = full.indexOf(`\n${m}`, bug);
    if (i >= 0 && i + 1 < tail) record = Math.min(record, i + 1);
  }
  return {
    head: full.slice(0, author),
    design: full.slice(author, implement),
    write: full.slice(implement, todo),
    body: full.slice(todo, failure),
    failures: full.slice(failure, bug),
    bug: full.slice(bug, record),
    record: full.slice(record, tail),
    tail: full.slice(tail),
  };
}

const SHARED = `The runtime chooses which agent works, from what the run has recorded. You do
not choose, and saying that another agent should take over changes nothing: do
your part, and the run moves on by itself when the record shows it is done.
The steps below keep the numbers they have in the whole method; a step that is
not printed here is another agent's work.`;

const INTRO: Record<StageRole, (o: { ado: boolean }) => string> = {
  author: () => `YOU ARE THE AUTHOR AGENT, one of five that share this run.
${SHARED}

YOUR PART: read the story context and have a test design approved (steps 1 to
1c). You have no tool that writes a file, runs the suite or files a bug. When a
person has approved the design, the implement agent writes the tests from it.`,
  implement: () => `YOU ARE THE IMPLEMENT AGENT, one of five that share this run.
${SHARED}

YOUR PART: the approved design is in your history. Write this story's scenarios,
generate the spec and implement what the generator left (steps 2 to 4f). You
cannot change the design and you cannot file a bug. The runtime runs the suite
once this story's tests exist; the execute agent takes the result.`,
  execute: ({ ado }) => `YOU ARE THE EXECUTE AGENT, one of five that share this run.
${SHARED}

YOUR PART: the suite has run. Make each failing or unimplemented test of this
story right (steps 4 to 7), and where a test is right and the product is not,
propose a bug as step 8 says. You cannot change the design or regenerate the
spec. When the suite is green${
    ado ? ", record the test cases as the last step below says, then" : ""
  } stop calling tools; and stop when nothing is left that you can put right.`,
  defect: ({ ado }) => `YOU ARE THE DEFECT AGENT, one of five that share this run.
${SHARED}

YOUR PART: nothing is left to repair. Every failing test of this story is
quarantined, has used its repairs, or already has a bug proposed. What is left
is the record: a bug for each failing test that has none (step 8)${
    ado
      ? `, and the test cases in Azure DevOps. Before you create a case, read
the cases already linked to the story (ado.wit_work_item, action "get_batch"),
so you create only what is missing`
      : ""
  }. You cannot edit a file or run the suite: a test you think is wrong is
not yours to change, so say so in your closing note. If nothing is owed, stop
calling tools.`,
};

/** The whole brief of one agent: the shared head, its own steps, the shared tail. */
export function stageInstructions(stage: StageRole, parts: BriefParts, ado: boolean): string {
  const steps: Record<StageRole, string> = {
    author: parts.design,
    implement: parts.write + parts.body,
    // The execute agent implements what the generator left and repairs what
    // fails, so it reads what a test may assert as well as what to do with a
    // failure, and the bug step for the test that turns out to be right.
    execute: parts.body + parts.failures + parts.bug + parts.record,
    defect: parts.bug + parts.record,
  };
  return `${parts.head}${INTRO[stage]({ ado })}\n\n${steps[stage]}${parts.tail}`;
}

// ---------------------------------------------------------------------------
// Which agent
// ---------------------------------------------------------------------------

export interface StageOptions {
  /** `agent.test_types` is set: a design must be approved before anything is written. */
  designInScope: boolean;
  /** The tracker keeps test cases the run records (Azure DevOps). */
  recordsCases: boolean;
  workItem?: string;
  /**
   * Approved design items with no test on disk, as the skill reads them (the
   * same reading that holds the suite's first run back). While there are any,
   * the tests are still being written, whatever the suite last said.
   */
  untested?: readonly string[];
}

/** Bugs proposed in this run and held for its end, by title (see the loop's `deferredBugs`). */
function heldBugTitles(events: AnyRunEvent[]): string[] {
  const out: string[] = [];
  for (const e of events) {
    if (e.kind !== "policy") continue;
    const reason = String(asRecord(e.payload as unknown)?.["reason"] ?? "");
    const m = /^deferred until execution finishes: "(.*)" is recorded/s.exec(reason);
    if (m?.[1]) out.push(m[1]);
  }
  return out;
}

/**
 * Which of the four agents the run needs now, and the observation that says so.
 *
 *   author     a design is required and none is approved
 *   implement  the suite has not run in full since the plan was last decided,
 *              or an approved design item still has no test
 *   execute    the suite has run: a test of this story is failing or
 *              unimplemented and can still be put right, or the suite is green
 *   defect     tests fail and none can be put right: each is quarantined, out
 *              of repairs or has a bug proposed
 */
export function stageFor(
  events: AnyRunEvent[],
  o: StageOptions,
): { name: StageRole; because: string } {
  if (o.designInScope && !approvedDesign(events))
    return { name: "author", because: "no test design is approved yet" };

  let lastRoute = -1;
  for (const e of events) if (e.kind === "route") lastRoute = e.eventId;
  const full = lastFullRun(events);
  if (!full) return { name: "implement", because: "the suite has not run in full in this run" };
  if (full.eventId < lastRoute)
    return {
      name: "implement",
      because: "the plan changed after the last full run of the suite, and it has not run since",
    };

  if (o.untested && o.untested.length > 0)
    return {
      name: "implement",
      because: `${o.untested.length} approved design item(s) have no test yet (${o.untested
        .slice(0, 6)
        .join(", ")})`,
    };

  const result = asRecord(full.result) ?? {};
  const own = o.workItem !== undefined ? ownTestTitles(events, o.workItem) : undefined;
  const failing = asArray(result["failures"])
    .map((f) => String(asRecord(f)?.["title"] ?? "").trim())
    .filter((t) => t !== "" && (!own || own.has(t)));
  const unfinished = asArray(result["unimplemented"]).length + Number(result["skipped"] ?? 0);

  const quarantined = quarantinedTitles(events);
  const exhausted = new Set([...exhaustedTests(events)].map(titleOf));
  const held = heldBugTitles(events);
  const repairable = failing.filter(
    (t) =>
      !quarantined.has(titleOf(t)) &&
      !exhausted.has(titleOf(t)) &&
      !held.some((b) => bugIsAbout(b, t, failing)),
  );
  if (repairable.length > 0)
    return {
      name: "execute",
      because:
        `${repairable.length} failing test(s) of this story can still be put right, ` +
        `the first "${repairable[0] as string}"`,
    };
  if (unfinished > 0)
    return {
      name: "execute",
      because: `${unfinished} test(s) in the last full run are skipped or not implemented`,
    };
  if (failing.length > 0)
    return {
      name: "defect",
      because:
        `${failing.length} test(s) of this story fail and none can be repaired further: each is ` +
        "quarantined, has used its repairs, or has a bug proposed",
    };
  return { name: "execute", because: "the suite is green for this story" };
}

/**
 * The role of this turn, for the loop. `afterGaps`: the verifier has sent the
 * run back, and this is its one retry — which goes to the skill's own role.
 */
export function stageRole(
  events: AnyRunEvent[],
  o: StageOptions & {
    parts: BriefParts;
    /** The tools the skill allows. */
    allowed: readonly string[];
    afterGaps: boolean;
  },
): Role {
  if (o.afterGaps)
    return {
      name: "default",
      tools: [],
      instructions: "",
      because:
        "the verifier sent the run back with gaps; the retry has every tool of the skill, " +
        "so no gap is out of its reach",
    };
  const stage = stageFor(events, o);
  return {
    name: stage.name,
    tools: stageTools(stage.name, o.allowed),
    instructions: stageInstructions(stage.name, o.parts, o.recordsCases),
    replaces: true,
    because: stage.because,
  };
}
