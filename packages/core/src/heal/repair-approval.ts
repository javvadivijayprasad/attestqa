import type { AnyRunEvent } from "../types.js";
import { asArray, asRecord, completedCalls, successful } from "../verify/evidence.js";
import { askedFor } from "./locator.js";

/**
 * When a locator repair waits for a person, and what that person is shown.
 *
 * ── Why this exists ──
 * A repair is two steps: `aqa.heal_locator` reads the page and ranks what was
 * on it, then the healer edits the spec with `fs.replace_in_file`. The edit is
 * a workspace write, which the policy executes without asking. Across the
 * recorded runs the two rankers picked a different first candidate in 37 of
 * 147 readings, the best candidate did not match the failed selector in 65 of
 * 154, and the healer made about twice as many edits as it took readings — so
 * some edits had no ranking behind them at all. Nobody was shown any of it.
 *
 * `agent.approve_repairs` turns the edit into a question. Nothing here changes
 * how candidates are found or ranked: this reads what the ledger already holds
 * and decides whether to ask.
 *
 * Everything is derived from the ledger, so a replay asks the same questions.
 */
export type RepairApprovalMode = "off" | "on-disagreement" | "always";

export const REPAIR_APPROVAL_MODES: RepairApprovalMode[] = ["off", "on-disagreement", "always"];

/** The edits a healer can make. The heal role is given only the first. */
const EDIT_TOOLS = new Set(["fs.replace_in_file", "fs.write_file"]);

/** Starts every reason this module gives, so the loop can tell its own asks apart. */
export const REPAIR_ASK = "agent.approve_repairs";

/** Below this, `rankCandidates` found nothing that shares a word with the failed selector. */
const MATCH_SCORE = 10;

interface Ranked {
  expression: string;
  score: number;
  why?: string;
}

/** What stands behind one edit: the reading it follows, and how the edit relates to it. */
export interface RepairEvidence {
  test: string;
  failedSelector: string;
  /** attestqa's first candidate. */
  ours?: Ranked;
  /** pw-self-heal's first candidate, when it gave an opinion. */
  second?: Ranked & { threshold: number; wouldHeal: boolean };
  /** Whether the two first candidates are the same expression. Undefined with no second opinion. */
  agree?: boolean;
  /** The candidate the edit writes, when it writes one of them. */
  chosen?: string;
  /** Other tests the last suite run lost to the same selector. */
  alsoFailing: string[];
}

type Call = { toolName: string; args: Record<string, unknown> };

export function isRepairEdit(call: Call): boolean {
  return EDIT_TOOLS.has(call.toolName);
}

