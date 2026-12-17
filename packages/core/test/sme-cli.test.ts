import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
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
    // The passage starts on page 2 and the sentence is on page 3 (R-03).
    expect(r.out).toContain("pages 2-3");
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

  it("K-01: a dropped sentence is named apart, with the reason, and steps are numbered", async () => {
    const a = await asking();
    const at = {
      passage: a.id("Cancelling", "policy.md"),
      quote: "A policy can be cancelled within 30 days of its start.",
    };
    const r = await run(
      a,
      [QUESTION],
      [
        reply({
          result: "answered",
          sentences: [
            { text: "Cancel within 30 days.", step: true, citations: [at] },
            { text: "Cancel within 45 days.", step: true, citations: [at] },
          ],
        }),
      ],
    );
    expect(r.out).toMatch(/^1\. Cancel within 30 days\.$/m);
    const [answer, rest] = r.out.split("Dropped by the check");
    expect(answer).not.toContain("45 days");
    expect(rest).toContain("Cancel within 45 days.");
    expect(rest).toContain('"45" is in none of the words it quotes');
    expect(rest).toContain("1 sentence verified · 1 dropped");
  });

  it("K-02, K-03: an error with --json is the recorded line, and still exits 1", async () => {
    const a = await asking();
    const r = await run(a, [QUESTION, "--json"], [new Error("fetch failed")]);
    expect(r.code).toBe(1);
    expect((JSON.parse(r.out) as AskRecord).result).toBe("error");
  });

  it("K-03: an option that is not known, or has no value, exits 2 and asks nothing", async () => {
    const a = await asking();
    const wrong = await run(a, [QUESTION, "--jsn"], [good(a)]);
    expect(wrong.code).toBe(2);
    expect(wrong.err).toContain("--jsn");
    expect(wrong.model.requests).toHaveLength(0);
    let err = "";
    const command = (cli as unknown as { ask: AskCommand }).ask;
    const io = { out: () => {}, err: (s: string) => (err += s) };
    expect(await command([QUESTION, "--config"], io)).toBe(2);
    expect(err).toContain("needs a value");
  });

  it("K-04: --list before any question, and with --json", async () => {
    const a = await asking();
    const none = await run(a, ["--list"]);
    expect(none.code).toBe(0);
    expect(none.out).toContain("No question has been asked yet");
    await asked(a, QUESTION, [good(a)]);
    await asked(a, "Zeppelin moorings overnight?", []);
    const lines = (await run(a, ["--list", "--json"])).out.trimEnd().split("\n");
    expect(lines.map((l) => (JSON.parse(l) as AskRecord).n)).toEqual([2, 1]);
  });

  // The tests above call the function. As a program, `main` once started before the
  // constants lower in cli.ts were set, and every `aqa ask` ended in a TypeError.
  it("runs as a program", async () => {
    const a = await asking();
    const core = fileURLToPath(new URL("..", import.meta.url));
    const r = spawnSync(
      process.execPath,
      ["--import", "tsx", "src/cli.ts", "ask", "--list", "--ledger", a.ledgerRoot],
      { cwd: core, encoding: "utf8", timeout: 60000 },
    );
    expect(r.stderr).toBe("");
    expect(r.stdout).toContain("No question has been asked yet");
    expect(r.status).toBe(0);
  }, 60000);

  it("A-02: a config with no scope can be asked: a question needs the model and the folders", async () => {
    const a = await asking();
    const config = readFileSync(a.configFile, "utf8");
    writeFileSync(a.configFile, config.replace(/^ +(?:#.*|scope:|work_items:.*)\n/gm, ""));
    expect(readFileSync(a.configFile, "utf8")).not.toContain("scope");
    expect((await run(a, [QUESTION], [good(a)])).code).toBe(0);
  });

  it("the usage text names the command", async () => {
    let out = "";
    await cli.main(["--help"], { out: (s) => (out += s), err: () => {} });
    expect(out).toContain("aqa ask");
  });
});
