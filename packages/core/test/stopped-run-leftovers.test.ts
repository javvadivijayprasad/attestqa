import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { parseLedger } from "../src/ledger/ledger.js";
import { FsTools } from "../src/mcp/adapters/fs.js";
import { suiteChangedSinceLastFullRun } from "../src/runtime/rerun.js";
import { lockedScenarios, storyRefusal } from "../src/skills/story-rules.js";
import { storyToTestsSkill } from "../src/skills/story-to-tests.js";
import { provenTests } from "../src/triage/quarantine.js";
import { asRecord } from "../src/verify/evidence.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * A spec that an edit broke, and the two runs that could not repair it
 * (9 Dec 2026, SCRUM-47, live SauceDemo, attestqa 3.1.1).
 *
 * Run 20261209T162454Z (gpt-4o): two edits replaced the first half of a
 * generated `// TODO: …` comment line with an `expect` line. The other half
 * stayed behind as code, the spec no longer compiled, and the suite was run
 * fifteen more times on the same file — by the runtime before each turn and by
 * the model in the turn — until the run ended blocked.
 *
 * Run 20261209T165228Z (gpt-5.5) found those tests on disk. The route said
 * "treated as new tests"; the design added two items; the run was re-routed to
 * "complete"; and from there every edit of the three broken tests was refused
 * as an existing test losing an assertion — removing the broken half-line
 * included. Twenty refusals and 690,000 tokens, blocked.
 *
 * Both ledgers are replayed here as recorded (names and paths replaced).
 */
const SPEC = "tests/story-scrum-47-customer-is-told-why-they-could-not-sign-in.spec.ts";
const FEATURE = "features/story-scrum-47-customer-is-told-why-they-could-not-sign-in.feature";
const BROKE = "20261209T162454Z-a80349ee";
const TRAPPED = "20261209T165228Z-1becdb0b";

function ledger(run: string): AnyRunEvent[] {
  const gz = readFileSync(join(__dirname, "fixtures", "ledgers", `${run}.jsonl.gz`));
  return parseLedger(gunzipSync(gz).toString("utf8"), run);
}
const before = (events: AnyRunEvent[], eventId: number) =>
  events.filter((e) => e.eventId < eventId);
const payload = (events: AnyRunEvent[], eventId: number) =>
  events.find((e) => e.eventId === eventId)?.payload as unknown as Record<string, unknown>;
const args = (events: AnyRunEvent[], eventId: number) =>
  asRecord(payload(events, eventId)["args"]) ?? {};
const fullRun = { toolName: "pw.run_tests", args: { spec: SPEC } };

describe("a spec that does not compile is not run again until a file has changed", () => {
  const events = ledger(BROKE);

  it("reads the compile error of the last run from the ledger (event 105)", () => {
    const state = suiteChangedSinceLastFullRun(before(events, 106));
    expect(state.uncompiled).toContain("Unexpected token (107:56)");
    // The last run that RAN is still the one before the breaking edits.
    expect(state.lastFullRun).toBe(92);
  });

  it("refuses the model's run of the same file, and says where the error is (event 107)", () => {
    const why = storyRefusal(fullRun, before(events, 106));
    expect(why).toMatch(/did not compile in the last run/);
    expect(why).toContain("Unexpected token (107:56)");
    expect(why).toMatch(/fromLine/);
  });

  it("refuses each of the repeats the run made (events 107 to 149)", () => {
    for (const at of [107, 112, 115, 118, 126, 129, 137, 140, 146, 149]) {
      expect(payload(events, at)["toolName"]).toBe("run_tests");
      expect(storyRefusal(fullRun, before(events, at)), `event ${at}`).toMatch(/did not compile/);
    }
  });

  it("is not made by the runtime either", () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-uncompiled-"));
    mkdirSync(join(ws, "tests"), { recursive: true });
    writeFileSync(join(ws, SPEC), 'test("AC-1", async () => {});');
    const skill = storyToTestsSkill({
      workItem: "SCRUM-47",
      tracker: "jira",
      workspaceDir: ws,
      testTypes: ["functional"],
    });
    // Before the compile failure the runtime does ask for a run: the edits at
    // events 99 and 101 changed the spec.
    expect(skill.autoRun?.(before(events, 104))?.toolName).toBe("pw.run_tests");
    expect(skill.autoRun?.(before(events, 106))).toBeUndefined();
    expect(skill.autoRun?.(before(events, 150))).toBeUndefined();
  });

  it("is run again once a page object or a spec has been written (event 164)", () => {
    // Event 158 changed pages/login.page.ts.
    const state = suiteChangedSinceLastFullRun(before(events, 164));
    expect(state.uncompiled).toBeUndefined();
    expect(storyRefusal(fullRun, before(events, 164))).toBeUndefined();
  });

  it("leaves every other answer of the predicate as it was", () => {
    // Up to the first compile failure nothing in the state mentions it.
    for (const at of [56, 92, 104]) {
      const state = suiteChangedSinceLastFullRun(before(events, at));
      expect(state.uncompiled, `event ${at}`).toBeUndefined();
    }
  });
});