/** Quotes and spacing are how a spec and an error message differ over the same selector. */
function norm(s: string): string {
  // The backslash goes too: some edits arrive with their quotes escaped twice.
  return s
    .replace(/\\?["'`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The last step of a chained selector that names something. Playwright reports
 * `locator('mat-dialog-container').getByRole('button', { name: /submit/i })`
 * where the spec writes `dialog.getByRole("button", { name: /submit/i })`
 * (run 20261024T161322Z), and `getByText('Pliers').first()` where the spec may
 * hold only the `getByText` part.
 */
function lastStep(selector: string): string {
  const steps = selector
    .split(/(?<=\))\s*\.\s*(?=[a-zA-Z]+\()/)
    .filter((s) => !/^(first|last|nth|filter)\(/.test(s));
  return steps[steps.length - 1] ?? selector;
}

/** Whether the text an edit replaces is the selector a reading was about. */
function about(oldText: string, failedSelector: string): boolean {
  const a = norm(oldText);
  const s = norm(failedSelector);
  if (!a || !s || s.startsWith("(")) return false;
  if (s.length >= 4 && a.includes(s)) return true;
  const step = norm(lastStep(failedSelector));
  if (step.length >= 8 && a.includes(step)) return true;
  // The edit the heal tool recommends for a selector used by several tests:
  // `old` is only the part that is wrong, e.g. `name: "Log in" }`.
  if (a.length >= 6 && s.includes(a)) return true;
  const name = askedFor(failedSelector)?.name;
  return !!name && name.length >= 3 && a.includes(`'${norm(name)}'`);
}

function ranked(raw: unknown): Ranked | undefined {
  const r = asRecord(raw);
  const expression = typeof r?.["expression"] === "string" ? r["expression"] : "";
  if (!expression) return undefined;
  return {
    expression,
    score: typeof r?.["score"] === "number" ? r["score"] : 0,
    ...(typeof r?.["why"] === "string" && r["why"] ? { why: r["why"] } : {}),
  };
}

/** The candidate `text` writes: the whole expression first, then a candidate's name alone. */
function chosenFrom(text: string, candidates: unknown[]): string | undefined {
  const t = norm(text);
  const all = candidates.map((c) => ({ c: asRecord(c), r: ranked(c) }));
  for (const { r } of all)
    if (r && t.includes(norm(r.expression.replace(/^page\./, "")))) return r.expression;
  for (const { c, r } of all) {
    const name = typeof c?.["name"] === "string" ? c["name"] : "";
    if (r && name && t.includes(`'${norm(name)}'`)) return r.expression;
  }
  return undefined;
}

/**
 * The reading this edit follows: the latest `aqa.heal_locator` answer about the
 * selector the edit replaces. Undefined when no reading is about that text —
 * the healer changed something no ranking was asked for.
 */
export function repairEvidence(call: Call, events: AnyRunEvent[]): RepairEvidence | undefined {
  if (!isRepairEdit(call)) return undefined;
  const oldText = String(call.args["old"] ?? "");
  const newText = String(call.args["new"] ?? call.args["content"] ?? "");
  const readings = successful(completedCalls(events), "aqa.heal_locator");
  for (let i = readings.length - 1; i >= 0; i--) {
    const res = asRecord(readings[i]?.result);
    const failedSelector = typeof res?.["failedSelector"] === "string" ? res["failedSelector"] : "";
    if (!about(oldText, failedSelector)) continue;
    const candidates = asArray(res?.["candidates"]);
    const ours = ranked(candidates[0]);
    const so = asRecord(res?.["secondOpinion"]);
    const best = typeof so?.["best"] === "string" ? so["best"] : "";
    const chosen = chosenFrom(newText, candidates);
    return {
      test: String(res?.["test"] ?? readings[i]?.args["test"] ?? ""),
      failedSelector,
      ...(ours ? { ours } : {}),
      ...(so && best
        ? {
            second: {
              expression: best,
              score: typeof so["score"] === "number" ? so["score"] : 0,
              threshold: typeof so["threshold"] === "number" ? so["threshold"] : 0,
              wouldHeal: so["wouldHeal"] === true,
            },
            agree: !!ours && ours.expression === best,
          }
        : {}),
      ...(chosen ? { chosen } : {}),
      alsoFailing: asArray(res?.["alsoFailing"]).map(String),
    };
  }
  return undefined;
}

/** What an assertion line checks once its locator is set aside: `).toHaveText("x");`. */
function matcherOf(line: string): string | undefined {
  return /\)\s*(?:\.\s*not\s*)?\.\s*to[A-Za-z]+\([\s\S]*$/.exec(line)?.[0]?.replace(/\s+/g, "");
}

/**
 * Whether `newLine` is `oldLine` with its locator repaired from a reading:
 * the same matcher and expected value, a reading about the old locator that
 * found the control on the page, and a new locator that is one of its
 * candidates. Read by the rule that keeps existing tests as they are
 * (`appendOnlySpec`), which otherwise takes a changed assertion line for a
 * lost assertion.
 */
export function isBackedLocatorChange(
  oldLine: string,
  newLine: string,
  events: AnyRunEvent[],
): boolean {
  const matcher = matcherOf(oldLine);
  if (!matcher || matcher !== matcherOf(newLine)) return false;
  const e = repairEvidence(
    { toolName: "fs.replace_in_file", args: { old: oldLine, new: newLine } },
    events,
  );
  return !!e?.chosen && !!e.ours && e.ours.score >= MATCH_SCORE;
}

/**
 * Why this edit should wait for a person, or undefined when it may go ahead.
 *
 * `on-disagreement` lets through exactly one case: the edit writes the
 * candidate both rankers put first (or attestqa's first, when the second gave
 * no opinion), and that candidate matched the selector that failed. Everything
 * else is one of the four reasons below.
 */
export function repairQuestion(
  mode: RepairApprovalMode,
  call: Call,
  events: AnyRunEvent[],
): string | undefined {
  if (mode === "off" || !isRepairEdit(call)) return undefined;
  const why = doubt(repairEvidence(call, events));
  if (mode === "always")
    return `${REPAIR_ASK} (always): every edit made while repairing a locator waits for a person${
      why ? ` — ${why}` : ""
    }`;
  return why ? `${REPAIR_ASK} (on-disagreement): ${why}` : undefined;
}

function doubt(e: RepairEvidence | undefined): string | undefined {
  if (!e) return "no aqa.heal_locator reading is about the text this edit replaces";
  if (!e.ours || e.ours.score < MATCH_SCORE)
    return "the reading found no control on the page that matches the selector that failed";
  if (!e.chosen) return "the new text is not one of the candidates read from the page";
  if (e.agree === false) return "the two rankers put different candidates first";
  if (e.chosen !== e.ours.expression)
    return "the edit writes a candidate that neither ranker put first";
  return undefined;
}

/** What the reviewer reads above the edits: one block per repair that is being asked about. */
export function repairNote(calls: Call[], events: AnyRunEvent[]): string | undefined {
  const blocks = calls.filter(isRepairEdit).map((call) => {
    const e = repairEvidence(call, events);
    const lines = [`LOCATOR REPAIR in ${String(call.args["path"] ?? "(no path)")}`];
    const why = doubt(e);
    if (why) lines.push(`  Check: ${why}.`);
    if (e) {
      lines.push(`  Test:            ${e.test}`);
      lines.push(`  Failed selector: ${e.failedSelector}`);
      if (e.ours)
        lines.push(
          `  attestqa picks:  ${e.ours.expression} (score ${e.ours.score}${
            e.ours.why ? `; ${e.ours.why}` : ""
          })`,
        );
      if (e.second)
        lines.push(
          `  pw-self-heal:    ${e.second.expression} (score ${e.second.score}; ` +
            (e.second.wouldHeal
              ? "above its own threshold"
              : `below its own threshold of ${e.second.threshold}, as is usual when it sees only role and name`) +
            ")",
        );
      else lines.push("  pw-self-heal:    gave no opinion");
      if (e.agree !== undefined) lines.push(`  Rankers agree:   ${e.agree ? "yes" : "NO"}`);
      lines.push(
        `  The edit writes: ${e.chosen ?? "none of the candidates"}` +
          (e.chosen && e.ours && e.chosen === e.ours.expression ? " (attestqa's first)" : ""),
      );
      if (e.alsoFailing.length > 0)
        lines.push(
          `  Also failing on this selector: ${e.alsoFailing.map((t) => `"${t}"`).join(", ")}`,
        );
    }
    lines.push(`  Old: ${oneLine(String(call.args["old"] ?? ""))}`);
    lines.push(`  New: ${oneLine(String(call.args["new"] ?? call.args["content"] ?? ""))}`);
    if (call.args["all"] === true) lines.push("  Applies to every occurrence in the file.");
    return lines.join("\n");
  });
  return blocks.length > 0 ? blocks.join("\n\n") : undefined;
}

function oneLine(s: string): string {
  const t = s.replace(/\s*\n\s*/g, " ⏎ ").trim();
  return t.length > 300 ? `${t.slice(0, 297)}…` : t;
}

export interface DeniedRepair {
  test: string;
  /** Empty when no reading stood behind the denied edit. */
  selector: string;
  /** The reviewer's words, when they gave any. */
  reason: string;
}

/**
 * Repairs a reviewer denied (or left unanswered): the test and the selector
 * each was for.
 *
 * Read by `roleFor`. A denial ends the heal role for that failure, as the
 * healer's own "the control is not there" does: the test stays failing and is
 * reported, and the run does not ask the same question again.
 *
 * An edit with no reading behind it names no test, so `testBeingHealed` says
 * which failure the run was repairing when it asked.
 */
export function deniedRepairs(
  events: AnyRunEvent[],
  testBeingHealed?: (before: AnyRunEvent[]) => string | undefined,
): DeniedRepair[] {
  const out: DeniedRepair[] = [];
  const requested = new Map<string, { calls: Call[]; at: number }>();
  events.forEach((e, at) => {
    const p = asRecord(e.payload as unknown);
    const id = typeof p?.["approvalId"] === "string" ? p["approvalId"] : "";
    if (!id) return;
    if (e.kind === "approval_requested") {
      const calls = asArray(p?.["calls"])
        .map((c) => asRecord(c))
        .filter((c): c is Record<string, unknown> => !!c && typeof c["toolName"] === "string")
        .map((c) => ({ toolName: String(c["toolName"]), args: asRecord(c["args"]) ?? {} }));
      requested.set(id, { calls, at });
    } else if (e.kind === "approval_resolved" && p?.["decision"] !== "approved") {
      const req = requested.get(id);
      if (!req) return;
      const reason = typeof p?.["reason"] === "string" ? p["reason"] : "";
      const before = events.slice(0, req.at);
      for (const call of req.calls.filter(isRepairEdit)) {
        const ev = repairEvidence(call, before);
        const test = (ev?.test || testBeingHealed?.(before) || "").trim();
        if (test) out.push({ test, selector: ev?.failedSelector ?? "", reason });
      }
    }
  });
  return out;
}

/**
 * The denied repair this edit would redo, if any: an edit to the selector a
 * reviewer has already said no about. Without this the default role, which
 * the failure goes back to, could make the same change unasked.
 */
export function redoesDeniedRepair(call: Call, events: AnyRunEvent[]): DeniedRepair | undefined {
  if (!isRepairEdit(call)) return undefined;
  const oldText = String(call.args["old"] ?? "");
  if (!oldText) return undefined;
  return deniedRepairs(events).find((d) => d.selector && about(oldText, d.selector));
}
