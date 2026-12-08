/**
 * Roles: which agent the run is being, decided by code from the ledger.
 *
 * ── Why a role rather than a skill ──
 * One model has been carrying a 9,800-token instruction set covering design,
 * BDD vocabulary, page objects, healing, triage and bug filing, and re-reading
 * all of it on every turn. Most of it is irrelevant to the turn in front of it.
 * Worse, the instructions for one job are available as excuses in another: the
 * run that softened a quarantined test had "the pipeline is feature →
 * scaffold → implement" in front of it while trying to repair a locator.
 *
 * A role narrows BOTH halves at once: the tools the model is shown and the
 * instructions it is given. It is chosen here, in code, from what the run has
 * observed — never by the model electing to be something else — and each change
 * is an `agent` event in the ledger, so a replay says which agent did what.
 *
 * This is the first slice: `heal`, the smallest and most dangerous job, where a
 * model with the whole instruction set kept reaching for the wrong half of it.
 * Everything else stays with the default role, whose tools and instructions are
 * the skill's own.
 */

import type { AnyRunEvent } from "../types.js";
import { asArray, asRecord, completedCalls, successful } from "../verify/evidence.js";
import { CATCHES, stuckAction } from "../heal/locator.js";
import { deniedRepairs } from "../heal/repair-approval.js";
import { ownTestTitles } from "../triage/settle.js";
import {
  isPartialRead,
  otherStoryScenarios,
  otherStoryTestTitles,
  testBody,
} from "../design/test-design.js";
import { TitleSet } from "../design/titles.js";
import type { TrackerId } from "../design/ids.js";

/**
 * `heal` and `default` are every run's. The other four are the agent split
 * (`stages.ts`), and only a run whose project asks for it ever has them.
 */
export type RoleName = "heal" | "default" | "author" | "implement" | "execute" | "defect";

export interface Role {
  name: RoleName;
  /** Tools this role may see. Empty for `default`, which keeps the skill's list. */
  tools: string[];
  /** Appended to the skill's instructions while the role is active. */
  instructions: string;
  /**
   * The instructions are the role's whole brief, in place of the skill's, not
   * an addition to it. Set by the four roles of the agent split.
   */
  replaces?: boolean;
  /** One line for the ledger and the terminal: why this role, now. */
  because: string;
  /** The heal role: the failing test it is held for. */
  test?: string;
}

/**
 * The healer's whole brief. Twenty-odd lines, because the job is small: read
 * the page the failure handed you, choose a locator you did not invent, change
 * that line, run the test.
 */
const HEAL_INSTRUCTIONS = `YOU ARE THE HEAL AGENT. A test failed on a locator. Your job is that locator and
nothing else.

1. Call aqa.heal_locator with the failing test's title. It reads the page
   snapshot Playwright saved at the failure and returns the controls that were
   really there, as Playwright expressions, ranked against the selector that
   failed.
2. Change the LOCATOR LINE with fs.replace_in_file — never fs.write_file. Pass
   the exact old line as \`old\` and the new one as \`new\`; the edit is refused
   unless that text occurs exactly once, so include a neighbouring line if it
   is ambiguous. Rewriting the whole file means reproducing every line you
   cannot see, and what you fail to reproduce is lost.
   Quote the expression you chose and why. Nothing else may change: not an
   assertion, not a wait, not a comment about what the application "correctly"
   does. A test may be strengthened; it may not be softened.
3. Re-run that one test: pw.run_tests with grep set to its title.
4. If it passes, run the FULL suite — the report and the triage are counted from
   the last unfiltered run, so a filtered green proves nothing on its own.
5. If it still fails on a locator, call aqa.heal_locator again and take the next
   candidate. If it fails for a different reason, say so and stop: that is a new
   failure and not yours.

If aqa.heal_locator says no candidate matches — the control really is absent —
STOP. Do not reach for a selector that merely exists. Say what the page had
instead, and leave the failure standing: an honest red test is the finding.

If the failing test catches its own failure (try/catch, .catch), remove that
fallback FIRST and re-run: until it is gone the snapshot is of the wrong moment
and every conclusion from it is wrong.`;

const HEAL_TOOLS = [
  "aqa.heal_locator",
  "fs.read_file",
  // The edit tool, not the write tool: a heal changes one line.
  "fs.replace_in_file",
  "pw.run_tests",
  "pw.list_tests",
];

/**
 * Tools the healer also has in a run that offers them, and not otherwise, so
 * the role recorded in the ledger of a run without them is what it always was.
 * `memory.recall` (3.0.0): a repair of this locator a person denied, a repair
 * that worked.
 */
