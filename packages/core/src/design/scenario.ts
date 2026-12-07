/**
 * A design item's scenario: the test case as Given / When / Then (3.1.0,
 * `agent.design_scenarios`).
 *
 * The design a person approves lists conditions and an expected result, which
 * is a tester's shorthand. The test that is then written is a scenario. With
 * this on, each item carries that scenario, so what is approved is what will
 * be written, in the words it will be written in.
 *
 * It is for the reader. No rule reads a scenario: the design's identity, its
 * coverage and its changes are judged from the fields they always were, so a
 * design with scenarios is the same design to every rule. This only checks
 * that each item has one a person can read.
 */
const KEYWORD = /^(Given|When|Then|And|But)\s+\S/;

export const SCENARIO_HOW =
  'give each item its scenario: "scenario": { "title": "<the scenario\'s name>", "steps": ' +
  '["Given …", "When …", "Then …"] } — the steps as they will be written to the .feature file. ' +
  "The reviewer approves the test cases in this form";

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