describe("an edit that would leave half a comment line behind as code", () => {
  const events = ledger(BROKE);
  const LINE =
    '      // TODO: ambiguous visibility step: no POM field matched "the account menu". Add a ' +
    "locator field to the POM, or hand-edit the spec to point at the right element.";
  function workspace(): string {
    const ws = mkdtempSync(join(tmpdir(), "aqa-half-comment-"));
    mkdirSync(join(ws, "tests"), { recursive: true });
    writeFileSync(
      join(ws, SPEC),
      ['test("AC-3", async ({ page }) => {', LINE, "});", ""].join("\r\n"),
    );
    return ws;
  }

  it("is not written, and the answer shows the rest of the line (the edit of event 99)", async () => {
    const ws = workspace();
    const was = readFileSync(join(ws, SPEC), "utf8");
    const edit = args(events, 99);
    expect(String(edit["old"])).toMatch(/^\/\/ TODO: ambiguous visibility step/);
    const r = await new FsTools(ws).call("fs", "replace_in_file", edit);
    expect(r.ok).toBe(false);
    const message = String(asRecord(r.result)?.["message"]);
    expect(message).toMatch(/middle of a comment line/);
    expect(message).toContain(". Add a locator field to the POM");
    expect(readFileSync(join(ws, SPEC), "utf8")).toBe(was);
  });

  it("is written when the whole line is replaced", async () => {
    const ws = workspace();
    const r = await new FsTools(ws).call("fs", "replace_in_file", {
      path: SPEC,
      old: LINE.trim(),
      new: "await expect(loginPage.accountMenu).toBeVisible();",
    });
    expect(r.ok).toBe(true);
    expect(readFileSync(join(ws, SPEC), "utf8")).toContain(
      "      await expect(loginPage.accountMenu).toBeVisible();\r\n});",
    );
  });

  it("is written when the new text is still a comment, or the file is not code", async () => {
    const ws = workspace();
    const fs = new FsTools(ws);
    const comment = await fs.call("fs", "replace_in_file", {
      path: SPEC,
      old: "// TODO: ambiguous visibility step",
      new: "// NOTE: visibility step",
    });
    expect(comment.ok).toBe(true);
    writeFileSync(join(ws, "notes.md"), "// TODO: one. two\n");
    const prose = await fs.call("fs", "replace_in_file", {
      path: "notes.md",
      old: "// TODO: one",
      new: "done",
    });
    expect(prose.ok).toBe(true);
  });

  it("does not touch an edit inside a line of code", async () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-half-comment-"));
    mkdirSync(join(ws, "tests"), { recursive: true });
    writeFileSync(join(ws, SPEC), 'await page.goto("https://example.test/a"); // opens the page\n');
    const r = await new FsTools(ws).call("fs", "replace_in_file", {
      path: SPEC,
      old: '"https://example.test/a"',
      new: '"/a"',
    });
    expect(r.ok).toBe(true);
  });
});