const HEAL_TOOLS_WHEN_OFFERED = ["memory.recall"];

/**
 * Which role the run is in, from what it has observed.
 *
 * `heal` starts when a run has a failure that is a locator failure — or one
 * whose test recovers from its own break, which is the same problem wearing an
 * assertion's clothes — and ends when neither is true any more.
 */
export function roleFor(
  events: AnyRunEvent[],
  storyId?: TrackerId,
  /** The tools this run offers, as `server.name`. */
  offered?: ReadonlySet<string>,
): Role {
  const healable = healableFailure(events, storyId);
  if (healable)
    return {
      name: "heal",
      tools: [...HEAL_TOOLS, ...HEAL_TOOLS_WHEN_OFFERED.filter((t) => offered?.has(t))],
      instructions: HEAL_INSTRUCTIONS,
      test: healable.title,
      because: `"${healable.title}" failed on ${
        healable.why === "locator"
          ? "an action that never completed — a locator that matched nothing"
          : "an assertion, and its code catches its own failure"
      }`,
    };
  return { name: "default", tools: [], instructions: "", because: "" };
}

/**
 * Whether `aqa.heal_locator` answered that the control the test looked for was
 * not on the page. The field since 2.3.0; the verdict's wording before it.
 */
function controlWasAbsent(result: unknown): boolean {
  const r = asRecord(result);
  if (!r) return false;
  if (typeof r["controlOnPage"] === "boolean") return !r["controlOnPage"];
  const verdict = String(r["verdict"] ?? "");
  return (
    verdict.startsWith("No candidate shares a word") ||
    verdict.startsWith("NOTHING CLICKABLE OR TYPEABLE")
  );
}

