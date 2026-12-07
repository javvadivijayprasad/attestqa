import { normId, sameId as sameTrackerId, type Tracker } from "../design/ids.js";
import { exhaustedTests, MAX_REPAIRS_PER_TEST } from "../triage/quarantine.js";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type {
  AnyRunEvent,
  Gap,
  TriagePayload,
  Verifier,
  VerifierInput,
  VerifyPayload,
} from "../types.js";
import { runTriage, triageGaps } from "../triage/step.js";
import {
  approvedDesign,
  previousDesign,
  featurePathFor,
  storyFacts,
  traceProblems,
  type TestType,
} from "../design/test-design.js";
import { bugIsAbout, lastFullRun, openBugAbout, ownTestTitles } from "../triage/settle.js";
import {
  changedItems,
  changedScenariosWithoutATest,
  untouchedChangedItems,
  untouchedLine,
  type ChangedAtSwitch,
} from "../design/cases.js";
import { testsPreExisted } from "../route/route.js";
import { browsersNotRun } from "../design/kinds.js";
import { sameTest } from "../design/titles.js";
import { coverageOf, type TestDesign } from "../design/test-design.js";
import {
  artefacts,
  asArray,
  asRecord,
  completedCalls,
  numberField,
  refusals,
  successful,
  testedByIds,
  type CallRecord,
} from "./evidence.js";

/**
 * Of the items a route recorded as changed, the ids that are STILL changed
 * under the design approved last.
 *
 * The route records them when the run switches, from the design approved at
 * that moment. A design can be approved again in the same run, and the later
 * one may put an item back to what its test was written for. Booker #176,
 * 20261115T142723Z: the first design gave five items in looser words than the
 * design of the earlier run, the verifier pointed that out, the corrected
 * design was approved — and the run still ended with all five "for your
 * review", each saying its item had changed, comparing two designs of which
 * the second was no longer in force.
 */
function stillChanged(events: AnyRunEvent[], recorded: Array<{ id: string; scenario: string }>) {
  const design = approvedDesign(events);
  const before = previousDesign(events)?.design;
  if (!design || !before || recorded.length === 0) return new Set(recorded.map((c) => c.id));
  const covered = new Map(recorded.map((c) => [c.id, { scenario: c.scenario }]));
  return new Set(changedItems(design, covered, before).map((c) => c.id));
}

/** The changed items of the last route, with their scenario and test as recorded at the switch. */
export function changedAtSwitchOf(events: AnyRunEvent[]): ChangedAtSwitch[] {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.kind !== "route") continue;
    const because = asRecord(asRecord(e.payload as unknown)?.["because"]);
    const recorded = asArray(because?.["changed"]).flatMap((c) => {
      const r = asRecord(c);
      const str = (k: string) => (typeof r?.[k] === "string" ? (r[k] as string) : undefined);
      const id = str("id");
      const scenario = str("scenario");
      const body = str("body");
      if (!id || !scenario || body === undefined) return [];
      return [
        {
          id,
          scenario,
          body,
          test: str("test") ?? "",
          was: str("was") ?? "",
          now: str("now") ?? "",
        },
      ];
    });
    const still = stillChanged(events, recorded);
    // "now" is what the design in force expects, not what the design at the
    // switch did.
    const inForce = approvedDesign(events);
    return recorded
      .filter((c) => still.has(c.id))
      .map((c) => {
        const now = inForce?.items.find((it) => it.id === c.id)?.expected;
        return now === undefined ? c : { ...c, now };
      });
  }
  return [];
}

/** Ids of the design items the last route marked as changed (`because.changed`). */
function changedIdsOf(events: AnyRunEvent[]): string[] {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.kind !== "route") continue;
    const because = asRecord(asRecord(e.payload as unknown)?.["because"]);
    const recorded = asArray(because?.["changed"]).flatMap((c) => {
      const r = asRecord(c);
      return typeof r?.["id"] === "string"
        ? [{ id: r["id"], scenario: typeof r["scenario"] === "string" ? r["scenario"] : "" }]
        : [];
    });
    const still = stillChanged(events, recorded);
    return recorded.map((c) => c.id).filter((id) => still.has(id));
  }
  return [];
}

export interface StoryToTestsOptions {
  /** The work item the tests are for, e.g. "1". */
  workItem: string;
  /** The workspace, so stage 0 can survey the framework already in it. */
  workspaceDir?: string;
  /**
   * The test plan the run may use, from `agent.scope.test_plans`. The agent is
   * told to create it when the project has none — a fresh project has no plan,
   * and without this the run stalls listing an empty list (observed).
   */
  testPlan?: string;
  /** Minimum number of test cases that must exist in Azure DevOps. Default 1. */
  minCases?: number;
  /** Require a green Playwright run. Default true. */
  requireGreenSuite?: boolean;
  /**
   * Require the new cases to be added to a suite. Default true. Set false from
   * `agent.capabilities.test_plans` when the Azure DevOps account has no Test
   * Plans access level: the plan/suite API answers "You are not authorized to
   * access this API" there, so requiring it fails every run for a reason the
   * agent cannot act on. The check then becomes a recorded limitation.
   */
  requireSuiteMembership?: boolean;
  /**
   * Base URL of the defect-analysis service, from `DEFECT_ANALYSIS_URL`.
   *
   * Unset — the default — failure triage runs entirely in-process and nothing
   * about the run leaves the machine. Set, each failing test's name, error
   * message, stack and duration are POSTed there; that is application output
   * and may carry data from the system under test, which is why it is opt-in
   * and why ADOPTION.md says so in as many words.
   *
   * It comes from the environment and only from the environment. An endpoint
   * the agent could nominate — from a work item, a spec, a tool result — would
   * be an exfiltration path with a helpful name.
   */
  defectAnalysisUrl?: string;
  /**
   * ISTQB test types in scope (`agent.test_types`). When set, stage 2 is on: a
   * test design must be approved, every design item must have a scenario, every
   * scenario must trace to a design item, and every Active bug's test must be
   * marked expected-to-fail.
   */
  testTypes?: readonly TestType[];
  /**
   * Where the story lives. Default "ado". With "jira" the story is read with
   * jira.get_issue, bugs are filed with jira.create_bug, and the test-case and
   * suite checks do not apply: Jira keeps no test cases, so the feature file's
   * @story tags are the whole record.
   */
  tracker?: Tracker;
  /**
   * Earlier runs of this workspace, read from the ledger root. When the story
   * is unchanged since the latest run that had a design approved, that design
   * is reused and the run only executes (design/fingerprint.ts).
   */
  previousRuns?: () => Array<{ runId: string; events: AnyRunEvent[] }>;
  /**
   * Evaluation only: ignore earlier runs and existing coverage, and design and
   * author from scratch — for the three-runs-per-story consistency measurement.
   */
  fresh?: boolean;
  /**
   * `synthdata.examples` is among the tools this run offers (SYNTHDATA_CLI is
   * set and the server is on). A design that tests a number range its
   * criterion states is then sent back until the tool has been asked for that
   * range (`rangeValuesOwed`).
   */
  examplesOffered?: boolean;
  /** `agent.design_scenarios`: each design item is put to a person with its Given / When / Then. */
  designScenarios?: boolean;
  /**
   * `docs.search` is among the tools this run offers (`agent.knowledge.paths`
   * is set and the server is on). The stage-2 text about searching the
   * project's documents is in the prompt only then.
   */
  docsOffered?: boolean;
  /**
   * `memory.recall` is among the tools this run offers (`--servers` names
   * memory). The text about asking what earlier runs observed is in the prompt
   * only then.
   */
  memoryOffered?: boolean;
  /**
   * The ids of the passages in the project's document index as it is now, or
   * undefined when there is no index. Read when an earlier run's design is
   * about to be reused: a design that cites a passage no longer there is
   * designed again (`citationsNotIn`).
   */
  knowledgePassages?: () => ReadonlySet<string> | undefined;
}

