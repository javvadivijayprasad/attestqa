import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { parseLedger } from "../src/ledger/ledger.js";
import { nextStepsOf, progressOf, resultsOf } from "../src/serve/plain.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * What the run page says after a run that did not finish, and which result it
 * shows (the full test of 9 Dec 2026, SCRUM-47 and SCRUM-49 on live SauceDemo).
 *
 * Three runs ended with a sentence of the ledger under "What needs a person"
 * and nothing about what to do next; the following run was started twice on the
 * same broken file with the same model. A fourth run finished, and its page
 * showed the result of one test run alone as the suite's.
 */
function ledger(run: string): AnyRunEvent[] {
  const gz = readFileSync(join(__dirname, "fixtures", "ledgers", `${run}.jsonl.gz`));
  return parseLedger(gunzipSync(gz).toString("utf8"), run);
}
let id = 0;
const ev = (kind: string, payload: Record<string, unknown>): AnyRunEvent =>
  ({
    tool: "attestqa",
    runId: "r",
    eventId: ++id,
    timestamp: 1,
    kind,
    payload,
  }) as unknown as AnyRunEvent;
const SPEC = "tests/story-scrum-47-customer-is-told-why-they-could-not-sign-in.spec.ts";
const FEATURE = "features/story-scrum-47-customer-is-told-why-they-could-not-sign-in.feature";

describe("what a person can do after a run that stopped", () => {
  it("the run that broke its spec (20261209T162454Z): the file, the next run, and what to delete", () => {
    const events = ledger("20261209T162454Z-a80349ee");
    const steps = nextStepsOf(events, "blocked");
    expect(steps).toHaveLength(3);
    expect(steps[0]).toBe(
      `${SPEC} no longer compiles (the error is at line 107), so no test ran after the last change to it.`,
    );
    expect(steps[1]).toMatch(/^Start the run again for the same story\./);
    // The route had found no feature file: both files are this run's own, and safe to delete.
    expect(steps[2]).toContain(`delete ${SPEC} and ${FEATURE} (this run wrote both)`);
    expect(steps[2]).toContain("Leave the files in pages/");
    // On the page, under what the run's final check found.
    const p = progressOf(events, "blocked");
    expect(p.next).toEqual(steps);
    expect(p.needs?.length).toBeGreaterThan(0);
  });

  it("the run that could not get past a rule (20261209T165228Z): start again, then another model", () => {
    const events = ledger("20261209T165228Z-1becdb0b");
    const steps = nextStepsOf(events, "blocked");
    // It too ended on a spec that did not compile (the one the run before left).
    expect(steps[0]).toContain("no longer compiles (the error is at line 105)");
    expect(steps[1]).toMatch(/^Start the run again for the same story\./);
    // The files were there before this run, so it does not say to delete them.
    expect(steps[2]).toContain(`open ${SPEC} in your editor`);
    expect(steps[3]).toContain("use a more capable model than gpt-5.5");
    expect(steps[3]).toContain("on the Set up screen change the model name, press Save");
    expect(steps).toHaveLength(4);
  });

  it("a run stopped by a rule alone: what happened, start again, then another model", () => {
    const steps = nextStepsOf(
      [
        ev("request", { text: "Write tests for SCRUM-47" }),
        ev("inference", { model: "gpt-4o", toolName: "aqa.test_design", args: {} }),
        ev("end", {
          status: "blocked",
          summary:
            "no progress on the test design: it was sent back 6 times running for the same problem — covers bug #SCRUM-28",
          exitCode: 2,
        }),
      ],
      "blocked",
    );
    expect(steps).toEqual([
      "The model (gpt-4o) proposed the same step again and again and a rule sent it back each " +
        "time, so the run stopped instead of spending more.",
      "Start the run again for the same story.",
      "If it stops at the same place again, use a more capable model than gpt-4o: on the Set up " +
        "screen change the model name, press Save, and start the run again.",
    ]);
  });

  it("the files are not offered for deletion when they were there before the run", () => {
    const events = ledger("20261209T162454Z-a80349ee").map((e) => {
      if (e.kind !== "route") return e;
      const p = e.payload as unknown as Record<string, unknown>;
      const because = { ...(p["because"] as Record<string, unknown>), featureExists: true };
      return { ...e, payload: { ...p, because } } as unknown as AnyRunEvent;
    });
    const steps = nextStepsOf(events, "blocked");
    expect(steps.join(" ")).not.toContain("delete");
    expect(steps[2]).toContain("open " + SPEC + " in your editor");
  });

  const ended = (status: string, summary: string): AnyRunEvent[] => [
    ev("request", { text: "Write tests for SCRUM-47" }),
    ev("inference", { model: "gpt-4o", toolName: "fs.read_file", args: {} }),
    ev("end", { status, summary, exitCode: 1 }),
  ];

  it("a key the provider refused: the .env file and the Set up screen", () => {
    const steps = nextStepsOf(ended("error", "401 Incorrect API key provided"), "error");
    expect(steps[0]).toContain(".env file");
    expect(steps[1]).toBe('On the Set up screen press "Test the key" until it passes.');
    expect(steps[2]).toBe("Start the run again for the same story.");
    expect(progressOf(ended("error", "401 Incorrect API key provided"), "error").next).toEqual(
      steps,
    );
  });

  it("a model name the key cannot use, a quota, and an address that cannot be reached", () => {
    expect(
      nextStepsOf(ended("error", "404 The model `gpt-9` does not exist"), "error")[0],
    ).toContain("On the Set up screen change the model name");
    expect(
      nextStepsOf(ended("error", "429 You exceeded your current quota"), "error")[0],
    ).toContain("billing and limits");
    expect(nextStepsOf(ended("error", "fetch failed"), "error")[0]).toContain(
      "addresses of the application, the tracker and the model",
    );
    expect(nextStepsOf(ended("error", "something else"), "error")).toEqual([
      "Start the run again for the same story. If it ends the same way, the sentence above is what to report.",
    ]);
  });

  it("a request the provider's own safety check declined: start again (run 20261210T154102Z-87040179)", () => {
    // The end of that run, as recorded.
    const steps = nextStepsOf(
      ended("error", "openai gpt-5.5: Your request was flagged by our safety system."),
      "error",
    );
    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain("the provider's own check");
    expect(steps[0]).toContain("not a rule of attestqa");
    expect(steps[1]).toContain("Start the run again for the same story.");
    expect(steps[2]).toContain("try another model on the Set up screen");
    // Azure OpenAI's wording for the same thing.
    expect(
      nextStepsOf(
        ended("error", "400 The response was filtered due to the content management policy"),
        "error",
      )[0],
    ).toContain("the provider's own check");
  });

  it("a run that used its budget, and an application address the run was refused", () => {
    expect(
      nextStepsOf(ended("budget", "token budget of 1500000 exhausted (1500210 used)"), "budget")[1],
    ).toContain("raise the budget under Settings");
    const steps = nextStepsOf(
      ended(
        "blocked",
        "no progress: bdd2pw.scaffold was proposed 5 times and refused each time for the same " +
          'reason — url "http://localhost:3000" is not in the allowed urls (https://www.saucedemo.com) — use one',
      ),
      "blocked",
    );
    expect(steps[0]).toContain("(https://www.saucedemo.com)");
    expect(steps[0]).toContain("correct it on the Set up screen");
  });

  it("says nothing for a run that finished, is running, or whose final check says what is left", () => {
    expect(nextStepsOf(ended("done", "goal verified"), "done")).toEqual([]);
    expect(nextStepsOf(ended("running", ""), "running")).toEqual([]);
    expect(
      nextStepsOf(ended("blocked", "verifier gaps remain after retry: suite-not-green"), "blocked"),
    ).toEqual([]);
    expect(progressOf(ended("done", "goal verified"), "done").next).toBeUndefined();
  });
});

