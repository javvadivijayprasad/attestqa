import { describe, it, expect } from "vitest";
import { HealTools } from "../src/mcp/adapters/heal.js";
import { controlLines } from "../src/mcp/adapters/pw.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * Run 20261202T213616Z (Booker #92): the contact form is at the foot of a long
 * home page. The snapshot kept with a failure is its first 4,000 characters,
 * so the form was never in it and `aqa.heal_locator` found no candidate for a
 * Phone field that was on the page.
 */
const TOP = [
  '- link "Shady Meadows B&B" [ref=e6] [cursor=pointer]:',
  "  - /url: /",
  '- link "Rooms" [ref=e11]',
];
const FORM = [
  "- generic [ref=e300]:",
  '  - textbox "Name" [ref=e301]',
  '  - textbox "Phone" [ref=e303]',
  '  - button "Submit" [ref=e310] [cursor=pointer]',
  '  - img "map"',
  '  - textbox "Phone" [ref=e399]',
];

describe("the controls of the whole page", () => {
  it("keeps one line per clickable or typeable control, and nothing else", () => {
    expect(controlLines([...TOP, ...FORM].join("\n")).split("\n")).toEqual([
      '- link "Shady Meadows B&B"',
      '- link "Rooms"',
      '- textbox "Name"',
      '- textbox "Phone"',
      '- button "Submit"',
    ]);
  });

  it("is empty for a page with no controls", () => {
    expect(controlLines('- generic:\n  - img "logo"\n  - text: hello')).toBe("");
  });
});

function ledger(failure: Record<string, unknown>): { runId: string; read: () => AnyRunEvent[] } {
  const base = { tool: "agentic-qa" as const, runId: "r", timestamp: 1 };
  const events = [
    {
      ...base,
      eventId: 1,
      kind: "call",
      payload: { server: "pw", toolName: "run_tests", args: {}, startedAt: 0 },
    },
    {
      ...base,
      eventId: 2,
      kind: "observation",
      payload: {
        eventIdOfCall: 1,
        ok: true,
        result: { passed: 0, failed: 1, green: false, failures: [failure] },
        artefacts: [],
        durationMs: 1,
      },
    },
  ] as unknown as AnyRunEvent[];
  return { runId: "r", read: () => events };
}

const FAILURE = {
  title: "AC-2 a short phone number is refused",
  file: "tests/epic-88.spec.ts",
  message:
    "Test timeout of 30000ms exceeded.\nError: locator.fill: Test timeout of 30000ms exceeded.\nCall log:\n  - waiting for getByLabel('Phone number')\n",
  pageAtFailure: `${TOP.join("\n")}\n… (snapshot truncated)`,
};

describe("aqa.heal_locator on a long page", () => {
  it("finds no candidate from the top of the page alone, as before", async () => {
    const r = await new HealTools(ledger(FAILURE)).call("aqa", "heal_locator", {
      test: FAILURE.title,
    });
    expect((r.result as { controlOnPage: boolean }).controlOnPage).toBe(false);
  });

  it("finds the control below the cut when the whole page's controls came with the failure", async () => {
    const r = await new HealTools(
      ledger({ ...FAILURE, controlsAtFailure: controlLines([...TOP, ...FORM].join("\n")) }),
    ).call("aqa", "heal_locator", { test: FAILURE.title });
    const result = r.result as {
      controlOnPage: boolean;
      candidates: Array<{ expression: string }>;
    };
    expect(result.controlOnPage).toBe(true);
    expect(result.candidates[0]?.expression).toBe('page.getByRole("textbox", { name: "Phone" })');
  });
});
