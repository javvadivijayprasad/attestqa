import { expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildIndex } from "../src/knowledge/build.js";
import { readLedgerFile } from "../src/ledger/ledger.js";
import { computeStats } from "../src/ledger/replay.js";
import {
  asked,
  asking,
  CONFIG,
  folder,
  KEY,
  MODEL,
  part,
  POLICY,
  put,
  recordModule,
  reply,
  type Asking,
} from "./sme/planned.js";

/**
 * The record of questions (3.3.0, L-01 to L-06): one line for each question
 * in `<ledger root>/sme/questions.jsonl`, never changed, never read as a
 * document, and nothing to a run.
 */
const QUESTION = "Within how many days can a policy be cancelled?";
const good = (a: Asking): string =>
  reply({
    result: "answered",
    sentences: [
      {
        text: "A policy can be cancelled within 30 days of its start.",
        citations: [
          {
            passage: a.id("Cancelling", "policy.md"),
            quote: "cancelled within 30 days of its start",
          },
        ],
      },
      {
        text: "Cancelling is free in the first week.",
        citations: [
          {
            passage: a.id("Cancelling", "policy.md"),
            quote: "Cancelling costs nothing in the first week.",
          },
        ],
      },
    ],
  });
const file = async (a: { ledgerRoot: string }): Promise<string> => {
  const { SME_DIR, QUESTIONS_FILE } = await recordModule();
  expect([SME_DIR, QUESTIONS_FILE]).toEqual(["sme", "questions.jsonl"]);
  return join(a.ledgerRoot, SME_DIR, QUESTIONS_FILE);
};

part("record")("one line for each question", () => {
  it("T-L-01a: three questions are three lines, and the earlier lines are never touched", async () => {
    const a = await asking();
    const at = await file(a);
    await asked(a, QUESTION, [good(a)]);
    const one = readFileSync(at, "utf8");
    await asked(a, "Zeppelin moorings overnight?", []);
    const two = readFileSync(at, "utf8");
    await asked(a, "What does a late cancellation say?", [
      reply({ result: "not_covered", sentences: [] }),
    ]);
    const three = readFileSync(at, "utf8");
    expect(three.trimEnd().split("\n")).toHaveLength(3);
    expect(two.startsWith(one)).toBe(true);
    expect(three.startsWith(two)).toBe(true);
    const { readQuestions } = await recordModule();
    expect(readQuestions(a.ledgerRoot).map((r) => r.n)).toEqual([1, 2, 3]);
    expect(readQuestions(a.ledgerRoot).map((r) => r.result)).toEqual([
      "answered",
      "not_covered",
      "not_covered",
    ]);
  });

  it("T-L-02a: an answered question's line has every field of L-02", async () => {
    const a = await asking();
    const { record } = await asked(a, QUESTION, [good(a)]);
    const { readQuestions } = await recordModule();
    const line = readQuestions(a.ledgerRoot)[0];
    expect(line).toEqual(record);
    expect(line?.n).toBe(1);
    expect(Number.isNaN(Date.parse(line?.at ?? ""))).toBe(false);
    expect(line?.question).toBe(QUESTION);
    const policy = line?.passages.find((p) => p.id === a.id("Cancelling", "policy.md"));
    expect(policy).toMatchObject({
      file: "docs/policy.md",
      heading: ["Motorline policies", "Cancelling"],
      class: "specified",
    });
    expect(policy?.text).toContain("cancelled within 30 days");
    expect(policy?.score).toBeGreaterThan(0);
    expect(line?.model).toBe(MODEL);
    expect(line?.replies).toEqual([good(a)]);
    expect(line?.sentences.map((s) => s.kept)).toEqual([true, false]);
    expect(line?.sentences[1]?.why).toBeTruthy();
    expect(line?.sentences[0]?.citations[0]?.verified).toBe(true);
    expect(line?.result).toBe("answered");
    expect(line?.tokens).toEqual({ in: 1200, out: 90 });
    // gpt-5.5 on the price table of 10 Dec 2026: 5 and 30 dollars a million tokens.
    expect(line?.costUsd).toBeCloseTo((1200 * 5 + 90 * 30) / 1_000_000, 8);
    expect(line?.version).toBe("3.3.0");
    expect(line?.ms).toBeGreaterThanOrEqual(0);
  });

  it("T-L-02b: a model the price table does not have: tokens, and no cost", async () => {
    const a = await asking();
    writeFileSync(a.configFile, CONFIG.replace(MODEL, "a-model-with-no-price"));
    const { record } = await asked(a, QUESTION, [good(a)]);
    expect(record.model).toBe("a-model-with-no-price");
    expect(record.tokens).toEqual({ in: 1200, out: 90 });
    expect("costUsd" in record).toBe(false);
  });

  it("T-L-03a: a question that ends in a provider error is one line, with the error", async () => {
    const a = await asking();
    await asked(a, QUESTION, [
      Object.assign(new Error("Incorrect API key provided"), { status: 401 }),
    ]);
    const { readQuestions } = await recordModule();
    const lines = readQuestions(a.ledgerRoot);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.result).toBe("error");
    expect(lines[0]?.error).toBeTruthy();
    expect(readFileSync(await file(a), "utf8")).not.toContain(KEY);
  });
});