/**
 * Decides "done" for the story → tests → run → Test Plans slice, from the
 * LEDGER rather than from the model's account of itself. Every check below is
 * a question about something that was observed to happen:
 *
 *   1. the story was actually read          (a successful wit_work_item get)
 *   2. a spec file exists on disk           (named by the run AND present)
 *   3. the suite ran, and came back green   (pw.run_tests, green === true)
 *   4. cases are linked to the story        (created now, or already tested-by)
 *  4b. it looked before it created          (a story read expanded to Relations)
 *   5. each case is traceable to the story  (testsWorkItemId === the work item)
 *   6. the cases are in a suite             (successful testplan_test_suite_write)
 *
 * Checks 2 and 4 ask whether something EXISTS, not whether this run produced
 * it. The difference matters on a re-run: a story whose tests are already
 * written and still correct should verify as done without the agent rewriting
 * the spec or filing a second set of cases.
 *
 * A missing check produces a `Gap` whose `evidence` records what the verifier
 * did see, so the next cycle — and the ledger reader afterwards — can tell the
 * difference between "not attempted", "attempted and refused" and "attempted
 * and failed".
 */
export class StoryToTestsVerifier implements Verifier {
  readonly name = "story-to-tests";
  private readonly opts: Omit<
    Required<StoryToTestsOptions>,
    | "testPlan"
    | "defectAnalysisUrl"
    | "testTypes"
    | "workspaceDir"
    | "tracker"
    | "previousRuns"
    | "fresh"
    | "examplesOffered"
    | "designScenarios"
    | "docsOffered"
    | "memoryOffered"
    | "knowledgePassages"
  > &
    Pick<
      StoryToTestsOptions,
      | "testPlan"
      | "defectAnalysisUrl"
      | "testTypes"
      | "workspaceDir"
      | "tracker"
      | "previousRuns"
      | "fresh"
      | "examplesOffered"
      | "designScenarios"
      | "docsOffered"
      | "memoryOffered"
      | "knowledgePassages"
    >;

  constructor(options: StoryToTestsOptions) {
    this.opts = {
      minCases: 1,
      requireGreenSuite: true,
      requireSuiteMembership: true,
      ...options,
    };
  }

  /**
   * Classify this run's failures before deciding anything about them.
   *
   * The loop writes the result to the ledger, so `verify` below reads it out of
   * `input.events` rather than being handed it — which is what lets a later
   * attempt compare its quarantined tests against an earlier attempt's.
   */
  async triage(input: VerifierInput): Promise<TriagePayload | undefined> {
    const url = this.opts.defectAnalysisUrl;
    return runTriage(input, url ? { service: { url } } : {});
  }

