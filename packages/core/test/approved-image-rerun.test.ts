import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { parseLedger } from "../src/ledger/ledger.js";
import { suiteChangedSinceLastFullRun } from "../src/runtime/rerun.js";
import { storyRefusal } from "../src/skills/story-rules.js";
import { storyToTestsSkill } from "../src/skills/story-to-tests.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * 3.1.5: an image a person approved is a change to the suite.
 *
 * Run 20261210T154656Z-376e1170 (SCRUM-46, live SauceDemo, gpt-5.5, kinds
 * functional and visual). The visual test failed in the first full runs for
 * want of an image (events 92 and 96), three images were approved (event 118),
 * and the test then passed when run alone (event 126). The model asked for the
 * full suite twice and was refused both times: "nothing in the suite has
 * changed since" (events 121 and 134). So the last full run stayed the one
 * from before the approval, and the run's report counted the visual test as
 * failed: 6 passed and 6 failed, for a suite that stood at 9 and 3.
 *
 * The ledger is read as recorded (names and paths replaced).
 */
const RUN = "20261210T154656Z-376e1170";
const SPEC = "tests/story-scrum-46-customer-is-told-why-they-could-not-sign-in.spec.ts";
const events = parseLedger(
  gunzipSync(readFileSync(join(__dirname, "fixtures", "ledgers", `${RUN}.jsonl.gz`))).toString(
    "utf8",
  ),
  RUN,
);
const before = (eventId: number) => events.filter((e) => e.eventId < eventId);
const payload = (eventId: number) =>
  events.find((e) => e.eventId === eventId)?.payload as unknown as Record<string, unknown>;
const fullRun = { toolName: "pw.run_tests", args: { spec: SPEC } };

describe("as recorded", () => {
  it("the images were approved after the last full run, and a full run was refused twice", () => {
    expect(payload(117)["toolName"]).toBe("approve_snapshots");
    expect(payload(118)["ok"]).toBe(true);
    for (const at of [121, 134]) {
      expect(payload(at)["decision"], `event ${at}`).toBe("refuse");
      expect(String(payload(at)["reason"])).toContain("nothing in the suite has changed since");
    }
    // The visual test alone, after the approval: 3 passed in the three browsers.
    expect(payload(126)["result"]).toMatchObject({ passed: 3, failed: 0 });
  });
});

describe("an approved image counts as a change since the last full run", () => {
  it("nothing had changed before the approval", () => {
    const state = suiteChangedSinceLastFullRun(before(117));
    expect(state.lastFullRun).toBe(95);
    expect(state.changed).toEqual([]);
  });

  it("the three images are the change after it", () => {
    const state = suiteChangedSinceLastFullRun(before(119));
    expect(state.lastFullRun).toBe(95);
    expect(state.changed).toEqual(
      ["chromium", "firefox", "webkit"].map(
        (b) => `approved image ${SPEC}-snapshots/sign-in-page-${b}-win32.png`,
      ),
    );
  });

  it("the model's full run is no longer refused (events 121 and 134)", () => {
    for (const at of [121, 134])
      expect(storyRefusal(fullRun, before(at)), `event ${at}`).toBeUndefined();
  });

  it("the runtime makes that run itself, and says why", () => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-approved-image-"));
    mkdirSync(join(ws, "tests"), { recursive: true });
    writeFileSync(join(ws, SPEC), 'test("AC-1", async () => {});');
    const skill = storyToTestsSkill({
      workItem: "SCRUM-46",
      tracker: "jira",
      workspaceDir: ws,
      testTypes: ["functional", "visual"],
    });
    const run = skill.autoRun?.(before(119));
    expect(run?.toolName).toBe("pw.run_tests");
    expect(run?.args).toEqual({ spec: SPEC });
    expect(run?.why).toContain("approved image");
    expect(run?.why).toContain("and 2 more changed since the last full run");
  });
});

describe("what does not count", () => {
  /** The record up to the approval, with its answer replaced. */
  const withAnswer = (result: unknown, ok = true): AnyRunEvent[] =>
    before(119).map((e) =>
      e.eventId === 118
        ? ({ ...e, payload: { ...payload(118), ok, result } } as unknown as AnyRunEvent)
        : e,
    );

  it("an approval that wrote no image: the picture had changed since it was shown", () => {
    const events = withAnswer({ written: [], notWritten: [{ baseline: "x.png" }] });
    expect(suiteChangedSinceLastFullRun(events).changed).toEqual([]);
    expect(storyRefusal(fullRun, events)).toContain("nothing in the suite has changed since");
  });

  it("an approval call that failed", () => {
    const events = withAnswer({ message: "no candidate picture" }, false);
    expect(suiteChangedSinceLastFullRun(events).changed).toEqual([]);
  });
});
