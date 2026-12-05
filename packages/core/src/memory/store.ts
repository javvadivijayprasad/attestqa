/**
 * The facts file: written by `aqa memory rebuild`, read by `aqa memory list`
 * and `aqa memory why`.
 *
 *   <ledger>/memory/facts.jsonl     one fact per line, in key order
 *   <ledger>/memory/manifest.json   what it was built from, and its hash
 *
 * `facts.jsonl` is a cache, never a record: the same ledgers rebuild it byte
 * for byte, so it can be deleted, and a hand-edited one is replaced by the
 * next rebuild. The manifest holds the time of the build; the facts file holds
 * no time of its own, which is what lets two builds be compared.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readRuns } from "../design/fingerprint.js";
import type { AnyRunEvent } from "../types.js";
import { asRecord } from "../verify/evidence.js";
import { FACT_KINDS, FACTS_VERSION, parseRef, projectFacts, type Fact } from "./facts.js";

export const MEMORY_DIR = "memory";
export const FACTS_FILE = "facts.jsonl";
export const MEMORY_MANIFEST = "manifest.json";

export interface MemoryManifest {
  factsVersion: number;
  /** The attestqa version that built it. */
  builtBy: string;
  builtAt: string;
  /** Runs whose ledger was read, and how many of them a fact came from. */
  runsRead: number;
  runsWithFacts: number;
  facts: Record<string, number>;
  /** sha256 of `facts.jsonl` as written. */
  factsHash: string;
}

/** The facts as the file holds them: one JSON object per line, a newline after each. */
export function serialiseFacts(facts: readonly Fact[]): string {
  return facts.map((f) => JSON.stringify(f) + "\n").join("");
}

export interface RebuildResult {
  dir: string;
  manifest: MemoryManifest;
  facts: Fact[];
}

export function rebuildMemory(opts: {
  ledgerRoot: string;
  version: string;
  now?: () => Date;
}): RebuildResult {
  const ledgers = readRuns(opts.ledgerRoot).filter((r) => r.events.length > 0);
  const facts = projectFacts(ledgers);
  const text = serialiseFacts(facts);
  const counts: Record<string, number> = {};
  for (const k of FACT_KINDS) counts[k] = facts.filter((f) => f.kind === k).length;
  const manifest: MemoryManifest = {
    factsVersion: FACTS_VERSION,
    builtBy: opts.version,
    builtAt: (opts.now?.() ?? new Date()).toISOString(),
    runsRead: ledgers.length,
    runsWithFacts: new Set(facts.flatMap((f) => f.runs)).size,
    facts: counts,
    factsHash: `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`,
  };
  const dir = join(opts.ledgerRoot, MEMORY_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, FACTS_FILE), text, "utf8");
  writeFileSync(join(dir, MEMORY_MANIFEST), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  return { dir, manifest, facts };
}

export type ReadFacts = { ok: true; facts: Fact[] } | { ok: false; message: string };

export function readFacts(ledgerRoot: string): ReadFacts {
  const file = join(ledgerRoot, MEMORY_DIR, FACTS_FILE);
  if (!existsSync(file))
    return {
      ok: false,
      message: `no facts file at ${file}. Build it first: aqa memory rebuild --ledger ${ledgerRoot}`,
    };
  const facts: Fact[] = [];
  const lines = readFileSync(file, "utf8").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!line.trim()) continue;
    try {
      facts.push(JSON.parse(line) as Fact);
    } catch {
      return {
        ok: false,
        message: `${file} line ${i + 1} is not JSON. Rebuild it: aqa memory rebuild --ledger ${ledgerRoot}`,
      };
    }
  }
  return { ok: true, facts };
}

// ── What a person reads ──

export function renderRebuild(r: RebuildResult): string {
  const lines = [
    `aqa memory: read ${r.manifest.runsRead} run(s); ${r.facts.length} fact(s) from ${r.manifest.runsWithFacts} of them`,
  ];
  for (const k of FACT_KINDS) lines.push(`  ${String(r.manifest.facts[k] ?? 0).padStart(5)}  ${k}`);
  lines.push(`wrote ${join(r.dir, FACTS_FILE)}`);
  return lines.join("\n") + "\n";
}

