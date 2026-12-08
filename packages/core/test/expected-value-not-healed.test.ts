import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { expectationNamedBy, expectedValues, timesIn } from "../src/design/scenario.js";
import { healCandidates } from "../src/design/claims.js";
import { parseLedger } from "../src/ledger/ledger.js";
import { HealTools } from "../src/mcp/adapters/heal.js";
import { roleFor } from "../src/agents/roles.js";
import type { AnyRunEvent } from "../src/types.js";

/**
 * A locator's name that is the approved expectation is not healed away
 * (3.1.0). Run 20261208T003707Z-fe4f22b6 (story 217, SauceDemo): the approved
 * scenario expected the button to read "Remove from cart", the page's reads
 * "Remove", and a locator repair changed the name. The suite went green and no
 * bug was proposed.
 */
const RUN = "20261208T003707Z-fe4f22b6";
const events: AnyRunEvent[] = parseLedger(
  gunzipSync(readFileSync(join(__dirname, "fixtures", "ledgers", `${RUN}.jsonl.gz`))).toString(
    "utf8",
  ),
  RUN,
);
const upTo = (eventId: number) =>
  events.slice(
    0,
    events.findIndex((e) => e.eventId === eventId),
  );
const TEST =
  "AC-2 After adding the Sauce Labs Backpack from its page the badge and button follow the product page rules";

const D10 = {
  title: "t",
  steps: [
    "Given I am on the product list page with an empty cart",
    'When I click "Sauce Labs Backpack"',
    'Then the page displays "Sauce Labs Backpack"',
    'When I click "Add to cart"',
    'Then the page displays "1"',
    'And the page displays "Remove from cart"',
  ],
};

describe("what an approved scenario expects", () => {
  it("is the quoted values of its Then steps, not of what is done", () => {
    expect(expectedValues(D10)).toEqual(["Sauce Labs Backpack", "1", "Remove from cart"]);
  });

  it("a locator names one when its name or text is such a value, word for word", () => {
    const approved = new Map([["D10", D10]]);
    expect(
      expectationNamedBy("getByRole('button', { name: 'Remove from cart' })", approved),
    ).toEqual({
      value: "Remove from cart",
      id: "D10",
      step: 'And the page displays "Remove from cart"',
    });
    expect(expectationNamedBy('getByText("Remove from cart")', approved)?.value).toBe(
      "Remove from cart",
    );
    // What the test clicks is not what it expects.
    expect(
      expectationNamedBy("getByRole('button', { name: 'Add to cart' })", approved),
    ).toBeUndefined();
    expect(expectationNamedBy("getByRole('button', { name: 'Remove' })", approved)).toBeUndefined();
    expect(expectationNamedBy("locator('.btn')", approved)).toBeUndefined();
  });

  it("a value is counted whole", () => {
    expect(timesIn('name: "Remove from cart" … "Remove from cart"', "Remove from cart")).toBe(2);
    expect(timesIn('name: "Remove"', "Remove from cart")).toBe(0);
    expect(timesIn("$29.99 and $29.990", "$29.99")).toBe(1);
  });
});

describe("aqa.heal_locator, asked about that failure in the run", () => {
  const heal = (before: AnyRunEvent[], args: Record<string, unknown>) =>
    new HealTools({ read: () => before } as never).call("aqa", "heal_locator", args);

  it("offers no repair, says the control is not there, and what the page has instead", async () => {
    const out = await heal(upTo(137), {
      test: TEST,
      selector: "getByRole('button', { name: 'Remove from cart' })",
    });
    const r = out.result as {
      candidates: unknown[];
      controlOnPage: boolean;
      onPage: string[];
      expected: string;
      verdict: string;
    };
    expect(out.ok).toBe(true);
    expect(r.candidates).toEqual([]);
    expect(r.controlOnPage).toBe(false);
    expect(r.expected).toBe("Remove from cart");
    expect(r.onPage[0]).toBe('button "Remove"');
    expect(r.verdict).toContain("THE NAME IS THE EXPECTATION");
    expect(r.verdict).toContain('D10: And the page displays "Remove from cart"');
    expect(r.verdict).toContain('the nearest is button "Remove"');
  });

  it("so the heal role is no longer held for that test, and no candidate licenses the change", async () => {
    const before = upTo(137);
    const args = { test: TEST, selector: "getByRole('button', { name: 'Remove from cart' })" };
    const out = await heal(before, args);
    const base = { tool: "attestqa", runId: RUN, timestamp: 1 };
    const answered = [
      ...before,
      {
        ...base,
        eventId: 137,
        kind: "call",
        payload: { server: "aqa", toolName: "heal_locator", args, startedAt: 0 },
      },
      {
        ...base,
        eventId: 138,
        kind: "observation",
        payload: { eventIdOfCall: 137, ok: true, result: out.result, artefacts: [], durationMs: 1 },
      },
    ] as unknown as AnyRunEvent[];
    expect(roleFor(before).because).toContain(TEST);
    expect(roleFor(answered).because).not.toContain(TEST);
    expect([...healCandidates(answered)].some((c) => c.includes('"Remove"'))).toBe(false);
  });

  it("a selector that names something the test only clicks is healed as before", async () => {
    const out = await heal(upTo(137), {
      test: TEST,
      selector: "getByRole('button', { name: 'Back to product' })",
    });
    const r = out.result as { candidates: Array<{ name: string }>; controlOnPage: boolean };
    expect(r.controlOnPage).toBe(true);
    expect(r.candidates[0]?.name).toBe("Back to products");
  });
});