  async verify(input: VerifierInput): Promise<VerifyPayload> {
    const calls = completedCalls(input.events);
    const gaps: Gap[] = [];
    const refused = refusals(input.events);
    // Read once, up front: the green-suite check below needs to know whether
    // triage explained the red before it decides whether to restate it.
    const triage = triageGaps(input.events);

    // 1. the story was read -------------------------------------------------
    const jira = this.opts.tracker === "jira";
    const storyTool = jira ? "jira.get_issue" : "ado.wit_work_item";
    const reads = jira
      ? successful(calls, storyTool).filter((c) => sameTrackerId(c.args["key"], this.opts.workItem))
      : successful(calls, storyTool, "get").filter((c) => sameId(c.args["id"], this.opts.workItem));
    if (reads.length === 0) {
      gaps.push(
        gap(
          "story-not-read",
          `work item ${this.opts.workItem} was never read, so the acceptance criteria are unknown`,
          { attempted: attempts(calls, storyTool), refused: refusedNames(refused) },
        ),
      );
    }

    // 2. a spec file exists -------------------------------------------------
    // EXISTS, not "was written this run". A run that finds a correct spec
    // already in the workspace and simply runs it has done the right thing;
    // the earlier version of this check forced it to rewrite the file to
    // satisfy the verifier, which is the verifier demanding work rather than
    // checking state (observed in run 20260914T034436Z-a69f71a5).
    const specs = [
      ...new Set([...artefacts(calls).filter(isSpecPath), ...specPathsTouched(calls)]),
    ];
    const present = specs.filter((p) => fileExists(input.workspaceDir, p));
    // 2a. the application's address comes from .env, not from a test ---------
    // A spec this run touched, a page object such a spec imports, or a page
    // object this run wrote, that navigates to an absolute address tests that
    // address whatever AQA_APP_URL says (all four evaluation projects, 22 Oct
    // 2026).
    //
    // It used to be every page object in `pages/`. In a workspace with several
    // epics that made one story answer for the others' files: every Toolshop
    // run of TOOL-9 and TOOL-34 (13–14 Nov 2026) ended blocked on
    // pages/cart.page.ts, contact.page.ts and customer-account.page.ts, which
    // the catalogue spec does not import; the retry could only read them, and
    // editing another epic's page object is not this run's work. Those are
    // now named to the reviewer, and are a gap in the run of the story whose
    // spec uses them.
    const absoluteElsewhere: string[] = [];
    {
      const pageObjects = (() => {
        try {
          return readdirSync(resolve(input.workspaceDir, "pages"))
            .filter((f) => /\.page\.[cm]?[jt]sx?$/i.test(f))
            .map((f) => `pages/${f}`);
        } catch {
          return [];
        }
      })();
      const navigatesAbsolutely = (p: string) =>
        (readIfPresent(input.workspaceDir, p) ?? "").split("\n").some((l) => ABSOLUTE_GOTO.test(l));
      const noExt = (p: string) => p.replace(/\.[cm]?[jt]sx?$/i, "");
      const used = new Set(
        present.flatMap((spec) => importsOf(readIfPresent(input.workspaceDir, spec) ?? "", spec)),
      );
      const wrote = new Set(
        calls
          .filter(
            (c) => c.ok && (c.toolName === "fs.write_file" || c.toolName === "fs.replace_in_file"),
          )
          .map((c) => String(c.args["path"] ?? "").replace(/\\/g, "/")),
      );
      const inScope = pageObjects.filter((p) => used.has(noExt(p)) || wrote.has(p));
      absoluteElsewhere.push(
        ...pageObjects.filter((p) => !inScope.includes(p) && navigatesAbsolutely(p)),
      );
      const absolute = [...new Set([...present, ...inScope])].filter(navigatesAbsolutely);
      if (absolute.length > 0)
        gaps.push(
          gap(
            "absolute-navigation",
            `${absolute.join(", ")} navigate${
              absolute.length === 1 ? "s" : ""
            } to an absolute address. ` +
              "The application's address is AQA_APP_URL in the .env file, applied as Playwright's " +
              'baseURL: change each page.goto("http…") to a relative path (page.goto("/")) with ' +
              "fs.replace_in_file, then run the suite again.",
            { files: absolute },
          ),
        );
    }
    // 2b. a spec THIS RUN wrote came from a feature file ---------------------
    // The pipeline is .feature -> bdd2pw.scaffold -> spec, and it was being
    // skipped: across a day of runs the generator was called ZERO times and
    // `fs.write_file` twenty-five, with the agent hand-writing specs directly.
    // The tool was visible and classified the whole time; nothing required it,
    // so nothing used it.
    //
    // Scoped to specs this run WROTE, not every spec present. The rule is "the
    // agent must not hand-write a spec", not "every spec in this workspace must
    // have come from bdd2pw" — a team adopting agentic-qa with a suite they
    // already own would fail that second rule on every run, forever, for
    // something they did before they met this tool. (The first version of this
    // check did exactly that, and broke eight fixtures on the way to proving
    // it.)
    //
    // Checked as ORDER, not as a marker. The old check looked for a header line
    // ("Generated by agentic-qa (bdd2pw) from <feature>") stamped by this
    // project's own `renderSpec` — which no longer exists. The real bdd2pw
    // emits no provenance comment at all, so the marker test would have called
    // every genuinely scaffolded spec hand-written the moment the agent edited
    // a TODO body into it. A check that fires on the correct behaviour teaches
    // the agent to avoid the tool.
    //
    // What is actually true of a legitimate spec: a successful
    // `bdd2pw.scaffold` ran BEFORE the write. That is exactly the property the
    // rule is about, and it catches the failure observed in run
    // 20260918T192625Z — hand-write the spec, run the suite twice, scaffold
    // sixty events later, overwrite the generated file — which a marker test
    // catches only by luck and an "any scaffold this run" test misses
    // entirely.
    // A GAP MUST DESCRIBE THE PRESENT, OR THE AGENT CANNOT CLOSE IT.
    //
    // The first version asked "did the first scaffold precede the first spec
    // write" — a fact about history, and one that, once false, stays false for
    // the rest of the run. Observed in 20260918T235010Z: the agent hand-edited
    // an existing spec, was told, scaffolded on the retry (event 149), and the
    // gap fired again unchanged. The run ended blocked with a green suite and
    // four test cases created, because the only remedy available could not
    // affect the thing being measured.
    //
    // So the ordering decides whether the run STARTED wrong, and a later
    // scaffold decides whether it ENDED right. Scaffolding regenerates the
    // spec from the feature file, which is precisely the state the check
    // wants; refusing to accept it teaches the agent that the gap is noise.
    const scaffoldedAt = firstSuccessIndex(calls, "bdd2pw.scaffold");
    const lastScaffoldAt = lastSuccessIndex(calls, "bdd2pw.scaffold");
    const written = specWritesInOrder(calls).filter((w) => fileExists(input.workspaceDir, w.path));
    // A spec is hand-written only if it was written before ANY scaffold and no
    // scaffold has regenerated it since. With no scaffold at all, both filters
    // pass and every write counts; with a scaffold, the two conditions cannot
    // both hold, which is the remedy working.
    const handWritten = [
      ...new Set(
        written
          // Written before ANY scaffold, and not regenerated by one since.
          .filter((w) => scaffoldedAt === undefined || w.index < scaffoldedAt)
          .filter((w) => lastScaffoldAt === undefined || w.index > lastScaffoldAt)
          // Kept for suites generated by the pre-4.3 in-tree emitter, whose
          // specs do carry the header.
          .filter(
            (w) =>
              !readIfPresent(input.workspaceDir, w.path)?.includes(
                "Generated by agentic-qa (bdd2pw)",
              ),
          )
          .map((w) => w.path),
      ),
    ];
    // On the execute path the spec was generated by an EARLIER run and this run
    // may only repair it: the generator is not even offered. Calling that repair
    // "hand-written" told the healer to scaffold, which
    // `featureWriteOnExecutePath` then refuses — a gap with no legal remedy
    // (20260925T174149Z).
    // A run whose tests pre-existed (B, or B re-routed to complete its design)
    // writes new tests by hand beside the old ones: scaffolding would wipe them.
    if (handWritten.length > 0 && !testsPreExisted(input.events)) {
      gaps.push(
        gap(
          "spec-not-generated-from-feature",
          "a Playwright spec was hand-written this run rather than generated from a .feature " +
            "file with bdd2pw.scaffold, so nothing ties those tests back to the scenarios or " +
            "their @ac / @bug tags, and the locators were guessed rather than found on the " +
            "page. Write the scenarios to a .feature file, scaffold from it, then implement " +
            "only the steps bdd2pw left as TODO.",
          { specs: handWritten },
        ),
      );
    }

    if (present.length === 0) {
      gaps.push(
        gap("no-spec-written", "no Playwright spec file exists in the workspace", {
          artefactsRecorded: artefacts(calls),
          specPathsSeen: specs,
        }),
      );
    }

    // Collected before `limitations` exists, and merged into it below.
    const sharedSpecLimitations: string[] = [];
    const reviewItems: string[] = [];

    // 2c. the tests trace to the approved test design (stage 2) -----------
    // All three are questions about files on disk against the design a person
    // approved — none about how the agent got there.
    if (this.opts.testTypes && this.opts.testTypes.length > 0) {
      const design = approvedDesign(input.events);
      if (!design) {
        gaps.push(
          gap(
            "no-test-design",
            "no test design was approved this run. Submit it with aqa.test_design — one item per test, " +
              "with its ISTQB type, technique, conditions, expected result and source — before writing tests.",
            {},
          ),
        );
      } else {
        // The epic's feature file, whether this run wrote it or an earlier one
        // did. State, not effort: a run that finds the scenarios already there
        // and simply runs them has done the right thing, and the first version
        // of this check called that "no feature file" (20260923T222343Z).
        const featurePaths = [
          ...new Set([
            ...successful(calls, "bdd2pw.scaffold").map((c) => String(c.args["feature"] ?? "")),
            ...successful(calls, "fs.write_file")
              .map((c) => String(c.args["path"] ?? ""))
              .filter((p) => /\.feature$/i.test(p)),
            ...(storyFacts(input.events) ? [featurePathFor(storyFacts(input.events)!) ?? ""] : []),
          ]),
        ].filter(Boolean);
        const features = featurePaths
          .map((p) => ({ path: p, text: readIfPresent(input.workspaceDir, p) }))
          .filter((f): f is { path: string; text: string } => f.text !== undefined);
        const specTexts = present
          .map((p) => ({ path: p, text: readIfPresent(input.workspaceDir, p) }))
          .filter((f): f is { path: string; text: string } => f.text !== undefined);
        const t = traceProblems(design, features, specTexts, normId(this.opts.workItem));
        if (features.length === 0) {
          gaps.push(
            gap(
              "no-feature-file",
              "the epic's .feature file does not exist: the scenarios have to be written there and " +
                "scaffolded from it",
              { looked: featurePaths },
            ),
          );
        } else {
          if (t.untested.length > 0)
            gaps.push(
              gap(
                "design-item-not-tested",
                `approved design items have no test that references them (no scenario tagged ` +
                  `@design:<id>, or a scenario with no test in the generated spec): ${t.untested.join(
                    ", ",
                  )}. ` +
                  "Add or tag a scenario for each in the feature file, scaffold, and implement the " +
                  "generated test — an item nothing references was approved but never checked.",
                { items: t.untested },
              ),
            );
          // A changed item's scenario, rewritten, with no test of its name:
          // the item's id is still on the old test, so `untested` is silent.
          const reworked = changedIdsOf(input.events);
          const orphaned = specTexts.flatMap((s) =>
            features.flatMap((f) =>
              changedScenariosWithoutATest(reworked, f.text, s.text, normId(this.opts.workItem)),
            ),
          );
          if (orphaned.length > 0)
            gaps.push(
              gap(
                "design-item-not-tested",
                `${orphaned.length} scenario(s) of changed design items have no test named after ` +
                  `them in the spec: ${orphaned
                    .map((o) => `${o.id} "${o.scenario}"`)
                    .join("; ")}. ` +
                  "The scenario was rewritten for what the item expects now and its test was not: " +
                  "the test that carries the item's id still checks the earlier expectation. Bring " +
                  "the test into line with the scenario — same title, each step and assertion the " +
                  "scenario now has — with fs.replace_in_file; nothing is generated for it.",
                { items: orphaned.map((o) => o.id), scenarios: orphaned.map((o) => o.scenario) },
              ),
            );
          if (t.untagged.length > 0)
            gaps.push(
              gap(
                "scenario-not-in-design",
                `scenarios with no @design:<id> tag from the approved design: ${t.untagged.join(
                  "; ",
                )}. ` +
                  "Tag each with the design item it implements; a test outside the approved design was not approved.",
                { scenarios: t.untagged },
              ),
            );
        }
        if (t.wrongShape.length > 0)
          gaps.push(
            gap(
              "test-does-not-match-its-design",
              `the approved design says these tests do something the file does not: ${t.wrongShape.join(
                "; ",
              )}. ` +
                "A test that exists is not the same as the test that was approved — change the test, or say " +
                "in your final message why the design cannot be followed.",
              { items: t.wrongShape },
            ),
          );
        // Weaker or broader than the design but working: one attempt for the
        // agent, then the reviewer's (isReviewOnly in design/test-design.ts).
        // And the changed items nobody touched: the same one attempt, then the
        // reviewer — an item may have been reworded only, and its test is right.
        const untouched = specTexts.flatMap((s) =>
          features.flatMap((f) =>
            untouchedChangedItems(changedAtSwitchOf(input.events), f.text, s.text).map(
              untouchedLine,
            ),
          ),
        );
        const review = [...t.reviewShape, ...untouched];
        if (review.length > 0) {
          const { fresh, forReview } = splitReviewItems(review, input.events);
          for (const x of forReview) reviewItems.push(`for your review — ${x}`);
          if (fresh.length > 0)
            gaps.push(
              gap(
                "test-is-weaker-than-its-design",
                `these tests work but check less, or more broadly, than the approved design says: ${fresh.join(
                  "; ",
                )}. ` +
                  "Fix them if you can; if this run cannot, they go to the reviewer in the report rather than stopping the run.",
                { items: fresh },
              ),
            );
        }
        if (t.unmarked.length > 0)
          gaps.push(
            gap(
              "known-bug-test-not-marked",
              `the test for an Active bug is not marked expected-to-fail: ${t.unmarked.join(
                ", ",
              )}. ` +
                'Add test.fail(true, "Bug #<id> Active: <title>") as the test\'s first line, so that a pass ' +
                'reaches a person as "did not reproduce" instead of disappearing as an ordinary pass.',
              { items: t.unmarked },
            ),
          );
        // A cross-browser item's test ran in every browser the item names
        // (design/kinds.ts). Which browsers a test runs in is the project's
        // Playwright config, which its owner changes, not the agent — so this
        // goes to the reviewer, it is not a gap the run is sent back for.
        reviewItems.push(
          ...browsersNotCovered(design, features, lastFullRun(input.events)?.result, {
            ...(normId(this.opts.workItem) !== undefined
              ? { story: normId(this.opts.workItem) as string | number }
              : {}),
          }).map((x) => `for your review — ${x}`),
        );
      }
    }

    // 3. the suite ran and is green ----------------------------------------
    // Only a run of the whole suite finishes the job; a filtered one is a
    // working step.
    const last = lastFullRun(input.events);
    if (!last) {
      gaps.push(
        gap("suite-not-run", "the generated tests were never executed", {
          attempted: attempts(calls, "pw.run_tests"),
        }),
      );
    } else if (this.opts.requireGreenSuite) {
      const r = asRecord(last.result) ?? {};
      // Red because the PRODUCT is wrong is finished work, and the skill's own
      // definition of done says so: "OR every remaining failure has been
      // triaged as a product defect". Those failures are put to a reviewer at
      // the end of the run; there is nothing left for the agent to do about
      // them, so they must not read as unfinished work.
      // The epic's spec holds every story's tests, so a failure in it may not
      // be this run's at all. A run cannot be held open for a test it did not
      // write and may not touch; those failures are reported as a limitation.
      const mine = ownTestTitles(input.events, this.opts.workItem);
      const allFailingTitles = asArray(r["failures"]).map((f) =>
        String(asRecord(f)?.["title"] ?? ""),
      );
      const otherStory = mine ? allFailingTitles.filter((t) => !mine.has(t)) : [];
      if (otherStory.length > 0)
        sharedSpecLimitations.push(
          `failing in this epic's spec but belonging to another story: ${otherStory.join(
            "; ",
          )} — ` + "not this run's tests to fix, and not its defects to report",
        );
      const failingTitles = mine ? allFailingTitles.filter((t) => mine.has(t)) : allFailingTitles;
      // A test that used up its repairs (triage/quarantine.ts) is the
      // reviewer's now, like a defect candidate: the run ends with it reported,
      // not held open for a fourth guess.
      const exhausted = exhaustedTests(input.events);
      // A failing test with a bug about it held for the reviewer is reported,
      // not unfinished: a person decides on the bug at the end of the run, and
      // if every one is denied the run ends blocked (loop.ts, finish). Without
      // this, a new test that found a real defect on its first run could only
      // ever end blocked (AB#91 in 20261020T232150Z: colour contrast, 3.42:1).
      const heldBugs = input.events
        .filter((e) => e.kind === "policy")
        .map(
          (e) =>
            /^deferred until execution finishes: "([\s\S]*)" is recorded and will be put/.exec(
              String((e.payload as { reason?: unknown }).reason ?? ""),
            )?.[1],
        )
        .filter((x): x is string => !!x);
      const reported = new Set(
        failingTitles.filter((t) => t && heldBugs.some((b) => bugIsAbout(b, t, failingTitles))),
      );
      // W21 (F-0104): an accessibility scan reports facts about the DOM, so a
      // rule it flags is a candidate defect even on a test that never passed —
      // unlike a functional test, where "never passed" means the test itself may
      // be wrong, so the bug gate withholds a defect. SCRUM-21's button-name
      // violation (an icon-only button with no accessible name) recurred across
      // runs and was never surfaced, because its test never passed. These are put
      // to the reviewer (an axe scan can be mis-scoped, W11) and counted as
      // reported, so the run ends with the violation in the report rather than
      // only "suite not green". Narrow: the message must carry axe output and
      // concrete rule ids, so a broken or empty scan (which triage handles) does
      // not qualify.
      // A failing test that an earlier run of this runtime already filed a bug
      // about, still open and not yet confirmed by a person. The defect IS
      // reported; proposing it again gives one finding two records, and the
      // reviewer's "duplicate" used to end the run blocked (20261113T131724Z
      // and the two runs after it, all on bug #180). Only agent-filed bugs: one
      // a person has confirmed is in the story context, and its test is marked
      // expected-to-fail by the design.
      const agentBugs = (storyFacts(input.events)?.filedBugs ?? []).filter((b) => b.agent);
      const alreadyFiled = new Map<string, (typeof agentBugs)[number]>();
      for (const t of failingTitles) {
        if (!t || reported.has(t)) continue;
        // By the test's name in the bug's text, where the tracker read
        // returns it (Azure DevOps). A Jira search returns titles only, so a
        // second run of TOOL-34 (20261114T144930Z) was blocked on two failing
        // tests whose bugs, TOOL-36 and TOOL-37, the run before had filed and
        // the story linked. There the bug's title is read the way a proposal's
        // is (`bugIsAbout`), and only for a bug the tracker links to this story.
        const bug = openBugAbout(t, agentBugs, failingTitles);
        if (bug) alreadyFiled.set(t, bug);
      }
      for (const [t, bug] of alreadyFiled)
        sharedSpecLimitations.push(
          `"${t}" fails, and bug #${String(bug.id)} [${bug.state}] already records it ("${bug.title}") — ` +
            "filed by an earlier run and not yet confirmed by a person; no second bug is filed",
        );
      const a11yViolations = new Map<string, string[]>();
      for (const raw of asArray(r["failures"])) {
        const f = asRecord(raw);
        const title = String(f?.["title"] ?? "");
        if (!title || (mine && !mine.has(title))) continue;
        if (triage.defectCandidates.some((c) => c.endsWith(title) || c.includes(title))) continue;
        if (exhausted.has(title) || reported.has(title) || alreadyFiled.has(title)) continue;
        const rules = axeRuleIds(String(f?.["message"] ?? ""));
        if (rules.length > 0) a11yViolations.set(title, rules);
      }
      for (const [t, rules] of a11yViolations)
        reviewItems.push(
          `the accessibility scan "${t}" reported ${rules.join(", ")}, but the test has not ` +
            "passed, so no bug was filed — an axe rule is a fact about the page's DOM, not a test " +
            "guess. Review whether it is a real defect (if the scan is scoped to this story's own " +
            "controls, it almost certainly is).",
        );
      const allDefects =
        failingTitles.length > 0 &&
        failingTitles.every(
          (t) =>
            t &&
            (triage.defectCandidates.some((c) => c.endsWith(t) || c.includes(t)) ||
              exhausted.has(t) ||
              reported.has(t) ||
              alreadyFiled.has(t) ||
              a11yViolations.has(t)),
        );
      const unreported = failingTitles.filter(
        (t) =>
          t &&
          !reported.has(t) &&
          !alreadyFiled.has(t) &&
          !exhausted.has(t) &&
          !a11yViolations.has(t) &&
          !triage.defectCandidates.some((c) => c.endsWith(t) || c.includes(t)),
      );
      for (const t of reported)
        sharedSpecLimitations.push(
          `"${t}" fails, and a bug about it is put to the reviewer at the end of the run`,
        );
      for (const t of failingTitles)
        if (t && exhausted.has(t))
          sharedSpecLimitations.push(
            `"${t}" still fails after ${MAX_REPAIRS_PER_TEST} repairs — put to the ` +
              "reviewer: either the test is wrong or the product is",
          );
      // Tests that passed with empty TODO steps are not passes (pw.ts).
      const emptyTitles = (Array.isArray(r["unimplemented"]) ? r["unimplemented"] : []).map((u) =>
        String((u as { title?: unknown }).title ?? ""),
      );
      const emptyHere = mine ? emptyTitles.filter((t) => mine.has(t)) : emptyTitles;
      const greenForThisStory =
        emptyHere.length === 0 &&
        (r["green"] === true || (mine !== undefined && failingTitles.length === 0));
      if (!greenForThisStory && !allDefects) {
        // When triage has something to say, it says it better. "The suite is
        // not green" is a restatement of the exit code; "the system under test
        // was not reachable" names the fix. Reporting both would put three
        // sentences in the ledger about one fact and send the reader to the
        // least useful of them first.
        if (triage.gaps.length === 0) {
          gaps.push(
            gap(
              "suite-not-green",
              // Only this story's unfinished tests: 20261114T141230Z (TOOL-34)
              // was red on its own failing tests and was told to implement
              // the TODO steps of two TOOL-13 tests, which it may not touch.
              emptyHere.length > 0
                ? `the suite ran but ${emptyHere.length} test(s) still have steps bdd2pw left as TODO, which ran ` +
                    "empty and checked nothing: " +
                    (r["unimplemented"] as Array<{ title?: unknown; steps?: unknown }>)
                      .filter((u) => emptyHere.includes(String(u.title ?? "")))
                      .map(
                        (u) =>
                          `"${String(u.title)}" (${
                            Array.isArray(u.steps) ? u.steps.join("; ") : "TODO"
                          })`,
                      )
                      .join(", ") +
                    ". Implement each of those steps in the spec from its design item's expected result, then the suite runs again"
                : skippedOnly(r)
                  ? `the suite ran but ${String(
                      r["skipped"],
                    )} test(s) are still unimplemented (fixme), so nothing was actually verified`
                  : `the suite ran but is not green: ${String(r["passed"] ?? 0)} passed, ${String(
                      r["failed"] ?? 0,
                    )} failed, ${String(r["skipped"] ?? 0)} skipped` +
                    // The ones nothing has been reported for, and the two
                    // things that can be done about one. A run that had only
                    // "not green" to go on stopped twice with a real defect in
                    // front of it and no bug proposed (20261114T145555Z).
                    (mine && unreported.length > 0
                      ? `. Failing, this story's, and with no bug: ${unreported
                          .map((t) => `"${t}"`)
                          .join(", ")}. For each: if the test reads the wrong element, reads too ` +
                        "early, or asserts something its design item does not say, correct the " +
                        "test. If it does what its design item says and fails on what the " +
                        "application shows, that is a defect: propose a bug with the tracker's bug " +
                        "tool, naming the test, what it expected and what the application did. A " +
                        "person decides on it at the end of the run"
                      : ""),
              {
                passed: r["passed"],
                failed: r["failed"],
                skipped: r["skipped"],
                failures: r["failures"],
              },
            ),
          );
          // A red suite that triage could not read is a gap in the EVIDENCE,
          // not in the work, and saying so is the difference between "we did
          // not check" and "we checked and it was fine".
          //
          // This is a gap rather than a limitation, and it is here because the
          // alternative was observed and cost three suite runs: a stale report
          // on disk made triage find no failures while the suite reported one,
          // and triage's correct answer to "no failures" is silence. Silence
          // that looks like agreement is the expensive kind. The verifier is
          // the only place that sees BOTH the suite's own count and what triage
          // made of it, so it is the only place that can notice they disagree.
          // Only when triage really said nothing about this run's failures. A
          // pending verdict ("may be flaky — re-running") is a classification:
          // reporting it as "classified none" contradicted the line above it
          // (20261013T145349Z).
          if (!skippedOnly(r) && Number(r["failed"] ?? 0) > 0 && triage.latestVerdicts === 0) {
            gaps.push(
              gap(
                "failures-not-triaged",
                `the suite reported ${String(
                  r["failed"],
                )} failing test(s), but triage classified ` +
                  "none of them. Either no Playwright JSON report was written to " +
                  ".aqa-report/playwright.json, or the one there is stale or unreadable — so the " +
                  "run cannot say whether those failures are product defects, flakes, or a system " +
                  "that was never up.",
                { failed: r["failed"], triageEvents: triage.attempts },
              ),
            );
          }
        }
      }
    }

    // 4 + 5. test cases exist, and trace back to the story -------------------
    // Cases the story ALREADY had count. Requiring creation every run is what
    // produced four sets of duplicates in the sandbox: the agent had no reason
    // to look first, and the verifier would have failed it if it had.
    // Jira keeps no test cases: none are created, none are linked, and asking
    // for one would fail every Jira run for a reason the agent cannot act on.
    const created = jira ? [] : successful(calls, "ado.testplan_test_case_write", "create");
    const preexisting = jira ? [] : reads.flatMap((r) => testedByIds(r.result));
    const total = created.length + preexisting.length;
    if (!jira && total < this.opts.minCases) {
      gaps.push(
        gap(
          "no-test-cases",
          `${total} test case(s) are linked to work item ${this.opts.workItem} (${created.length} created this run, ${preexisting.length} already present); at least ${this.opts.minCases} is required`,
          {
            created: created.length,
            preexisting,
            attempted: attempts(calls, "ado.testplan_test_case_write"),
          },
        ),
      );
    }

    // 4b. it looked before it wrote ------------------------------------------
    // The semantic match — "is this criterion already covered?" — is the
    // model's judgement, because the create tool exposes no tag or automated
    // test name to key on and the titles are reworded every run. What code CAN
    // insist on is that the agent read the existing cases before adding more.
    if (created.length > 0) {
      const looked = reads.some(
        (r) => typeof r.args["expand"] === "string" && /relations|all/i.test(r.args["expand"]),
      );
      if (!looked) {
        gaps.push(
          gap(
            "created-without-looking",
            "test cases were created without first reading the cases already linked to the story, so duplicates cannot be ruled out",
            {
              created: created.length,
              storyReads: reads.map((r) => r.args["expand"] ?? "(no expand)"),
            },
          ),
        );
      }
    }
    const untraceable = created.filter(
      (c) => !sameId(c.args["testsWorkItemId"], this.opts.workItem),
    );
    if (untraceable.length > 0) {
      gaps.push(
        gap(
          "cases-not-linked",
          `${untraceable.length} test case(s) are not linked to work item ${this.opts.workItem}`,
          { titles: untraceable.map((c) => String(c.args["title"] ?? "(untitled)")) },
        ),
      );
    }

    // 6. the cases are in a suite -------------------------------------------
    const limitations: string[] = [...sharedSpecLimitations, ...reviewItems];
    if (absoluteElsewhere.length > 0)
      limitations.push(
        `${absoluteElsewhere.join(", ")} navigate${absoluteElsewhere.length === 1 ? "s" : ""} to ` +
          "an absolute address instead of AQA_APP_URL. No spec of this run imports " +
          `${absoluteElsewhere.length === 1 ? "it" : "them"}, so this run left ` +
          `${absoluteElsewhere.length === 1 ? "it" : "them"} alone; the run of a story whose ` +
          "tests use such a file is asked to correct it",
      );
    if (this.opts.requireSuiteMembership && created.length > 0) {
      const suiteWrites = successful(calls, "ado.testplan_test_suite_write");
      if (suiteWrites.length === 0) {
        gaps.push(
          gap("cases-not-in-suite", "the new test cases were not added to a test suite", {
            created: created.length,
            attempted: attempts(calls, "ado.testplan_test_suite_write"),
          }),
        );
      }
    } else if (jira) {
      limitations.push(
        "test cases were not checked: Jira keeps no test cases, so the scenarios tagged " +
          `@story:${this.opts.workItem} in the epic's feature file are the record of what is tested.`,
      );
    } else if (!this.opts.requireSuiteMembership) {
      limitations.push(
        "suite membership was not checked: agent.capabilities.test_plans is false, so this " +
          "Azure DevOps account cannot create test plans or suites. The cases exist and are " +
          "linked to the story, but no suite contains them.",
      );
    }

    // 7. a bug that was filed is linked to the story ------------------------
    // Only when one was actually created: the user may deny, and a denied bug
    // is not a gap. But a bug that WAS filed and carries no link lands in the
    // backlog with nothing connecting it to the feature, the test or the run.
    for (const b of successful(calls, "ado.wit_work_item_write", "create")) {
      if (!sameId(b.args["parentId"], this.opts.workItem)) {
        gaps.push(
          gap(
            "bug-not-linked-to-story",
            `a bug was created without parentId = ${this.opts.workItem}, so nothing connects it ` +
              "to the story it was found against",
            { args: b.args },
          ),
        );
      }
      // 7b. and it says an agent proposed it -------------------------------
      // A bug filed by this runtime carries the same author as one a human
      // investigated and filed, because it is created with the same
      // credentials. The tag is the only thing that separates them, and
      // step 1a of the skill reads open bugs back as context — so an untagged
      // proposal becomes, on the next run, an established fact about the
      // product that the agent wrote about itself. That loop has already run
      // once here: three bugs the agent filed sat open in the project, one of
      // them for a failure later shown to be an unregistered test account.
      if (!hasAgentTag(b.args["tags"] ?? asRecord(b.args["fields"])?.["System.Tags"])) {
        gaps.push(
          gap(
            "bug-not-marked-as-agent-filed",
            'a bug was created without the "agentic-qa" tag, so a later run cannot tell this ' +
              "unconfirmed proposal from a defect a human investigated and filed — and will " +
              "read it back as established product knowledge",
            { args: b.args },
          ),
        );
      }
    }
    // Jira: the adapter links and labels every Bug itself, so the one thing
    // left to get wrong is which story it is linked to.
    for (const b of successful(calls, "jira.create_bug")) {
      if (!sameTrackerId(b.args["storyKey"], this.opts.workItem)) {
        gaps.push(
          gap(
            "bug-not-linked-to-story",
            `a bug was created with storyKey ${String(
              b.args["storyKey"] ?? "(none)",
            )} rather than ` + `${this.opts.workItem}, so it is linked to the wrong story`,
            { args: b.args },
          ),
        );
      }
    }

    // Triage's gaps go last so the story-level checks read first: a run that
    // both skipped the story and found a product defect has a bigger problem
    // than the defect.
    gaps.push(...triage.gaps);
    limitations.push(...triage.limitations);

    return {
      done: gaps.length === 0,
      gaps,
      ...(limitations.length > 0 ? { limitations } : {}),
    };
  }
}

