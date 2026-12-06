/**
 * Approved images for the visual kind of test (3.0.0).
 *
 * ── The rule ──
 * An approved image (a Playwright snapshot baseline) is created or changed
 * only when a person approves that exact image. No run of the suite does it.
 *
 * Left to itself Playwright writes a missing baseline on the first run and
 * passes against it on the second: the first picture the test ever took would
 * become "what the page should look like" with nobody having looked at it —
 * and a page that was already broken would be approved by default. So:
 *
 *   - `pw.run_tests` records every baseline image before the suite runs. One
 *     that appeared during the run is taken out again and kept as a
 *     CANDIDATE; one that changed is put back as it was, and the new picture
 *     kept as a candidate. A comparison that failed leaves the picture it took
 *     as a candidate too.
 *   - `pw.approve_snapshots` asks a person, naming each candidate file. On
 *     approval the candidate — the same bytes, checked by hash — becomes the
 *     baseline. On denial nothing is written, and the same baseline cannot be
 *     put to a person again in that run.
 *
 * Candidates live in `.aqa-report/snapshot-candidates/`, with an index of
 * what each is for.
 */

import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { AnyRunEvent } from "../types.js";
import { asArray, asRecord } from "../verify/evidence.js";

export const SNAPSHOT_TOOL = "pw.approve_snapshots";
export const CANDIDATES_DIR = join(".aqa-report", "snapshot-candidates");
const INDEX = "index.json";

export interface SnapshotCandidate {
  /** The approved image's place, workspace-relative with forward slashes. */
  baseline: string;
  /** The picture waiting for a person, workspace-relative. */
  candidate: string;
  /** "new": there is no approved image yet. "changed": the page differs from it. */
  state: "new" | "changed";
  /** sha256 of the candidate: what a person approves is what gets written. */
  sha256: string;
  /** Playwright's picture of the difference, for a changed image. */
  diff?: string;
  test?: string;
}

const SKIP = new Set([
  "node_modules",
  ".git",
  ".aqa",
  ".aqa-report",
  "test-results",
  "playwright-report",
  "dist",
  "build",
  "coverage",
]);

/** A folder Playwright keeps baselines in: `<spec>-snapshots`, `__screenshots__`, `__snapshots__`. */
const isBaselineDir = (name: string): boolean =>
  name.endsWith("-snapshots") || name === "__screenshots__" || name === "__snapshots__";

const slash = (p: string): string => p.split(sep).join("/");
const same = (p: string): string =>
  process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p);
const hash = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** Every baseline image in the workspace, with its bytes. */
export function readBaselines(workspace: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (dir: string, inBaselines: boolean, depth: number): void => {
    if (depth > 12) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(dir, name);
      let isDir = false;
      try {
        isDir = statSync(full).isDirectory();
      } catch {
        continue;
      }
      if (isDir) {
        if (!SKIP.has(name)) walk(full, inBaselines || isBaselineDir(name), depth + 1);
      } else if (inBaselines && /\.png$/i.test(name)) {
        try {
          out.set(full, readFileSync(full));
        } catch {
          /* unreadable: not a baseline this run can vouch for */
        }
      }
    }
  };
  walk(workspace, false, 0);
  return out;
}

function readIndex(workspace: string): SnapshotCandidate[] {
  try {
    const raw = JSON.parse(readFileSync(join(workspace, CANDIDATES_DIR, INDEX), "utf8")) as unknown;
    return Array.isArray(raw) ? (raw as SnapshotCandidate[]) : [];
  } catch {
    return [];
  }
}

function writeIndex(workspace: string, list: SnapshotCandidate[]): void {
  const dir = join(workspace, CANDIDATES_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, INDEX), JSON.stringify(list, null, 2) + "\n", "utf8");
}

/** The candidates waiting for a person, whose picture is still on disk. */
export function waitingCandidates(workspace: string): SnapshotCandidate[] {
  return readIndex(workspace).filter((c) => existsSync(join(workspace, c.candidate)));
}

interface ReportAttachment {
  name?: string;
  path?: string;
}

/** A failed comparison in Playwright's report: the picture taken, and what it was compared with. */
export interface FailedComparison {
  test: string;
  expected: string;
  actual: string;
  diff?: string;
}

/** The failed screenshot comparisons in a parsed Playwright JSON report. */
export function failedComparisons(report: unknown): FailedComparison[] {
  const out: FailedComparison[] = [];
  const walk = (suites: unknown[]): void => {
    for (const s of suites) {
      const suite = asRecord(s);
      if (!suite) continue;
      for (const sp of asArray(suite["specs"])) {
        const spec = asRecord(sp);
        const title = typeof spec?.["title"] === "string" ? spec["title"] : "";
        for (const t of asArray(spec?.["tests"])) {
          const results = asArray(asRecord(t)?.["results"]);
          // The last attempt is the test's result.
          const last = asRecord(results[results.length - 1]);
          const atts = asArray(last?.["attachments"]).map((a) => asRecord(a) as ReportAttachment);
          for (const a of atts) {
            const m = /^(.*)-expected\.png$/.exec(a?.name ?? "");
            if (!m || !a.path) continue;
            const actual = atts.find((x) => x?.name === `${m[1]}-actual.png` && x.path);
            if (!actual?.path) continue;
            const diff = atts.find((x) => x?.name === `${m[1]}-diff.png` && x.path);
            out.push({
              test: title,
              expected: a.path,
              actual: actual.path,
              ...(diff?.path ? { diff: diff.path } : {}),
            });
          }
        }
      }
      walk(asArray(suite["suites"]));
    }
  };
  walk(asArray(asRecord(report)?.["suites"]));
  return out;
}