describe("the result the page shows is the whole suite's", () => {
  const run = (args: Record<string, unknown>, result: Record<string, unknown>, ok = true) => {
    const call = ev("call", { server: "pw", toolName: "run_tests", args });
    return [call, ev("observation", { eventIdOfCall: call.eventId, ok, result })];
  };
  const suite = { passed: 6, failed: 3, skipped: 0, green: false, failures: [], tests: [] };
  const alone = { passed: 0, failed: 3, skipped: 0, green: false, failures: [], tests: [] };

  it("a test run alone after it is counted beside it, not as the suite (20261209T173107Z)", () => {
    const r = resultsOf([
      ...run({ spec: "a.spec.ts" }, { ...suite, passed: 0, failed: 9 }),
      ...run({ spec: "a.spec.ts" }, suite),
      ...run({ spec: "a.spec.ts", grep: "AC-3: Uppercase username signs in" }, alone),
    ]);
    expect(r).toMatchObject({ passed: 6, failed: 3, runs: 2, checksAfter: 1 });
  });

  it("with no whole-suite run, the last narrowed run is shown, as before", () => {
    const r = resultsOf([...run({ spec: "a.spec.ts", grep: "AC-3" }, alone)]);
    expect(r).toMatchObject({ passed: 0, failed: 3, runs: 1 });
    expect(r?.checksAfter).toBeUndefined();
  });

  it("says when the test file stopped compiling after the result shown", () => {
    const r = resultsOf(ledger("20261209T162454Z-a80349ee"));
    expect(r).toMatchObject({ passed: 0, failed: 0, skipped: 9, runs: 2 });
    expect(r?.uncompiled).toContain("Unexpected token (107:56)");
    // And not once the suite has run again.
    const again = resultsOf([
      ...run({ spec: "a.spec.ts" }, suite),
      ...run(
        { spec: "a.spec.ts" },
        { message: "the spec does not compile, so…\nSyntaxError" },
        false,
      ),
      ...run({ spec: "a.spec.ts" }, suite),
    ]);
    expect(again?.uncompiled).toBeUndefined();
  });
});
