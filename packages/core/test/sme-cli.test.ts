import { expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import * as cli from "../src/cli.js";
import {
  asked,
  asking,
  fixture,
  part,
  POLICY,
  reply,
  Scripted,
  type AskModel,
  type AskRecord,
  type AskSetup,
  type Asking,
} from "./sme/planned.js";

/**
 * `aqa ask` (3.3.0, K-01 to K-04). The command is called as `main` calls it,
 * with the model stand-in handed in where the product builds the project's
 * model: planned as `ask(args, io, { model })` in `src/cli.ts`.
 */
type AskCommand = (
  args: string[],
  io: { out: (s: string) => void; err: (s: string) => void },
  deps?: { model?: (setup: AskSetup) => AskModel },
) => Promise<number>;

const run = async (a: Asking, args: string[], replies: Array<string | Error> = []) => {
  const command = (cli as unknown as { ask: AskCommand }).ask;
  let out = "";
  let err = "";
  const model = new Scripted(replies);
  const code = await command(
    [...args, "--config", a.configFile, "--workspace", a.root, "--ledger", a.ledgerRoot],
    { out: (s) => (out += s), err: (s) => (err += s) },
    { model: model.make },
  );
  return { code, out, err, model };
};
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
    ],
  });

part("cli")("aqa ask", () => {
  it("T-K-01a: prints the sentences with their passages: file, heading path, lines or page, class", async () => {
    const a = await asking({ "policy.md": POLICY, "claims.pdf": fixture("text.pdf") });
    const paid = a.passages.find((p) => p.text.includes("paid within 30 days"));
    const r = await run(
      a,
      ["When is a claim paid, and within how many days can a policy be cancelled?"],
      [
        reply({
          result: "answered",
          sentences: [
            {
              text: "A policy can be cancelled within 30 days of its start.",
              citations: [
                { passage: a.id("Cancelling"), quote: "cancelled within 30 days of its start" },
              ],
            },
            {
              text: "A claim that is accepted is paid within 30 days.",
              citations: [
                {
                  passage: paid?.id ?? "",
                  quote: "A claim that is accepted is paid within 30 days.",
                },
              ],
            },
          ],
        }),
      ],
    );
    expect(r.err).toBe("");
    expect(r.out).toContain("A policy can be cancelled within 30 days of its start.");
    expect(r.out).toContain("docs/policy.md");
    expect(r.out).toContain("Motorline policies › Cancelling");
    expect(r.out).toMatch(/lines? 5/);
    expect(r.out).toContain("docs/claims.pdf");
    expect(r.out).toMatch(/page 3/);
    expect(r.out).toContain("specified");
  });

  it("T-K-02a: --json prints the recorded line, which parses", async () => {
    const a = await asking();
    const r = await run(a, [QUESTION, "--json"], [good(a)]);
    const line = JSON.parse(r.out) as AskRecord;
    expect(line.question).toBe(QUESTION);
    expect(line.result).toBe("answered");
    expect(line.n).toBe(1);
    expect(r.out.trimEnd().split("\n")).toHaveLength(1);
  });

  it("T-K-03a: an answer exits 0", async () => {
    const a = await asking();
    expect((await run(a, [QUESTION], [good(a)])).code).toBe(0);
  });

  it("T-K-03b: `the documents disagree` exits 0", async () => {
    const a = await asking();
    const r = await run(
      a,
      [QUESTION],
      [
        reply({
          result: "disagree",
          sentences: [
            {
              text: "One document says within 30 days.",
              citations: [
                {
                  passage: a.id("Cancelling", "policy.md"),
                  quote: "cancelled within 30 days of its start",
                },
              ],
            },
            {
              text: "Another says within 14 days.",
              citations: [
                {
                  passage: a.id("Cancelling", "policy-2024.md"),
                  quote: "cancelled within 14 days of its start",
                },
              ],
            },
          ],
        }),
      ],
    );
    expect(r.code).toBe(0);
    expect(r.out).toContain("The documents disagree");
    expect(r.out).toContain("docs/old/policy-2024.md");
  });

  it("T-K-03c: `not covered` exits 3", async () => {
    const a = await asking();
    const none = await run(a, ["Zeppelin moorings overnight?"]);
    expect(none.code).toBe(3);
    expect(none.out).toContain("Not covered");
    expect(none.out).toContain("No model was called");
    const said = await run(a, [QUESTION], [reply({ result: "not_covered", sentences: [] })]);
    expect(said.code).toBe(3);
  });

  it("T-K-03d: a provider error exits 1", async () => {
    const a = await asking();
    const r = await run(
      a,
      [QUESTION],
      [Object.assign(new Error("Incorrect API key provided"), { status: 401 })],
    );
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/key/i);
    expect(r.out).not.toContain("cancelled within");
  });

  it("T-K-03e: no question, or a config that does not parse, exits 2", async () => {
    const a = await asking();
    const bare = await run(a, []);
    expect(bare.code).toBe(2);
    expect(bare.err).toContain("aqa ask");
    writeFileSync(a.configFile, "agent:\n  model: [not, a, model\n");
    const broken = await run(a, [QUESTION], [good(a)]);
    expect(broken.code).toBe(2);
    expect(broken.model.requests).toHaveLength(0);
  });

  it("T-K-04a: --list prints the recorded questions, newest first", async () => {
    const a = await asking();
    await asked(a, "First: within how many days can a policy be cancelled?", [good(a)]);
    await asked(a, "Second: zeppelin moorings overnight?", []);
    await asked(a, "Third: what is the fee for a policy cancelled late?", [
      reply({ result: "not_covered", sentences: [] }),
    ]);
    const r = await run(a, ["--list"]);
    expect(r.code).toBe(0);
    const rows = r.out.split("\n").filter((l) => /First:|Second:|Third:/.test(l));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Third:");
    expect(rows[2]).toContain("First:");
    expect(rows[2]).toMatch(/answered/i);
    expect(r.model.requests).toHaveLength(0);
  });

  it("the usage text names the command", async () => {
    let out = "";
    await cli.main(["--help"], { out: (s) => (out += s), err: () => {} });
    expect(out).toContain("aqa ask");
  });
});
