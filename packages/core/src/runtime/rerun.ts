/**
 * When is running the suite again worth a step?
 *
 * ── Why this is one predicate and not two opinions ──
 * The runtime decides for itself when to run the suite (`Skill.autoRun`), and
 * the story rules decide when the model may not. Those are the same question
 * asked from two sides, and in 20260928T082428Z they disagreed: the runtime ran
 * the suite, the model then ran the identical suite again with nothing changed
 * in between, and the third run was the runtime's once an edit had landed. Two
 * useful runs, one wasted, no rule against it — because the condition lived
 * inside the skill and nothing else could see it.
 *
 * So it lives here, once. `suiteChangedSinceLastFullRun` answers "would a run
 * now see anything new?", and both callers take their answer from it.
 */

import type { AnyRunEvent } from "../types.js";
import { completedCalls, successful } from "../verify/evidence.js";

/**
 * Arguments that make a run a FILTERED one: it proves a test, not the suite.
 *
 * A `grep`-ed run belongs to whoever is repairing one test. It is never the
 * baseline a report or a triage is counted from, and it never satisfies "the
 * suite has run".
 */
export const FILTERED = [
  "grep",
  "grepInvert",
  "grep-invert",
  "shard",
  "project",
  "lastFailed",
  "last-failed",
];

/** Is this a whole-suite run, as opposed to one narrowed to a test? */
export function isFullRun(args: Record<string, unknown>): boolean {
  return !FILTERED.some((k) => args[k] !== undefined && args[k] !== "");
}

/** Files whose content can change what the suite does. */
// The files whose change alters what a run EXECUTES. A .feature file is not
// one of them: Playwright runs the generated spec, and an edited scenario
// changes nothing until bdd2pw.scaffold regenerates the spec from it — which is
// counted below. Run 20261012T001248Z re-ran an unchanged suite seven times,
// once after every feature-file edit.
const SUITE_FILE = /\.(spec|test|page)\.[cm]?[jt]sx?$/i;

/**
 * The files a person reads before the suite's first run: what runs, and the
 * scenarios it was written from.
 */
const REVIEWED_FILE = /\.(spec|test|page)\.[cm]?[jt]sx?$|\.feature$/i;

/**
 * Whether a scenario, a test or a page object was written after this event.
 * A reviewer who declined to run the suite and said what to change is asked
 * again once this is true, and not before: the same files would be the same
 * question (`runtime/loop.ts`, "a declined suite run").
 */
export function suiteFilesWrittenSince(events: AnyRunEvent[], eventId: number): boolean {
  return completedCalls(events).some(
    (c) =>
      c.ok &&
      c.eventId > eventId &&
      (c.toolName === "bdd2pw.scaffold" ||
        ((c.toolName === "fs.write_file" || c.toolName === "fs.replace_in_file") &&
          REVIEWED_FILE.test(String(c.args["path"] ?? "")))),
  );
}

export interface RerunState {
  /** The ledger event id of the last unfiltered run, when there was one. */
  lastFullRun?: number;
  /** Suite files written since that run — the reason another run would differ. */
  changed: string[];
  /**
   * The one run of unchanged bytes that IS worth a step: the suite's first
   * failure, run again before anything is judged.
   *
   * Triage answers a first failing report with "run it again unchanged" — a
   * first failure does not tell a flake or a slow start from a defect — and
   * `staleRerun` refused exactly that run, in every run that reached it
   * (20261113T224736Z, …232526Z, 20261114T011832Z: the note at one event, the
   * refusal four events later). The runtime now makes that run itself, and the
   * gate lets it through, from this one flag: the latest triage is the run's
   * first, it found failures, and no full run has happened since.
   *
   * And once more for a test that failed for the FIRST time in that re-run. In
   * 20261115T144048Z (TOOL-9, the application just started) one test failed
   * the first run and passed the second, and two others passed the first and
   * failed the second. Those two had failed once — exactly what the re-run
   * exists to look at again — but the re-run had been spent: each passed when
   * run alone, a full run was refused as "nothing has changed", and the story
   * was blocked on a suite that four runs in a row then passed. Bounded by
   * `MAX_UNCHANGED_RERUNS`: an application that fails a different test every
   * time is not something more runs settle.
   */
  retryOwed: boolean;
  /** Tests whose first failure in this run is in the latest report; why a second re-run is owed. */
  newFailures: string[];
  /**
   * The last unfiltered run stopped at a spec that does not compile, and no
   * file has been written (and nothing scaffolded) since: the error it stopped
   * at. Another run reads the same file and stops at the same place.
   *
   * A run that does not compile is a failed call, so it never became "the last
   * full run", and every write before it still counted as a change not yet
   * run. In 20261209T162454Z (SCRUM-47, live SauceDemo) two edits left half a
   * comment line behind as code; the runtime then ran the suite before every
   * turn and the model ran it again in the turn: fifteen runs of the same
   * file, each ending at "Unexpected token (107:56)", until the run was
   * blocked with nothing repaired.
   */
  uncompiled?: string;
}

/** How `pw.run_tests` begins its answer when the spec could not be loaded. */
export const SPEC_DOES_NOT_COMPILE = "the spec does not compile";

function suiteWrite(c: { ok: boolean; toolName: string; args: Record<string, unknown> }): boolean {
  return (
    c.ok &&
    (c.toolName === "bdd2pw.scaffold" ||
      ((c.toolName === "fs.write_file" || c.toolName === "fs.replace_in_file") &&
        SUITE_FILE.test(String(c.args["path"] ?? ""))))
  );
}

