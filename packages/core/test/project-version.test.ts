import { describe, it, expect, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, type CliIo } from "../src/cli.js";
import { ScriptedModel } from "../src/runtime/model.js";
import { changedPaths, projectState, projectVersion } from "../src/runtime/project-version.js";
import { StubTools } from "../src/runtime/tools.js";

/**
 * 2.7.0: a run records the version of the project it started from — the git
 * commit, whether the workspace differs from it, and a hash of the files that
 * differ — so that two runs can be said to have met the same tests.
 */
const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function git(dir: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
}

/** A repository with one commit: a spec, a page object and a README. */
function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "aqa-project-"));
  made.push(dir);
  git(dir, "init", "-q");
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "tests", "login.spec.ts"), "test('a', () => {});\n");
  writeFileSync(join(dir, "README.md"), "# project\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "first");
  return dir;
}

describe("the project's version", () => {
  it("is the commit alone when the workspace matches it", () => {
    const dir = repo();
    const head = git(dir, "rev-parse", "HEAD").trim();
    const tree = git(dir, "rev-parse", "HEAD^{tree}").trim();
    expect(projectVersion(dir)).toEqual({ commit: head, tree, dirty: false });
  });

  it("carries a hash of the files that differ, the same for the same files", () => {
    const dir = repo();
    writeFileSync(join(dir, "tests", "login.spec.ts"), "test('a', () => { /* edited */ });\n");
    const first = projectVersion(dir);
    expect(first?.dirty).toBe(true);
    expect(first?.changes).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(projectVersion(dir)).toEqual(first);

    writeFileSync(join(dir, "tests", "login.spec.ts"), "test('a', () => { /* again */ });\n");
    const second = projectVersion(dir);
    expect(second?.changes).not.toBe(first?.changes);

    // Back to the first edit: the same state as before, by content and not by time.
    writeFileSync(join(dir, "tests", "login.spec.ts"), "test('a', () => { /* edited */ });\n");
    expect(projectVersion(dir)).toEqual(first);
  });

  it("counts a file git does not track yet, a deleted one and a renamed one", () => {
    const dir = repo();
    const clean = projectVersion(dir);
    writeFileSync(join(dir, "tests", "new.spec.ts"), "test('b', () => {});\n");
    const added = projectVersion(dir);
    expect(added?.dirty).toBe(true);

    rmSync(join(dir, "README.md"));
    const removed = projectVersion(dir);
    expect(removed?.changes).toMatch(/^sha256:/);
    expect(removed?.changes).not.toBe(added?.changes);

    renameSync(join(dir, "tests", "login.spec.ts"), join(dir, "tests", "signin.spec.ts"));
    git(dir, "add", "-A");
    const renamed = projectVersion(dir);
    expect(renamed?.changes).toMatch(/^sha256:/);
    expect(renamed?.changes).not.toBe(removed?.changes);
    expect(renamed?.commit).toBe(clean?.commit);
  });

  it("leaves the ledger out when the workspace is reached under another name", () => {
    // What a Windows short name does on a build machine: git names the
    // repository one way, the caller another.
    const dir = repo();
    mkdirSync(join(dir, "ledgers", "runs"), { recursive: true });
    writeFileSync(join(dir, "ledgers", "runs", "events.jsonl"), "{}");
    const link = `${dir}-link`;
    symlinkSync(dir, link, "junction");
    made.push(link);
    expect(projectVersion(link)?.dirty).toBe(true);
    expect(projectVersion(link, { exclude: [join(link, "ledgers")] })?.dirty).toBe(false);
    expect(projectVersion(link, { exclude: [join(dir, "ledgers")] })?.dirty).toBe(false);
    expect(projectVersion(dir, { exclude: [join(link, "ledgers")] })?.dirty).toBe(false);
  });

  it("hashes a subfolder's files by their path from that folder", () => {
    const dir = repo();
    writeFileSync(join(dir, "tests", "new.spec.ts"), "x");
    const sub = projectVersion(join(dir, "tests"));
    expect(sub?.changes).toMatch(/^sha256:[0-9a-f]{64}$/);
    // The same file seen from the top has another path, so another hash.
    expect(projectVersion(dir)?.changes).not.toBe(sub?.changes);
  });

  it("leaves out what runs leave behind, and the ledger wherever it is kept", () => {
    const dir = repo();
    for (const d of [
      ".aqa/runs/r1",
      ".aqa-report",
      "test-results/a",
      "playwright-report",
      "ledgers/runs",
    ])
      mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, ".aqa", "runs", "r1", "events.jsonl"), "{}\n");
    writeFileSync(join(dir, ".aqa-report", "report.md"), "report\n");
    writeFileSync(join(dir, "test-results", "a", "trace.zip"), "x");
    writeFileSync(join(dir, "playwright-report", "index.html"), "<html>");
    expect(projectVersion(dir)?.dirty).toBe(false);

    writeFileSync(join(dir, "ledgers", "runs", "events.jsonl"), "{}\n");
    expect(projectVersion(dir)?.dirty).toBe(true);
    expect(projectVersion(dir, { exclude: [join(dir, "ledgers")] })?.dirty).toBe(false);
  });

  it("looks at the workspace only, not at the rest of its repository", () => {
    const dir = repo();
    mkdirSync(join(dir, "app"));
    writeFileSync(join(dir, "app", "notes.txt"), "work in progress\n");
    expect(projectVersion(join(dir, "tests"))?.dirty).toBe(false);
    expect(projectVersion(dir)?.dirty).toBe(true);
  });

  it("writes nothing to the repository", () => {
    const dir = repo();
    writeFileSync(join(dir, "README.md"), "# changed\n");
    // A plain `git status` would refresh the index here: the file's time changed.
    const index = readFileSync(join(dir, ".git", "index"));
    expect(projectVersion(dir)?.dirty).toBe(true);
    expect(readFileSync(join(dir, ".git", "index")).equals(index)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual([".git", "README.md", "tests"]);
  });

  it("names the workspace's own tree, which a commit elsewhere in the repository leaves alone", () => {
    const dir = repo();
    const before = projectVersion(join(dir, "tests"));
    writeFileSync(join(dir, "README.md"), "# project, edited\n");
    git(dir, "commit", "-q", "-am", "second, outside the workspace");
    const after = projectVersion(join(dir, "tests"));
    expect(after?.commit).not.toBe(before?.commit);
    expect(after?.tree).toBe(before?.tree);
    expect(projectState(after)).toBe(projectState(before));

    writeFileSync(join(dir, "tests", "login.spec.ts"), "test('a', () => { /* changed */ });\n");
    git(dir, "commit", "-q", "-am", "third, inside it");
    expect(projectVersion(join(dir, "tests"))?.tree).not.toBe(before?.tree);

    // A folder the commit does not hold has no tree; the commit stands in.
    mkdirSync(join(dir, "fresh"));
    const fresh = projectVersion(join(dir, "fresh"));
    expect(fresh && "tree" in fresh).toBe(false);
    expect(fresh?.dirty).toBe(false);
  });

  it("has no value for a folder that is not in a git repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "aqa-norepo-"));
    made.push(dir);
    expect(projectVersion(dir)).toBeUndefined();
  });

  it("reads git's list of changed files, a rename's old path set aside", () => {
    expect(
      changedPaths(" M tests/a.spec.ts\0?? pages/b.ts\0R  new name.ts\0old name.ts\0 D gone.ts\0"),
    ).toEqual(["tests/a.spec.ts", "pages/b.ts", "new name.ts", "gone.ts"]);
    expect(changedPaths("")).toEqual([]);
  });

  it("names a state two runs can share only when the state is fully known", () => {
    expect(projectState({ commit: "abc", dirty: false })).toBe("commit:abc");
    expect(projectState({ commit: "abc", tree: "t1", dirty: false })).toBe("tree:t1");
    expect(projectState({ commit: "abc", tree: "t1", dirty: true, changes: "sha256:1" })).toBe(
      "tree:t1+sha256:1",
    );
    expect(projectState({ commit: "abc", dirty: true })).toBeUndefined();
    expect(projectState(undefined)).toBeUndefined();
    expect(projectState({ commit: 7, dirty: false })).toBeUndefined();
  });
});