describe("the tests a stopped run left behind can be repaired by the next run", () => {
  const events = ledger(TRAPPED);
  const broke = ledger(BROKE);

  /** The project as the trapped run found it: the feature and the spec of the run before. */
  function workspace(): string {
    const ws = mkdtempSync(join(tmpdir(), "aqa-left-behind-"));
    mkdirSync(join(ws, "tests"), { recursive: true });
    mkdirSync(join(ws, "features"), { recursive: true });
    writeFileSync(join(ws, FEATURE), String(args(broke, 47)["content"]));
    writeFileSync(join(ws, SPEC), String(asRecord(payload(events, 82)["result"])?.["content"]));
    return ws;
  }
  const skill = (ws: string) =>
    storyToTestsSkill({
      workItem: "SCRUM-47",
      tracker: "jira",
      workspaceDir: ws,
      testTypes: ["functional", "security"],
    });
  /** The ledger with its re-route (event 41) as this version records it. */
  function rerouted(): AnyRunEvent[] {
    const r = skill(workspace()).reroute?.(before(events, 41));
    expect(r?.path).toBe("A2");
    return events.map((e) =>
      e.eventId === 41
        ? ({
            ...e,
            payload: { ...e.payload, path: r?.path, reason: r?.reason, because: r?.because },
          } as unknown as AnyRunEvent)
        : e,
    );
  }

  it("was told by the route that the tests had never run (event 13)", () => {
    const because = asRecord(payload(events, 13)["because"]);
    expect(asRecord(because?.["unverifiedTests"])?.["runId"]).toBe(BROKE);
  });

  it("as recorded: the repair of the broken line was refused (events 164 to 167)", () => {
    // The rule chain of 3.1.1, on the ledger as 3.1.1 wrote it.
    expect(
      storyRefusal(
        { toolName: "fs.replace_in_file", args: args(events, 162) },
        before(events, 164),
      ),
    ).toMatch(/would lose an assertion \("AC-3"\)/);
  });

  it("the re-route does not lock this story's scenarios, and says why", () => {
    const r = skill(workspace()).reroute?.(before(events, 41));
    const because = asRecord(r?.because);
    expect(because?.["missing"]).toEqual(["D4", "D5"]);
    expect(because?.["locked"]).toEqual([]);
    expect(because?.["unverifiedTests"]).toEqual({ runId: BROKE, story: "SCRUM-47" });
    expect(r?.reason).toContain(`left by run ${BROKE}`);
    expect(r?.reason).toContain("every other scenario stays as it is");
  });

  it("lets the broken half-line be removed (the edits of events 162 and 163)", () => {
    const now = rerouted();
    for (const at of [162, 163])
      expect(
        storyRefusal({ toolName: "fs.replace_in_file", args: args(now, at) }, before(now, 164)),
        `event ${at}`,
      ).toBeUndefined();
  });

  it("lets the generator's outline be replaced by the test (the edit of event 136)", () => {
    const now = rerouted();
    expect(
      storyRefusal({ toolName: "fs.replace_in_file", args: args(now, 136) }, before(now, 143)),
    ).toBeUndefined();
  });

  it("lets the story's scenarios be reworded (the feature edits of events 103 and 104)", () => {
    const now = rerouted();
    const proposals = now.filter(
      (e) => e.kind === "inference" && e.eventId > 98 && e.eventId < 103,
    );
    expect(proposals.length).toBeGreaterThan(0);
    for (const p of proposals) {
      const call = p.payload as unknown as { toolName: string; args: Record<string, unknown> };
      const why = storyRefusal({ toolName: call.toolName, args: call.args }, before(now, 103));
      expect(why ?? "", `event ${p.eventId}`).not.toMatch(/may only ADD scenarios/);
    }
  });

  it("does not count the left tests as proven", () => {
    const now = rerouted();
    const proven = provenTests(before(now, 164));
    expect(proven.all).toBe(false);
    for (const t of ["AC-1", "AC-2", "AC-3"]) expect(proven.titles.has(t)).toBe(false);
  });
});