/**
 * The images a person approved in this call (`pw.approve_snapshots`), by file.
 *
 * An approved image changes what a visual test is compared with as surely as
 * an edit changes a spec: before it the test fails for want of an image, after
 * it the test can pass. In 20261210T154656Z-376e1170 (SCRUM-46) three images
 * were approved, the visual test then passed when run alone, and the full run
 * was refused twice as "nothing in the suite has changed". The last full run
 * stayed the one from before the approval, so the run's report listed the
 * visual test as failed and counted 6 failures for 3.
 */
function approvedImages(c: { ok: boolean; toolName: string; result?: unknown }): string[] {
  if (!c.ok || c.toolName !== "pw.approve_snapshots") return [];
  const written = (c.result as { written?: unknown } | null | undefined)?.written;
  if (!Array.isArray(written)) return [];
  return written
    .map((w) => String((w as { baseline?: unknown } | null)?.baseline ?? ""))
    .filter(Boolean);
}

/** The compile error of the last unfiltered run, while nothing has been written after it. */
function uncompiledAndUntouched(calls: ReturnType<typeof completedCalls>): string | undefined {
  const full = calls.filter((c) => c.toolName === "pw.run_tests" && isFullRun(c.args));
  const last = full[full.length - 1];
  if (!last || last.ok) return undefined;
  const result = last.result;
  const message =
    typeof result === "object" && result !== null
      ? String((result as Record<string, unknown>)["message"] ?? "")
      : "";
  if (!message.startsWith(SPEC_DOES_NOT_COMPILE)) return undefined;
  // Any file written after it, not only a spec or a page object: the error may
  // be in a helper the spec imports, and the repair of that must end this too.
  if (
    calls.some(
      (c) =>
        c.eventId > last.eventId &&
        (suiteWrite(c) ||
          (c.ok && (c.toolName === "fs.write_file" || c.toolName === "fs.replace_in_file"))),
    )
  )
    return undefined;
  const at = message.indexOf("\n");
  return (at === -1 ? message : message.slice(at + 1)).trim();
}

/** Full runs of unchanged bytes the runtime makes on its own, after the first. */
export const MAX_UNCHANGED_RERUNS = 2;

/**
 * What has happened to the suite since it last ran in full.
 *
 * `lastFullRun` absent means it has never run: the first run is always worth
 * making. `changed` empty with `lastFullRun` set means a second run would
 * execute the same bytes against the same application and print the same
 * numbers.
 */
export function suiteChangedSinceLastFullRun(events: AnyRunEvent[]): RerunState {
  const calls = completedCalls(events);
  const runs = successful(calls, "pw.run_tests").filter((c) => isFullRun(c.args));
  const last = runs[runs.length - 1];
  const broken = uncompiledAndUntouched(calls);
  const uncompiled = broken !== undefined ? { uncompiled: broken } : {};
  if (!last) return { changed: [], retryOwed: false, newFailures: [], ...uncompiled };
  const changed = calls
    .filter(
      (c) =>
        c.ok &&
        (c.toolName === "fs.write_file" || c.toolName === "fs.replace_in_file") &&
        SUITE_FILE.test(String(c.args["path"] ?? "")) &&
        c.eventId > last.eventId,
    )
    .map((c) => String(c.args["path"] ?? ""));
  // A scaffold after the last run regenerated the spec: that does change it.
  for (const c of calls)
    if (c.ok && c.toolName === "bdd2pw.scaffold" && c.eventId > last.eventId)
      changed.push(`spec regenerated from ${String(c.args["feature"] ?? "the feature file")}`);
  // So does an image a person approved after it.
  for (const c of calls)
    if (c.eventId > last.eventId)
      for (const image of approvedImages(c)) changed.push(`approved image ${image}`);
  type Triage = { attempt?: number; cleared?: boolean; verdicts?: Array<{ test?: unknown }> };
  const triages = events.filter((e) => e.kind === "triage");
  const triage = triages[triages.length - 1];
  const verdict = triage?.payload as Triage | undefined;
  const failed = (t: Triage | undefined) =>
    (t?.verdicts ?? []).map((v) => String(v?.test ?? "")).filter(Boolean);
  const before = new Set(triages.slice(0, -1).flatMap((t) => failed(t.payload as Triage)));
  const newFailures = failed(verdict).filter((t) => !before.has(t));
  // Full runs so far that executed the same bytes as the run before them.
  const wroteBetween = (from: number, to: number) =>
    calls.some(
      (c) =>
        c.ok &&
        c.eventId > from &&
        c.eventId < to &&
        (c.toolName === "bdd2pw.scaffold" ||
          approvedImages(c).length > 0 ||
          ((c.toolName === "fs.write_file" || c.toolName === "fs.replace_in_file") &&
            SUITE_FILE.test(String(c.args["path"] ?? "")))),
    );
  const unchangedReruns = runs.filter(
    (r, i) => i > 0 && !wroteBetween((runs[i - 1] as typeof r).eventId, r.eventId),
  ).length;
  const judged =
    changed.length === 0 &&
    triage !== undefined &&
    triage.eventId > last.eventId &&
    verdict?.cleared !== true &&
    failed(verdict).length > 0;
  const first = judged && verdict?.attempt === 1;
  const again =
    judged &&
    (verdict?.attempt ?? 0) > 1 &&
    newFailures.length > 0 &&
    unchangedReruns < MAX_UNCHANGED_RERUNS;
  return {
    lastFullRun: last.eventId,
    changed: [...new Set(changed)],
    retryOwed: first || again,
    newFailures: again ? newFailures : [],
    ...uncompiled,
  };
}

/** "a.spec.ts and 2 more", for a refusal or a why-line. */
export function nameChanged(changed: string[]): string {
  const first = changed[0] ?? "";
  return changed.length > 1 ? `${first} and ${changed.length - 1} more` : first;
}