/**
 * True when a tags value contains the "agentic-qa" marker.
 *
 * Azure DevOps stores tags as one semicolon-separated string, and the MCP tool
 * accepts them either as a `tags` argument or inside `fields` as
 * `System.Tags` — so both spellings are checked. Matching is on the whole tag,
 * trimmed and case-insensitive: "agentic-qa-run-3" is a different tag and does
 * not count, because a later run looking for its own output must not sweep up
 * something a human named similarly.
 */
export function hasAgentTag(tags: unknown): boolean {
  if (typeof tags !== "string") return false;
  return tags.split(";").some((t) => t.trim().toLowerCase() === AGENT_TAG);
}

/** The tag every bug this runtime proposes must carry. */
export const AGENT_TAG = "agentic-qa";

/** Case ids as reported by Azure DevOps, for the run summary. Best effort. */
export function createdCaseIds(events: VerifierInput["events"]): number[] {
  return successful(completedCalls(events), "ado.testplan_test_case_write", "create")
    .map((c) => numberField(c.result, "id", "workItemId", "testCaseId"))
    .filter((n): n is number => n !== undefined);
}

/**
 * Pull a work item reference out of a request: "AB#1", "#1", "work item 1",
 * "story 1". Returns the first match — the runtime scopes a run to one story.
 */