/**
 * After a run of the suite: undo what the run did to the baselines, and keep
 * each new picture as a candidate. Returns the candidates this run produced.
 */
export function withholdBaselines(
  workspace: string,
  before: Map<string, Buffer>,
  report: unknown,
): SnapshotCandidate[] {
  const produced: SnapshotCandidate[] = [];
  const dir = join(workspace, CANDIDATES_DIR);
  const rel = (p: string): string => slash(relative(workspace, p));
  const keep = (
    baselineAbs: string,
    picture: Buffer,
    state: SnapshotCandidate["state"],
    extra: { diff?: string; test?: string } = {},
  ): void => {
    const sha = hash(picture);
    mkdirSync(dir, { recursive: true });
    const name = `${sha.slice(0, 12)}-${basename(baselineAbs)}`;
    writeFileSync(join(dir, name), picture);
    let diff: string | undefined;
    if (extra.diff && existsSync(extra.diff)) {
      diff = `${sha.slice(0, 12)}-diff-${basename(baselineAbs)}`;
      copyFileSync(extra.diff, join(dir, diff));
    }
    produced.push({
      baseline: rel(baselineAbs),
      candidate: slash(join(CANDIDATES_DIR, name)),
      state,
      sha256: sha,
      ...(diff ? { diff: slash(join(CANDIDATES_DIR, diff)) } : {}),
      ...(extra.test ? { test: extra.test } : {}),
    });
  };

  const after = readBaselines(workspace);
  for (const [file, bytes] of after) {
    const was = before.get(file);
    if (!was) {
      // Written by this run: Playwright's "a snapshot doesn't exist, writing actual".
      keep(file, bytes, "new");
      rmSync(file, { force: true });
    } else if (!was.equals(bytes)) {
      // Replaced by this run (an update mode set somewhere): put the approved one back.
      keep(file, bytes, "changed");
      writeFileSync(file, was);
    }
  }
  // A baseline the run deleted is put back as well.
  for (const [file, bytes] of before) {
    if (!after.has(file)) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
  }
  for (const c of failedComparisons(report)) {
    // Only an image that is one of this workspace's baselines. Matched without
    // regard to case on Windows, where a drive letter is written either way.
    const named = same(isAbsolute(c.expected) ? c.expected : resolve(workspace, c.expected));
    const baselineAbs = [...before.keys()].find((k) => same(k) === named);
    if (!baselineAbs || !existsSync(c.actual)) continue;
    if (produced.some((p) => p.baseline === rel(baselineAbs))) continue;
    keep(baselineAbs, readFileSync(c.actual), "changed", {
      test: c.test,
      ...(c.diff ? { diff: c.diff } : {}),
    });
  }

  if (produced.length > 0) {
    // The newest picture for a baseline replaces an older one for the same.
    const fresh = new Set(produced.map((p) => p.baseline));
    writeIndex(workspace, [
      ...waitingCandidates(workspace).filter((c) => !fresh.has(c.baseline)),
      ...produced,
    ]);
  }
  return produced;
}

export interface ApproveResult {
  written: Array<{ baseline: string; state: string; sha256: string }>;
  /** Baselines named that have no candidate waiting, each with why. */
  notWritten: Array<{ baseline: string; why: string }>;
}

/**
 * Makes each named candidate the approved image. Called only after a person
 * has approved the call (runtime/loop.ts puts every `pw.approve_snapshots` to
 * one). `shown` is the hash of each picture as it was when the person was
 * asked (`shownSnapshots`); a baseline without one, or whose picture no longer
 * has that hash, is not written.
 */