function healableFailure(
  events: AnyRunEvent[],
  storyId?: TrackerId,
): { title: string; why: "locator" | "fallback" } | undefined {
  const calls = completedCalls(events);
  const runs = successful(calls, "pw.run_tests");
  const last = runs[runs.length - 1];
  if (!last) return undefined;

  // The spec as the run last saw it — where a fallback would be.
  const specs = new Map<string, string>();
  const features = new Map<string, string>();
  for (const c of calls) {
    if (!c.ok) continue;
    const path = String(c.args["path"] ?? "");
    const dest = /\.(spec|test)\.[cm]?[jt]sx?$/i.test(path)
      ? specs
      : /\.feature$/i.test(path)
        ? features
        : undefined;
    if (!dest) continue;
    if (c.toolName === "fs.write_file") dest.set(path, String(c.args["content"] ?? ""));
    // A ranged read is a fragment; a fallback outside the window would look
    // absent and the role would be chosen from half a file.
    else if (c.toolName === "fs.read_file" && !isPartialRead(c.args, c.result)) {
      const content = asRecord(c.result)?.["content"];
      if (typeof content === "string") dest.set(path, content);
    }
  }
  const anySpec = [...specs.values()].join("\n");
  const anyFeature = [...features.values()].join("\n");

  // A failing test that belongs to ANOTHER story is a leftover in a shared epic
  // file: this run did not write it, so it is not the run's to repair — it goes
  // in the report, not the heal queue (W28/W19, F-0126). The feature file maps
  // each scenario (and the test bdd2pw names after it) to its @story tag, which
  // is the reliable signal right after a scaffold when the spec is on disk but
  // not yet read; the spec's own @story comments are used too when present.
  // Without a story id the behaviour is unchanged; an untagged test is nobody's
  // and stays in scope.
  const otherStory =
    storyId !== undefined
      ? new TitleSet(
          [
            ...(anyFeature ? otherStoryScenarios(anyFeature, storyId) : []),
            ...(anySpec ? otherStoryTestTitles(anySpec, storyId) : []),
          ],
          true,
        )
      : undefined;

  const own =
    storyId !== undefined && !anySpec && !anyFeature
      ? ownTestTitles(events, String(storyId))
      : undefined;

  // A test whose design item changed in this run was written for the earlier
  // expectation. When it fails on a text that is not on the page, the text is
  // what is out of date, not a locator that moved: rewriting it is the default
  // role's work, with the design in front of it (20261113T014353Z — four such
  // tests were sent here, each got a list of unrelated locators, none was
  // changed).
  const reworked = new Set<string>();
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.kind !== "route") continue;
    const because = asRecord(asRecord(e.payload as unknown)?.["because"]);
    for (const c of asArray(because?.["changed"])) {
      const s = asRecord(c)?.["scenario"];
      if (typeof s === "string") reworked.add(s.trim());
    }
    break;
  }

  // Failures the healer has already looked at, since that run, and found no
  // control for. The role used to last as long as the failure did, and a
  // failure whose control is genuinely absent lasts for ever: in
  // 20261114T144930Z and …145555Z (TOOL-34) the test for a 75-year-old waited
  // for a refusal message the application never shows, `aqa.heal_locator`
  // answered "the control may genuinely be absent — say so in the bug", and
  // the run stayed in a role with five tools and no bug tool until it was
  // blocked. The healer's "not there" ends the role for that failure; what is
  // left is the default role's: a test to correct, or a defect to propose.
  //
  // The answer stands for as long as the failure is the same one — the test
  // still waiting on the selector the healer was asked about. Tied to "since
  // the last run", it lasted one turn: in 20261114T151820Z the default role
  // scoped another test's scan, the suite ran again, the same selector failed
  // the same way, and the run was back in the heal role with the verifier
  // telling it to propose a bug it had no tool for.
  const nothingToHeal = successful(calls, "aqa.heal_locator")
    .filter((c) => controlWasAbsent(c.result))
    .map((c) => {
      const selector = String(asRecord(c.result)?.["failedSelector"] ?? "");
      // An answer the healer could tie to no selector ("(not named in the
      // error message)") stands for the test by name, as a denied repair
      // without a reading does. Dropped, it left the role with nothing to end
      // it: run 20261208T010042Z-6e5bb0b1 (story 217) had a second failing
      // test whose locator matched six elements, the healer said it had no
      // control to offer, the run stayed in this role, and the defect the
      // first test had found was never proposed.
      return {
        test: String(c.args["test"] ?? "").trim(),
        selector: selector.startsWith("(") ? "" : selector,
      };
    });

  // Repairs a reviewer denied (`agent.approve_repairs`). The same ending as
  // the healer's own "not there": the failure stands and goes back to the
  // default role, which may report it but may not make the denied change
  // (`withRepairApproval` in the loop). A denial with a reading behind it
  // stands while the test still waits on that selector; one without stands for
  // the test by name.
  const denied = deniedRepairs(events, (before) => healableFailure(before, storyId)?.title);

  // Tests the healer was held for and ended its turn on with nothing to
  // propose (the loop records it). Its tools are a page reader and an editor
  // for one locator; a reply with neither is the healer saying the failure is
  // not that kind. Run 20261208T011241Z-2add5708 (story 217): the role moved
  // on to a second failing test, the model answered "no further locator
  // healing is appropriate", and that reply was taken as the run's last word:
  // the verifier's one retry went on it, and the test that was the default
  // role's to correct was never looked at again.
  const stoodDown = new Set<string>();
  for (const e of events) {
    if (e.kind !== "agent") continue;
    const t = asRecord(e.payload as unknown)?.["stoodDown"];
    if (typeof t === "string" && t) stoodDown.add(t.trim());
  }

  for (const raw of asArray(asRecord(last.result)?.["failures"])) {
    const f = asRecord(raw);
    const title = typeof f?.["title"] === "string" ? f["title"] : "";
    const message = typeof f?.["message"] === "string" ? f["message"] : "";
    if (!title) continue;
    if (
      denied.some(
        (d) => d.test === title.trim() && (d.selector === "" || message.includes(d.selector)),
      )
    )
      continue;
    if (
      nothingToHeal.some(
        (h) => h.test === title.trim() && (h.selector === "" || message.includes(h.selector)),
      )
    )
      continue;
    if (stoodDown.has(title.trim())) continue;
    if (otherStory?.has(title)) continue;
    // The same, for a run that read neither file (an unchanged story, executed
    // straight away): the route's own list of the story's tests is what says
    // whose a failing test is.
    if (own && !own.has(title.trim())) continue;
    if (reworked.has(title.trim())) continue;
    if (stuckAction(message)) return { title, why: "locator" };
    // A test that recovers from its own break reports an assertion failure, so
    // the locator error never surfaces. Same job, one step earlier.
    // The fallback has to be in THAT test's own body. Matching the whole file
    // put every failing test into the heal role because a beforeEach dismissed
    // a pop-up with `.catch(() => {})` (run 20261012T001248Z): an assertion
    // failure was "healed" with five tools and no way to add the design's new
    // scenario.
    const body = anySpec ? (testBody(anySpec, title) ?? "") : "";
    if (body && CATCHES.test(body)) return { title, why: "fallback" };
  }
  return undefined;
}
