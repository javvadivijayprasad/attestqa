/**
 * A design item's scenario: the test case as Given / When / Then (3.1.0,
 * `agent.design_scenarios`).
 *
 * The design a person approves lists conditions and an expected result, which
 * is a tester's shorthand. The test that is then written is a scenario. With
 * this on, each item carries that scenario, so what is approved is what will
 * be written, in the words it will be written in.
 *
 * The design's identity, its coverage and its changes are judged from the
 * fields they always were, so a design with scenarios is the same design to
 * those rules. Two things read a scenario: `scenarioProblems`, that each item
 * has one a person can read, and `strayFromApproved`, that the scenario then
 * written to the feature file keeps what the person approved.
 */
import type { AnyRunEvent } from "../types.js";
import { asRecord, completedCalls, successful } from "../verify/evidence.js";

const KEYWORD = /^(Given|When|Then|And|But)\s+\S/;

export const SCENARIO_HOW =
  'give each item its scenario: "scenario": { "title": "<the scenario\'s name>", "steps": ' +
  '["Given …", "When …", "Then …"] } — the steps as they will be written to the .feature file. ' +
  "The reviewer approves the test cases in this form, and the scenario you then write must keep " +
  "them: each part (Given, When, Then), each check and each quoted value";

/** Why the items' scenarios cannot be put to a person, one line per item at fault. */
export function scenarioProblems(args: Record<string, unknown>): string[] {
  const items = Array.isArray(args["items"]) ? (args["items"] as unknown[]) : [];
  const problems: string[] = [];
  for (const raw of items) {
    const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const id = typeof item["id"] === "string" && item["id"] ? item["id"] : "(an item with no id)";
    const sc = item["scenario"];
    if (!sc || typeof sc !== "object" || Array.isArray(sc)) {
      problems.push(`${id} has no scenario — ${SCENARIO_HOW}`);
      continue;
    }
    const s = sc as Record<string, unknown>;
    const steps = Array.isArray(s["steps"]) ? s["steps"] : [];
    if (typeof s["title"] !== "string" || s["title"].trim() === "") {
      problems.push(`${id}: its scenario has no title`);
      continue;
    }
    if (steps.length < 2 || !steps.every((x) => typeof x === "string")) {
      problems.push(
        `${id}: its scenario needs its steps, each a line of text — at least a When and a Then`,
      );
      continue;
    }
    const lines = (steps as string[]).map((x) => x.trim());
    const bad = lines.find((l) => !KEYWORD.test(l));
    if (bad !== undefined) {
      problems.push(
        `${id}: the step "${bad.slice(0, 80)}" does not begin with Given, When, Then, And or But`,
      );
      continue;
    }
    if (!lines.some((l) => l.startsWith("Then ")))
      problems.push(`${id}: its scenario has no Then step, so it says nothing must be true`);
    else if (lines.length > 20) problems.push(`${id}: its scenario has more than 20 steps`);
  }
  return problems;
}

export interface ApprovedScenario {
  title: string;
  steps: string[];
}

/**
 * The scenarios a person approved, by design item id: those of the design
 * approved in this run, else of the design a route carried over from an earlier
 * run. Empty when the design has none (`agent.design_scenarios` off, or a
 * design approved before 3.1.0).
 */
export function approvedScenarios(events: AnyRunEvent[]): Map<string, ApprovedScenario> {
  const out = new Map<string, ApprovedScenario>();
  let args: Record<string, unknown> | undefined = successful(
    completedCalls(events),
    "aqa.test_design",
  ).pop()?.args;
  if (!args)
    for (let i = events.length - 1; i >= 0 && !args; i--) {
      const e = events[i];
      if (e?.kind !== "route") continue;
      const carried = asRecord(
        asRecord(asRecord(e.payload as unknown)?.["because"])?.["carriedDesign"],
      );
      args = asRecord(carried?.["args"]) ?? undefined;
    }
  const items = Array.isArray(args?.["items"]) ? (args?.["items"] as unknown[]) : [];
  for (const raw of items) {
    const item = asRecord(raw);
    const sc = asRecord(item?.["scenario"]);
    const id = item?.["id"];
    const steps = sc?.["steps"];
    if (typeof id !== "string" || !sc || !Array.isArray(steps)) continue;
    if (!steps.every((s) => typeof s === "string")) continue;
    out.set(id, {
      title: String(sc["title"] ?? ""),
      steps: (steps as string[]).map((s) => s.trim()),
    });
  }
  return out;
}

type Phase = "Given" | "When" | "Then";

/** How many steps each part has, an And or But counted with the step before it. */
function phases(lines: string[]): Record<Phase, number> {
  const n: Record<Phase, number> = { Given: 0, When: 0, Then: 0 };
  let cur: Phase | undefined;
  for (const raw of lines) {
    const k = /^(Given|When|Then|And|But|\*)\s/.exec(raw.trim())?.[1];
    if (!k) continue;
    if (k === "Given" || k === "When" || k === "Then") cur = k;
    if (cur) n[cur]++;
  }
  return n;
}