/** One line for a fact: what it says, without its evidence. */
export function summaryOf(f: Fact): string {
  const v = f.value;
  if (f.kind === "flaky-test")
    return `"${String(v["test"])}" in ${String(v["file"])} changed result ${String(v["flips"])} time(s) with nothing changed in between`;
  if (f.kind === "story-tests")
    return `story ${String(v["story"])} has ${(v["tests"] as unknown[]).length} test(s) in ${String(v["feature"])}, as of run ${String(v["asOfRun"])}`;
  if (f.kind === "repair-worked")
    return `"${String(v["test"])}": ${String(v["failedSelector"])} was repaired${
      v["repairedTo"] ? ` to ${String(v["repairedTo"])}` : ""
    } and the test then passed, ${String(v["times"])} time(s)`;
  return `"${String(v["test"])}": a repair of ${String(v["failedSelector"])} was denied${
    v["reason"] ? ` — "${String(v["reason"])}"` : ""
  }`;
}

const CONFIRMED: Record<string, string> = {
  "suite-results": "two results of the suite, with nothing changed between them",
  "suite-results-across-runs":
    "two results of the suite, in two runs that started from the same version of the project (the application's version is not known)",
  "suite-green": "the suite's own result",
  "suite-green-and-reviewer-approved": "the suite's own result, and a person's approval",
  "reviewer-denied": "a person's denial",
};

/** What confirmed a fact, as a person would say it. */
export function confirmationInWords(confirmedBy: string): string {
  return CONFIRMED[confirmedBy] ?? confirmedBy;
}

export function renderList(facts: readonly Fact[], kind?: string): string {
  const shown = kind ? facts.filter((f) => f.kind === kind) : facts;
  if (shown.length === 0) return "aqa memory: no facts\n";
  return shown.map((f) => `${f.key}\n    ${summaryOf(f)}\n`).join("");
}

/** What one ledger event was, in a line, for a person tracing a fact back. */
function describeEvent(events: AnyRunEvent[], eventId: number): string {
  const e = events.find((x) => x.eventId === eventId);
  if (!e) return "this event is not in the ledger";
  const p = asRecord(e.payload as unknown) ?? {};
  if (e.kind === "call") return `call ${String(p["server"])}.${String(p["toolName"])}`;
  if (e.kind === "observation") {
    const call = events.find((x) => x.eventId === p["eventIdOfCall"]);
    const cp = asRecord(call?.payload as unknown) ?? {};
    const r = asRecord(p["result"]) ?? {};
    const counts =
      typeof r["passed"] === "number"
        ? `: ${String(r["passed"])} passed, ${String(r["failed"])} failed`
        : "";
    return `result of ${String(cp["server"])}.${String(cp["toolName"])}${counts}`;
  }
  if (e.kind === "approval_resolved")
    return `approval ${String(p["approvalId"])} ${String(p["decision"])} by ${String(p["by"])}${
      p["reason"] ? ` — "${String(p["reason"])}"` : ""
    }`;
  return e.kind;
}

/**
 * A fact with the chain behind it: what confirmed it, and each ledger event it
 * was learned from, read from the ledgers as they are now. An event that can
 * no longer be found is said to be missing, never passed over.
 */
export function renderWhy(fact: Fact, ledgerRoot: string): string {
  const runs = new Map(readRuns(ledgerRoot).map((r) => [r.runId, r.events]));
  const lines = [
    fact.key,
    `  ${summaryOf(fact)}`,
    `  confirmed by: ${CONFIRMED[fact.confirmedBy] ?? fact.confirmedBy}`,
    `  learned from:`,
  ];
  for (const text of fact.learnedFrom) {
    const at = parseRef(text);
    const events = at ? runs.get(at.runId) : undefined;
    const what = !at
      ? "not a ledger reference"
      : !events
        ? "the ledger of this run is no longer on disk"
        : describeEvent(events, at.eventId);
    lines.push(`    ${text}  ${what}`);
  }
  return lines.join("\n") + "\n";
}