part("record")("the record is never a source (L-05, L-06)", () => {
  it("T-L-05a: with the ledger root inside a named folder, no passage comes from the record", async () => {
    const root = folder();
    put(root, {
      "ai-quality.config.yaml": CONFIG,
      ".env": `OPENAI_API_KEY=${KEY}\n`,
      "docs/policy.md": POLICY,
    });
    const ledgerRoot = join(root, "docs", "ledger");
    const build = async () => {
      const b = await buildIndex({
        workspace: root,
        ledgerRoot,
        paths: ["docs"],
        version: "3.3.0",
      });
      if (!b.ok) throw new Error(b.message);
      return b.manifest;
    };
    const first = await build();
    const { ask } = await (await import("./sme/planned.js")).answerModule();
    const { Scripted } = await import("./sme/planned.js");
    for (let i = 0; i < 10; i++) {
      const model = new Scripted([reply({ result: "not_covered", sentences: [] })]);
      await ask({
        workspace: root,
        ledgerRoot,
        configFile: join(root, "ai-quality.config.yaml"),
        question: `Question ${i + 1}: within how many days can a policy be cancelled?`,
        version: "3.3.0",
        model: model.make,
      });
    }
    const { readQuestions } = await recordModule();
    expect(readQuestions(ledgerRoot)).toHaveLength(10);
    const second = await build();
    expect(second.files).toEqual(first.files);
    expect(second.passages).toBe(first.passages);
  });

  it("T-L-05b: the same question asked twice: the second request holds nothing of the first answer", async () => {
    const a = await asking();
    const first = reply({
      result: "answered",
      sentences: [
        {
          text: "FIRSTANSWERWORD: a policy can be cancelled within 30 days of its start.",
          citations: [
            {
              passage: a.id("Cancelling", "policy.md"),
              quote: "cancelled within 30 days of its start",
            },
          ],
        },
      ],
    });
    const one = await asked(a, QUESTION, [first]);
    const two = await asked(a, QUESTION, [good(a)]);
    expect(two.model.requests[0]).toEqual(one.model.requests[0]);
    expect(JSON.stringify(two.model.requests)).not.toContain("FIRSTANSWERWORD");
    expect(two.record.passages.map((p) => p.id)).toEqual(one.record.passages.map((p) => p.id));
  });

  it("T-L-06a: a run's ledger reads the same with a record of questions beside it", async () => {
    const a = await asking();
    const fixture = readFileSync(join("examples", "fixture-ledger", "events.jsonl"), "utf8");
    put(a.ledgerRoot, { "runs/20261201T100000Z-aaaaaaaa/events.jsonl": fixture });
    const ledger = join(a.ledgerRoot, "runs", "20261201T100000Z-aaaaaaaa", "events.jsonl");
    const before = JSON.stringify(computeStats(readLedgerFile(ledger)));
    await asked(a, QUESTION, [good(a)]);
    await asked(a, "Zeppelin moorings overnight?", []);
    expect(readFileSync(ledger, "utf8")).toBe(fixture);
    expect(JSON.stringify(computeStats(readLedgerFile(ledger)))).toBe(before);
  });
});