export function approveSnapshots(
  workspace: string,
  baselines: readonly string[],
  shown: Readonly<Record<string, string>>,
): ApproveResult {
  const index = waitingCandidates(workspace);
  const result: ApproveResult = { written: [], notWritten: [] };
  const done = new Set<string>();
  for (const named of baselines) {
    const wanted = slash(named).replace(/^\.\//, "");
    const c = index.find((x) => x.baseline === wanted);
    if (!c) {
      result.notWritten.push({
        baseline: named,
        why: "no picture is waiting for this baseline — run the suite first; pw.run_tests lists the candidates under snapshots",
      });
      continue;
    }
    const target = resolve(workspace, c.baseline);
    const inside = slash(relative(workspace, target));
    if (inside.startsWith("..") || isAbsolute(inside)) {
      result.notWritten.push({ baseline: named, why: "the baseline is outside the workspace" });
      continue;
    }
    const picture = readFileSync(join(workspace, c.candidate));
    // The hash fixed when the person was asked, not the one the index holds
    // now: the index is a file in the workspace, and could have been rewritten
    // between the question and this call.
    const seen = shown[c.baseline];
    if (!seen) {
      result.notWritten.push({
        baseline: named,
        why: "no picture was shown to a person for this baseline, so there is nothing they approved",
      });
      continue;
    }
    if (hash(picture) !== seen || c.sha256 !== seen) {
      result.notWritten.push({
        baseline: named,
        why: "the candidate file changed after it was taken, so it is not the picture that was shown; run the suite again",
      });
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, picture);
    done.add(c.baseline);
    result.written.push({ baseline: c.baseline, state: c.state, sha256: c.sha256 });
  }
  if (done.size > 0)
    writeIndex(
      workspace,
      readIndex(workspace).filter((c) => !done.has(c.baseline)),
    );
  return result;
}

// ── What the loop and the reviewer need ──

const baselinesOf = (args: Record<string, unknown>): string[] =>
  asArray(args["baselines"])
    .filter((b): b is string => typeof b === "string")
    .map((b) => slash(b).replace(/^\.\//, ""));

/** Baselines a person has already declined in this run. Denied is final. */
export function deniedBaselines(events: AnyRunEvent[]): Set<string> {
  const out = new Set<string>();
  const asked = new Map<string, string[]>();
  for (const e of events) {
    const p = asRecord(e.payload as unknown);
    const id = typeof p?.["approvalId"] === "string" ? p["approvalId"] : "";
    if (!id) continue;
    if (e.kind === "approval_requested") {
      const list = asArray(p?.["calls"])
        .map((c) => asRecord(c))
        .filter((c) => c?.["toolName"] === SNAPSHOT_TOOL)
        .flatMap((c) => baselinesOf(asRecord(c?.["args"]) ?? {}));
      if (list.length > 0) asked.set(id, list);
    } else if (e.kind === "approval_resolved" && p?.["decision"] !== "approved") {
      for (const b of asked.get(id) ?? []) out.add(b);
    }
  }
  return out;
}

/**
 * The hash of the picture waiting for each baseline a call names, read from
 * the picture file itself at the moment a person is asked. The loop puts it on
 * the call, so the ledger records what was shown and the tool can refuse
 * anything else.
 */
export function shownSnapshots(
  call: { toolName: string; args: Record<string, unknown> },
  workspace: string | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!workspace || call.toolName !== SNAPSHOT_TOOL) return out;
  const waiting = waitingCandidates(workspace);
  for (const b of baselinesOf(call.args)) {
    const c = waiting.find((x) => x.baseline === b);
    if (!c) continue;
    try {
      out[b] = hash(readFileSync(join(workspace, c.candidate)));
    } catch {
      /* unreadable: nothing was shown for it */
    }
  }
  return out;
}

/** The baselines of this call that a person already declined, if any. */
export function redoesDeniedSnapshot(
  call: { toolName: string; args: Record<string, unknown> },
  events: AnyRunEvent[],
): string[] {
  if (call.toolName !== SNAPSHOT_TOOL) return [];
  const denied = deniedBaselines(events);
  return baselinesOf(call.args).filter((b) => denied.has(b));
}

/**
 * What the reviewer is told with a `pw.approve_snapshots` request: for each
 * baseline, the file to open and look at before deciding.
 */
export function snapshotNote(
  calls: ReadonlyArray<{ toolName: string; args: Record<string, unknown> }>,
  workspace: string | undefined,
): string {
  if (!workspace) return "";
  const named = calls
    .filter((c) => c.toolName === SNAPSHOT_TOOL)
    .flatMap((c) => baselinesOf(c.args));
  if (named.length === 0) return "";
  const waiting = waitingCandidates(workspace);
  const lines = [
    "Approving makes each picture below the image the visual test is compared against from now on.",
    "Open each file and look at it first: approve only a page that looks as it should.",
  ];
  for (const b of named) {
    const c = waiting.find((x) => x.baseline === b);
    if (!c) {
      lines.push(
        `  - ${b}: no picture is waiting for it (the call will write nothing for this one)`,
      );
      continue;
    }
    lines.push(
      `  - ${b} — ${c.state === "new" ? "FIRST image: there is none approved yet" : "CHANGE to the approved image"}` +
        (c.test ? `, from the test "${c.test}"` : ""),
      `      picture:  ${resolve(workspace, c.candidate)}`,
    );
    if (c.state === "changed") lines.push(`      approved: ${resolve(workspace, c.baseline)}`);
    if (c.diff) lines.push(`      difference: ${resolve(workspace, c.diff)}`);
  }
  return lines.join("\n");
}