/** A credential's name is the same value with or without the brackets a model puts round it. */
const plain = (s: string): string =>
  s.replace(/\[(AQA_APP_(?:USER|PASS))\]/g, "$1").replace(/\s+/g, " ");

/**
 * What a scenario written to the feature file lost of the scenario approved
 * for it; empty when it kept everything.
 *
 * Run 20261207T231024Z-46030010 (story 211): four scenarios were approved, each
 * beginning "Given I am on the sign-in page". The feature file written next had
 * no Given step in any of them, so no test opened the page, and all twelve
 * failed twice before a repair added the navigation.
 *
 * The wording of a step may change: the generator binds a step by its words
 * and a step is often reworded until it binds (the same run reworded "I find
 * the Username field and enter …" to "I enter … into the Username field").
 * What may not change without a person is what the scenario does and checks:
 *   - a part (Given, When, Then) the approved scenario has is still there;
 *   - it has at least as many Then steps, so no check was dropped;
 *   - every quoted value of the approved steps is still in it.
 * Steps may be added. `written` is the scenario's own lines, with the steps of
 * the feature's Background when it has one.
 */
export function strayFromApproved(approved: ApprovedScenario, written: string[]): string[] {
  const want = phases(approved.steps);
  const got = phases(written);
  const lost: string[] = [];
  for (const p of ["Given", "When", "Then"] as const) {
    if (want[p] > 0 && got[p] === 0) {
      const first = approved.steps.find((s) => s.startsWith(`${p} `)) ?? "";
      lost.push(`it has no ${p} step (approved: "${first.slice(0, 100)}")`);
    }
  }
  if (got.Then > 0 && got.Then < want.Then)
    lost.push(`it has ${got.Then} Then step(s) where ${want.Then} were approved`);
  const text = plain(written.join("\n"));
  const values = new Set<string>();
  for (const s of approved.steps)
    for (const m of s.matchAll(/"([^"]+)"/g)) values.add(plain(m[1] as string));
  const missing = [...values].filter((v) => !text.includes(v));
  if (missing.length > 0)
    lost.push(
      `it does not have the approved value${missing.length > 1 ? "s" : ""} ` +
        missing
          .slice(0, 4)
          .map((v) => `"${v.slice(0, 80)}"`)
          .join(", "),
    );
  return lost;
}

/**
 * The quoted values of an approved scenario's Then steps (an And or But after a
 * Then with it): what the test case expects the page to show, in the words a
 * person approved.
 */
export function expectedValues(approved: ApprovedScenario): string[] {
  const out = new Set<string>();
  let then = false;
  for (const raw of approved.steps) {
    const k = /^(Given|When|Then|And|But)\s/.exec(raw.trim())?.[1];
    if (k === "Given" || k === "When") then = false;
    if (k === "Then") then = true;
    if (!then) continue;
    for (const m of raw.matchAll(/"([^"]+)"/g)) out.add((m[1] as string).trim());
  }
  return [...out];
}

/**
 * The approved expectation a locator names, when it names one: the accessible
 * name of a `getByRole(…, { name })` or the text of a `getByText(…)` that is,
 * word for word, a value an approved Then step expects.
 *
 * Run 20261208T003707Z-fe4f22b6 (story 217): the approved scenario said
 * `And the page displays "Remove from cart"`, written as
 * `expect(page.getByRole("button", { name: "Remove from cart" })).toBeVisible()`.
 * The page's button reads "Remove". The failure is "element(s) not found", which
 * reads as a broken locator, and the repair offered and approved was the name
 * "Remove": the test passed and the difference it was written to find was
 * gone. In such a locator the name is the claim.
 */
export function expectationNamedBy(
  selector: string,
  approved: Map<string, ApprovedScenario>,
): { value: string; id: string; step: string } | undefined {
  const named =
    /\bname:\s*(["'`])((?:\\.|(?!\1).)+)\1/.exec(selector)?.[2] ??
    /\bgetByText\(\s*(["'`])((?:\\.|(?!\1).)+)\1/.exec(selector)?.[2];
  if (!named) return undefined;
  const value = named.replace(/\\(["'`])/g, "$1").trim();
  for (const [id, sc] of approved) {
    if (!expectedValues(sc).includes(value)) continue;
    const step = sc.steps.find((s) => s.includes(`"${value}"`)) ?? "";
    return { value, id, step };
  }
  return undefined;
}

/** How many times `value` stands in `text` as a whole value, not inside a longer word. */
export function timesIn(text: string, value: string): number {
  const esc = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (text.match(new RegExp(`(?<![\\w])${esc}(?![\\w])`, "g")) ?? []).length;
}
