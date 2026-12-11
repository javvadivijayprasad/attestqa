/**
 * Scenarios a person adds at the design approval (3.2.0, `agent.own_scenarios`).
 *
 * The design a model proposes is approved or denied as a whole. A tester who
 * reads it often knows one more case worth a test. Until now the only way to
 * get it was to deny the design and describe the case in the reason, and hope
 * the next draft had it. With this on, the person writes the scenario as
 * Given / When / Then beside the proposed cases and approves once.
 *
 * An added scenario becomes an ordinary item of the design: the next free
 * `D<n>`, with its scenario, marked `addedBy`. Everything that reads the
 * approved design reads it like any other item, so the scenario is written to
 * the feature file, held to what was approved (`strayFromApproved`), traced and
 * verified by the rules that were there.
 *
 * Two things are specific to it. Its source is the person at the approval, so
 * the design check does not ask it for a criterion, and it may cover the story
 * as a whole ("not in the story"). And because that is a way round the source
 * rule, the mark is not the model's to set: an item carrying `addedBy` must be
 * one the ledger shows a person added (`unprovenAdded`).
 */
import type { AnyRunEvent } from "../types.js";
import { asRecord } from "../verify/evidence.js";

/** The kinds of test a person can add a scenario of: those that need nothing but the scenario. */
export const ADDABLE_KINDS = ["functional", "security"] as const;

/** One scenario as a person wrote it at the approval. */
export interface AddedScenario {
  /** A criterion of the story ("AC-2"), or "story" for a case the story does not state. */
  covers: string;
  /** "functional" or "security". */
  type: string;
  title: string;
  /** One line each, beginning Given, When, Then, And or But. */
  steps: string[];
}

/** What became of an added scenario: the item it is in the design, or why it was left out. */
export interface AddedOutcome extends AddedScenario {
  id?: string;
  left?: string;
}

/** What a run tells the person answering about adding scenarios (written to the approval file). */
export interface Adding {
  /** The kinds of test a scenario can be added as, of those in scope for this run. */
  kinds: string[];
  /** The story's criteria a scenario can cover. */
  criteria: string[];
  /** Every kind of test in scope for the run: what the design is checked against. */
  inScope: string[];
  /** The run offers the value generator, so a stated range is checked as the run checks it. */
  examples?: boolean;
}

const MAX_ADDED = 10;

/**
 * The scenarios of an answer, read strictly: anything that is not a scenario
 * with a title and lines of text is dropped here, and the rest is checked by
 * the design rules like a model's item.
 */
export function readAdded(raw: unknown): AddedScenario[] {
  if (!Array.isArray(raw)) return [];
  const out: AddedScenario[] = [];
  for (const x of raw.slice(0, MAX_ADDED)) {
    const r = asRecord(x);
    if (!r) continue;
    const steps = Array.isArray(r["steps"]) ? r["steps"] : [];
    if (typeof r["title"] !== "string" || !steps.every((s) => typeof s === "string")) continue;
    out.push({
      covers: String(r["covers"] ?? "story").trim() || "story",
      type: String(r["type"] ?? "functional")
        .trim()
        .toLowerCase(),
      title: r["title"].trim().replace(/\s+/g, " ").slice(0, 200),
      steps: (steps as string[])
        .map((s) => s.trim().replace(/\s+/g, " ").slice(0, 400))
        .filter(Boolean),
    });
  }
  return out;
}

/**
 * The scenario as the text of an editor gives it: an optional first line
 * `Scenario: <title>`, then one step a line. Blank lines and `#` comments are
 * skipped.
 */
export function scenarioFromText(text: string): { title: string; steps: string[] } {
  let title = "";
  const steps: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const named = /^Scenario(?: Outline)?:\s*(.*)$/i.exec(line);
    if (named && steps.length === 0 && !title) title = (named[1] ?? "").trim();
    else steps.push(line);
  }
  return { title, steps };
}

const stepText = (s: string): string => s.replace(/^(Given|When|Then|And|But)\s+/, "");

/**
 * The design item an added scenario is. The fields a design item has besides
 * its scenario are read off the scenario: the conditions are what it sets up
 * and does, the expected result is what its Then steps say.
 */