describe("what stays protected", () => {
  const FEATURE_TEXT = [
    "Feature: Account",
    "",
    "  @story:SCRUM-47 @design:D1",
    "  Scenario: AC-1",
    "    Given I am on the login page",
    "",
    "  @story:SCRUM-12 @design:D1",
    "  Scenario: Another story's scenario",
    "    Given I am on the cart page",
    "",
  ].join("\n");

  it("another story's scenarios in the same file stay locked", () => {
    expect(lockedScenarios(FEATURE_TEXT, "SCRUM-47").map((l) => l.scenario)).toEqual([
      "Another story's scenario",
    ]);
  });

  it("with no stopped run every scenario is locked, as before", () => {
    expect(lockedScenarios(FEATURE_TEXT).map((l) => l.scenario)).toEqual([
      "AC-1",
      "Another story's scenario",
    ]);
  });

  it("a re-route of a story whose tests DID run locks them, as before", () => {
    const events = ledger(TRAPPED).map((e) => {
      if (e.eventId !== 13) return e;
      const p = e.payload as unknown as Record<string, unknown>;
      const because = { ...(asRecord(p["because"]) ?? {}) };
      delete because["unverifiedTests"];
      return { ...e, payload: { ...p, because } } as unknown as AnyRunEvent;
    });
    const ws = mkdtempSync(join(tmpdir(), "aqa-ran-before-"));
    mkdirSync(join(ws, "tests"), { recursive: true });
    mkdirSync(join(ws, "features"), { recursive: true });
    writeFileSync(join(ws, FEATURE), String(args(ledger(BROKE), 47)["content"]));
    writeFileSync(join(ws, SPEC), String(asRecord(payload(events, 82)["result"])?.["content"]));
    const r = storyToTestsSkill({
      workItem: "SCRUM-47",
      tracker: "jira",
      workspaceDir: ws,
      testTypes: ["functional", "security"],
    }).reroute?.(before(events, 41));
    const because = asRecord(r?.because);
    expect((because?.["locked"] as unknown[]).length).toBe(3);
    expect(because?.["unverifiedTests"]).toBeUndefined();
    expect(r?.reason).not.toContain("left by run");
    // And the recorded refusal stands for such a run.
    const now = events.map((e) =>
      e.eventId === 41
        ? ({ ...e, payload: { ...e.payload, because: r?.because } } as unknown as AnyRunEvent)
        : e,
    );
    expect(
      storyRefusal({ toolName: "fs.replace_in_file", args: args(now, 162) }, before(now, 164)),
    ).toMatch(/would lose an assertion/);
  });
});

/**
 * 3.1.5. The same tests, met by a run that stayed on the execute route
 * (20261210T154102Z-28f6dfa2, SCRUM-47, gpt-5.5, 10 Dec 2026): the design asked
 * for nothing new, so there was no re-route, and the rule of the execute route
 * still read the tests as proven. The spec did not compile (105:56); five edits
 * that took the stray text away and kept each assertion were refused, and the
 * run ended blocked after two minutes with no test run.
 */
describe("on the execute route too, the tests a stopped run left can be repaired", () => {
  const events = ledger("20261210T154102Z-28f6dfa2");
  const proposed = (eventId: number) => ({
    toolName: "fs.replace_in_file",
    args: args(events, eventId),
  });
  /** The project as the run found it: the spec the stopped run left, which the run read in parts. */
  function workspace(): { workspaceDir: string } {
    const ws = mkdtempSync(join(tmpdir(), "aqa-left-on-b-"));
    mkdirSync(join(ws, "tests"), { recursive: true });
    writeFileSync(
      join(ws, SPEC),
      readFileSync(
        join(__dirname, "fixtures", "specs", "scrum-47-left-by-a-stopped-run.spec.ts.txt"),
        "utf8",
      ),
    );
    return { workspaceDir: ws };
  }

  it("was on the execute route, told that the tests had never run (event 13)", () => {
    const route = payload(events, 13);
    expect(route["path"]).toBe("B");
    expect(asRecord(route["because"])?.["unverifiedTests"]).toEqual({
      runId: "20261209T165228Z-1becdb0b",
    });
  });

  it("as recorded: the suite did not compile and each repair was refused", () => {
    expect(JSON.stringify(payload(events, 42))).toContain("Unexpected token (105:56)");
    for (const at of [69, 70, 73, 76]) {
      const p = payload(events, at);
      expect(p["decision"], `event ${at}`).toBe("refuse");
      expect(String(p["reason"])).toMatch(/takes away \d line\(s\) that are neither/);
    }
    expect(payload(events, 82)["status"]).toBe("blocked");
  });

  it("lets the stray text be taken away (the edits of events 67, 68, 72, 75 and 78)", () => {
    for (const at of [67, 68, 72, 75, 78]) {
      const call = proposed(at);
      expect(String(call.args["old"]), `event ${at}`).toContain("Add a locator field to the POM");
      expect(storyRefusal(call, before(events, at), workspace()), `event ${at}`).toBeUndefined();
    }
  });

  it("still refuses the same edits when the story's tests DID run before", () => {
    // The same record, with the route not saying the tests were left by a stopped run.
    const proven = events.map((e) => {
      if (e.kind !== "route") return e;
      const p = e.payload as unknown as Record<string, unknown>;
      const because = { ...(asRecord(p["because"]) ?? {}) };
      delete because["unverifiedTests"];
      return { ...e, payload: { ...p, because } } as unknown as AnyRunEvent;
    });
    expect(storyRefusal(proposed(67), before(proven, 67), workspace())).toMatch(
      /takes away 1 line\(s\) that are neither/,
    );
  });
});