describe("aqa run records the project's version", () => {
  async function requestOf(
    workspace: string,
  ): Promise<{ payload: Record<string, unknown>; err: string }> {
    const dir = mkdtempSync(join(tmpdir(), "aqa-run-"));
    made.push(dir);
    const cfg = join(dir, "c.json");
    writeFileSync(
      cfg,
      JSON.stringify({
        agent: {
          scope: { work_items: ["1"], repos: [], test_plans: [], branches_writable: [] },
          budgets: { steps: 4, tokens: 10000 },
        },
      }),
    );
    const usage = { inputTokens: 10, outputTokens: 5 };
    const model = new ScriptedModel({
      plan: { steps: ["nothing"], usage },
      decisions: [
        { calls: [], note: "nothing to do", usage },
        { calls: [], note: "still nothing", usage },
      ],
    });
    const buf = { out: "", err: "" };
    const cli: CliIo = { out: (s) => void (buf.out += s), err: (s) => void (buf.err += s) };
    await run(
      [
        "Write tests for AB#1",
        "--config",
        cfg,
        "--workspace",
        workspace,
        "--ledger",
        join(dir, ".aqa"),
        "--servers",
        "fs",
        "--env",
        join(dir, "no.env"),
      ],
      cli,
      {
        buildTools: async () => ({ tools: new StubTools(), close: async () => {} }),
        buildModel: () => model,
      },
    );
    const runs = readdirSync(join(dir, ".aqa", "runs"));
    const first = readFileSync(
      join(dir, ".aqa", "runs", runs[0] as string, "events.jsonl"),
      "utf8",
    ).split("\n")[0] as string;
    const event = JSON.parse(first) as { kind: string; payload: Record<string, unknown> };
    expect(event.kind).toBe("request");
    return { payload: event.payload, err: buf.err };
  }

  it("in the request event, and says it in the terminal", async () => {
    const dir = repo();
    writeFileSync(join(dir, "tests", "login.spec.ts"), "test('a', () => { /* edited */ });\n");
    const expected = projectVersion(dir);
    const { payload, err } = await requestOf(dir);
    expect(payload["project"]).toEqual(expected);
    expect(err).toContain(
      `aqa: project at ${expected?.commit.slice(0, 7)}, with uncommitted changes`,
    );
  });

  it("and leaves the field out when the workspace is not in a git repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aqa-norepo-"));
    made.push(dir);
    const { payload, err } = await requestOf(dir);
    expect("project" in payload).toBe(false);
    expect(err).not.toContain("aqa: project at");
  });
});