export function parseWorkItemRef(text: string): string | undefined {
  const m =
    /\bAB#(\d+)\b/i.exec(text) ??
    /#(\d+)\b/.exec(text) ??
    /\b(?:work item|story|user story|item)\s+(\d+)\b/i.exec(text);
  return m?.[1];
}

// ---------------------------------------------------------------------------

function gap(code: string, message: string, evidence: Record<string, unknown>): Gap {
  return { code, message, evidence };
}

/**
 * The axe rule ids in a failure message, or [] when it is not an axe-scan
 * failure. The accessibility assertion the skill prescribes
 * (`expect(violations.map(v => v.id).sort(), "axe violations: …").toEqual([])`)
 * puts both the word "axe" and the kebab-case rule ids ("button-name",
 * "color-contrast") in the message, so a real scan that found something is
 * recognisable, while a scan that threw or was empty is not (W21, F-0104).
 */
export function axeRuleIds(message: string): string[] {
  if (!/\baxe\b|@axe-core/i.test(message)) return [];
  const ids = new Set<string>();
  // attestqa's summarised form: "axe violations — button-name (critical) on 1
  // element(s): <selector>". The rule id is the kebab token before its impact.
  for (const m of message.matchAll(
    /\b([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\s*\((?:critical|serious|moderate|minor)\)/gi,
  ))
    ids.add((m[1] ?? "").toLowerCase());
  // The raw toEqual form: quoted rule ids. Not stray attributes or test-id
  // selectors picked up by the same shape.
  for (const m of message.matchAll(/["'`]([a-z][a-z0-9]*(?:-[a-z0-9]+)+)["'`]/g)) {
    const id = m[1] ?? "";
    if (!/^(data-|test-)/.test(id)) ids.add(id);
  }
  return [...ids].slice(0, 10);
}

/** Ids arrive as numbers or strings depending on the caller; compare as text. */
function sameId(value: unknown, want: string): boolean {
  if (typeof value === "number") return String(value) === want;
  if (typeof value === "string") return value.trim() === want;
  return false;
}

function isSpecPath(p: string): boolean {
  return /\.(spec|test)\.(ts|js|mts|cts|tsx)$/i.test(p);
}

/**
 * Spec paths the run named in a workspace call — written, read, or generated.
 * Catches the spec that was already there and only read, which an artefact
 * list by definition never records.
 */
/**
 * Spec paths this run WROTE, as opposed to merely read.
 *
 * `CallRecord.toolName` is QUALIFIED — "fs.write_file", not "write_file". The
 * first version of this compared against the bare name, matched nothing, and
 * the check silently passed on every run. `evidence.ts` carries a comment about
 * this exact bug biting once before; it bit again here.
 */
/**
 * Index of the first successful call to `toolName`, or undefined.
 *
 * FIRST, not any: a scaffold that ran after a spec was already hand-written
 * does not retroactively make that spec generated.
 */
function firstSuccessIndex(calls: CallRecord[], toolName: string): number | undefined {
  const i = calls.findIndex((c) => c.ok && c.toolName === toolName);
  return i === -1 ? undefined : i;
}

/**
 * Index of the LAST successful call to `toolName`.
 *
 * Used for the closing half of the spec-provenance check: a scaffold after the
 * final hand-write means the file on disk is the generator's output again, and
 * the gap has been remedied rather than merely regretted.
 */
function lastSuccessIndex(calls: CallRecord[], toolName: string): number | undefined {
  for (let i = calls.length - 1; i >= 0; i--) {
    if (calls[i]?.ok && calls[i]?.toolName === toolName) return i;
  }
  return undefined;
}

/** Spec writes this run, each with its position in the call sequence. */
function specWritesInOrder(calls: CallRecord[]): Array<{ path: string; index: number }> {
  const out: Array<{ path: string; index: number }> = [];
  calls.forEach((c, index) => {
    // `toolName` is QUALIFIED — "fs.write_file", not "write_file". This has
    // been got wrong twice in this file's history.
    if (!c.ok || c.toolName !== "fs.write_file") return;
    const p = c.args["path"];
    if (typeof p === "string" && isSpecPath(p)) out.push({ path: p, index });
  });
  return out;
}

function specPathsTouched(calls: CallRecord[]): string[] {
  const out: string[] = [];
  for (const c of calls) {
    if (!c.ok) continue;
    // The spec the suite ran counts as seen: 20261019T171551Z scaffolded,
    // ran green and was told "no Playwright spec file exists", because the
    // generator reports no artefacts and the agent never opened the file.
    const p =
      c.server === "fs"
        ? c.args["path"]
        : c.toolName === "pw.run_tests"
          ? c.args["spec"]
          : undefined;
    if (typeof p === "string" && isSpecPath(p)) out.push(p);
  }
  return out;
}

/**
 * The workspace files a spec imports by relative path, without extension
 * (`tests/a.spec.ts` importing `../pages/home.page` gives `pages/home.page`).
 */
function importsOf(text: string, specPath: string): string[] {
  const dir = specPath.replace(/\\/g, "/").split("/").slice(0, -1);
  return [...text.matchAll(/\b(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)].map((m) => {
    const parts = [...dir];
    for (const seg of String(m[1]).split("/")) {
      if (seg === "..") parts.pop();
      else if (seg !== "." && seg !== "") parts.push(seg);
    }
    return parts.join("/").replace(/\.[cm]?[jt]sx?$/i, "");
  });
}

/** File contents, or undefined when it is absent or unreadable. */
/** A navigation to an absolute address, as a string literal (see 2a above). */
export const ABSOLUTE_GOTO = /\.goto\s*\(\s*["'`]https?:\/\//;

function readIfPresent(workspaceDir: string, rel: string): string | undefined {
  try {
    const abs = resolve(workspaceDir, rel);
    return existsSync(abs) ? readFileSync(abs, "utf8") : undefined;
  } catch {
    return undefined;
  }
}

function fileExists(workspaceDir: string, rel: string): boolean {
  const abs = resolve(workspaceDir, rel);
  return existsSync(abs) && statSync(abs).isFile();
}

/** What was tried for a tool, successful or not — the "not attempted" signal. */
function attempts(calls: CallRecord[], toolName: string): Array<{ action?: string; ok: boolean }> {
  return calls
    .filter((c) => c.toolName === toolName)
    .map((c) => (c.action !== undefined ? { action: c.action, ok: c.ok } : { ok: c.ok }));
}

function refusedNames(refused: Array<{ toolName: string; reason: string }>): string[] {
  return [...new Set(refused.map((r) => r.toolName))];
}

function skippedOnly(r: Record<string, unknown>): boolean {
  return Number(r["failed"] ?? 0) === 0 && Number(r["skipped"] ?? 0) > 0;
}

/**
 * A weaker-than-design item the agent has not yet been told about is a gap
 * (one fix attempt); one it was already told about in an earlier verify of
 * this run goes to the reviewer and no longer stops the run. Decided 19 Oct
 * 2026 after 20261019T200105Z.
 */
export function splitReviewItems(
  items: readonly string[],
  events: readonly AnyRunEvent[],
): { fresh: string[]; forReview: string[] } {
  const askedBefore = new Set(
    events
      .filter((e) => e.kind === "verify")
      .flatMap((e) => (e.payload as unknown as VerifyPayload).gaps ?? [])
      .filter((g) => g.code === "test-is-weaker-than-its-design")
      .flatMap((g) => {
        const listed = (g.evidence as { items?: unknown } | undefined)?.items;
        return Array.isArray(listed) ? listed.map(String) : [];
      }),
  );
  return {
    fresh: items.filter((x) => !askedBefore.has(x)),
    forReview: items.filter((x) => askedBefore.has(x)),
  };
}

/**
 * Cross-browser items whose test did not run in a browser the item names, as
 * sentences for the reviewer. Read from the last run of the whole suite: a
 * suite with one Playwright project records no per-browser results, and is
 * one browser.
 */
export function browsersNotCovered(
  design: TestDesign,
  features: ReadonlyArray<{ text: string }>,
  lastRun: unknown,
  opts: { story?: string | number } = {},
): string[] {
  const items = design.items.filter((it) => it.type === "cross-browser");
  if (items.length === 0 || !lastRun) return [];
  const rows = asArray(asRecord(lastRun)?.["tests"])
    .map((r) => asRecord(r))
    .filter((r): r is Record<string, unknown> => !!r);
  const out: string[] = [];
  for (const f of features) {
    const covered = coverageOf(design, {
      featureText: f.text,
      ...(opts.story !== undefined ? { story: opts.story } : {}),
    });
    for (const it of items) {
      const scenario = covered.get(it.id)?.scenario;
      if (!scenario) continue;
      const row = rows.find((r) => sameTest(scenario, String(r["title"] ?? "")));
      if (!row) continue;
      const ranIn = asArray(row["browsers"])
        .map((b) => String(asRecord(b)?.["project"] ?? ""))
        .filter(Boolean);
      const missing = browsersNotRun(it, ranIn.length > 0 ? ranIn : undefined);
      if (missing.length > 0)
        out.push(
          `${it.id} is a cross-browser test for ${missing.join(" and ")} as well, and the suite ran it in ` +
            `${ranIn.length > 0 ? ranIn.join(", ") : "one browser only (the project has one Playwright project)"}: ` +
            "it has not been checked there. Add a project for the browser to playwright.config.ts",
        );
    }
  }
  return [...new Set(out)];
}