export function itemFromAdded(a: AddedScenario, id: string, by: string): Record<string, unknown> {
  const conditions: string[] = [];
  const expected: string[] = [];
  let then = false;
  for (const s of a.steps) {
    const k = /^(Given|When|Then|And|But)\s/.exec(s)?.[1];
    if (k === "Given" || k === "When") then = false;
    if (k === "Then") then = true;
    (then ? expected : conditions).push(stepText(s));
  }
  return {
    id,
    covers: a.covers,
    type: a.type,
    technique: "error-guessing",
    conditions: conditions.length > 0 ? conditions : [a.title],
    expected: expected.join("; "),
    source: /^story$/i.test(a.covers)
      ? `the reviewer (${by})`
      : `${a.covers}, the reviewer (${by})`,
    scenario: { title: a.title, steps: a.steps },
    addedBy: by,
  };
}

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function itemsOf(args: Record<string, unknown> | undefined): Record<string, unknown>[] {
  const items = Array.isArray(args?.["items"]) ? (args?.["items"] as unknown[]) : [];
  return items.map((x) => asRecord(x)).filter((x): x is Record<string, unknown> => !!x);
}

/** The items of a design that carry a person's mark. */
export function addedItems(args: Record<string, unknown> | undefined): Record<string, unknown>[] {
  return itemsOf(args).filter((it) => it["addedBy"] !== undefined);
}

/** The scenarios a person added in this run and the runtime put in the design, by item id. */
export function addedInRun(events: AnyRunEvent[]): Map<string, AddedOutcome> {
  const out = new Map<string, AddedOutcome>();
  for (const e of events) {
    if (e.kind !== "approval_resolved") continue;
    const p = asRecord(e.payload as unknown);
    if (p?.["decision"] !== "approved" || !Array.isArray(p["added"])) continue;
    for (const raw of p["added"] as unknown[]) {
      const r = asRecord(raw);
      const [scenario] = readAdded([raw]);
      if (!r || !scenario || typeof r["id"] !== "string") continue;
      out.set(r["id"].toUpperCase(), { ...scenario, id: r["id"] });
    }
  }
  return out;
}

/** The added items of the design an earlier run approved, which a route event carries. */
function addedBefore(events: AnyRunEvent[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const e of events) {
    if (e.kind !== "route") continue;
    const because = asRecord(asRecord(e.payload as unknown)?.["because"]);
    for (const key of ["carriedDesign", "previousDesign"])
      out.push(...addedItems(asRecord(asRecord(because?.[key])?.["args"]) ?? undefined));
  }
  return out;
}

/**
 * Items marked as a person's that the ledger does not show a person added.
 *
 * The mark lifts the source rule, so it has to be earned: by an approval of
 * this run whose answer carried the scenario, or by the design of an earlier
 * run the route recorded (whose own mark was earned the same way).
 */
export function unprovenAdded(args: Record<string, unknown>, events: AnyRunEvent[]): string[] {
  const marked = addedItems(args);
  if (marked.length === 0) return [];
  const here = addedInRun(events);
  const before = addedBefore(events);
  const problems: string[] = [];
  for (const it of marked) {
    const id = String(it["id"] ?? "");
    const sc = asRecord(it["scenario"]);
    const a = here.get(id.toUpperCase());
    const proven =
      (a !== undefined &&
        same(a.steps, sc?.["steps"]) &&
        a.title === sc?.["title"] &&
        a.covers === it["covers"] &&
        a.type === it["type"]) ||
      before.some(
        (b) =>
          same(b["scenario"], it["scenario"]) &&
          b["covers"] === it["covers"] &&
          b["type"] === it["type"],
      );
    if (!proven)
      problems.push(
        `${id || "(no id)"}: "addedBy" marks a scenario a person added at an approval, and the ` +
          "record shows no person adding this one. Remove the field; an item of yours names its " +
          "source like any other",
      );
  }
  return problems;
}

/**
 * Scenarios a person added in this run that a later design of the same run no
 * longer has as they were approved. A person's scenario is theirs to drop, by
 * denying the design and saying so; a new draft does not drop it for them.
 */
export function droppedAdded(args: Record<string, unknown>, events: AnyRunEvent[]): string[] {
  const here = addedInRun(events);
  if (here.size === 0) return [];
  const items = new Map(itemsOf(args).map((it) => [String(it["id"] ?? "").toUpperCase(), it]));
  const problems: string[] = [];
  for (const [id, a] of here) {
    const it = items.get(id);
    const sc = asRecord(it?.["scenario"]);
    if (it && it["addedBy"] !== undefined && same(a.steps, sc?.["steps"])) continue;
    problems.push(
      `${a.id ?? id}: the reviewer added this scenario ("${a.title}") at an approval of this run, ` +
        "and this design leaves it out or changes it. Keep the item exactly as it was recorded: " +
        "its id, its scenario and its addedBy",
    );
  }
  return problems;
}
