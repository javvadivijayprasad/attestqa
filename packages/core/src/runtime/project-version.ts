/**
 * The version of the project under test, as a run found it when it started.
 *
 * The ledger has always named the engine that made a run (`versions`). It did
 * not name what the run was made ON, so two runs a day apart could not be said
 * to have met the same tests. This reads that from git, once, before the first
 * model turn: the commit, the workspace's own tree in that commit, whether the
 * workspace differs from it, and a hash of the files that differ. Two runs with
 * the same tree and the same hash started from the same files. The tree, not
 * the commit, is what is compared: in a repository that holds more than the
 * test project, a commit elsewhere moves the commit and leaves the tree.
 *
 * It reads and never writes: `--no-optional-locks` keeps `git status` from
 * refreshing the index. A workspace that is not in a git repository, or a
 * machine without git, gives no value, and the run goes on without one.
 *
 * What it does not know: the application the tests run against. A deployed
 * application can change while the test project stays the same.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

export interface ProjectVersion {
  /** The commit checked out in the workspace's repository. */
  commit: string;
  /** The workspace folder's tree in that commit. Absent when the commit has no such folder. */
  tree?: string;
  /** Files of the workspace differ from that commit, or are not in it. */
  dirty: boolean;
  /**
   * sha256 over the path (from the workspace folder) and content of every such file. Absent when the
   * workspace is clean, and when the difference could not be read in full.
   */
  changes?: string;
}

/** More differing files than this are not hashed: the state is then only "dirty". */
const MAX_CHANGED_FILES = 2000;

/** What runs leave behind. They change with every run and are no part of the project. */
const RUN_OUTPUT = new Set([
  ".aqa",
  ".aqa-report",
  ".aqa-profile",
  "test-results",
  "playwright-report",
  "node_modules",
]);

function git(cwd: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", ["--no-optional-locks", ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10_000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
  } catch {
    return undefined;
  }
}

/** The paths `git status --porcelain=v1 -z` lists. git gives them from the repository root. */
export function changedPaths(porcelain: string): string[] {
  const fields = porcelain.split("\0");
  const out: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i] ?? "";
    if (f.length < 4) continue;
    out.push(f.slice(3));
    // A rename or copy is followed by the path it came from, as its own field.
    if (f[0] === "R" || f[0] === "C") i++;
  }
  return out;
}

function inside(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** A folder under the one name the file system gives it; as given when it cannot be read. */
function real(dir: string): string {
  try {
    return realpathSync.native(resolve(dir));
  } catch {
    return resolve(dir);
  }
}

/**
 * `exclude` holds directories whose files are not the project's: the ledger of
 * the run, wherever `--ledger` put it.
 */
export function projectVersion(
  workspace: string,
  opts: { exclude?: readonly string[] } = {},
): ProjectVersion | undefined {
  // The workspace's place in its repository ("" at the top, else "tests/"), then the commit.
  const head = git(workspace, ["rev-parse", "--show-prefix", "HEAD"]);
  const [prefix = "", commit] = (head ?? "").split(/\r?\n/);
  if (!commit || !/^[0-9a-f]{40,64}$/.test(commit)) return undefined;
  const status = git(workspace, [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--",
    ".",
  ]);
  if (status === undefined) return undefined;

  // Paths are taken from the workspace as the file system names it, never
  // from the repository root as git names it: the two can be one folder under
  // two names (a Windows short name, a link), and then nothing is "inside".
  const root = real(workspace);
  const excluded = (opts.exclude ?? []).map(real);
  const paths = changedPaths(status)
    .filter((p) => p.startsWith(prefix))
    .map((p) => p.slice(prefix.length))
    .filter((p) => !p.split("/").some((part) => RUN_OUTPUT.has(part)))
    .filter((p) => !excluded.some((d) => inside(d, join(root, p))))
    .sort();
  const treeOut = git(workspace, ["rev-parse", "HEAD:./"])?.trim();
  const at = { commit, ...(treeOut && /^[0-9a-f]{40,64}$/.test(treeOut) ? { tree: treeOut } : {}) };
  if (paths.length === 0) return { ...at, dirty: false };
  if (paths.length > MAX_CHANGED_FILES) return { ...at, dirty: true };

  const hash = createHash("sha256");
  for (const p of paths) {
    let content: string;
    try {
      content = createHash("sha256")
        .update(readFileSync(join(root, p)))
        .digest("hex");
    } catch (e) {
      // A deleted file is a state like any other. Anything else that cannot be
      // read (a directory git lists whole, a locked file) leaves the state unknown.
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") return { ...at, dirty: true };
      content = "absent";
    }
    hash.update(`${p}\0${content}\n`, "utf8");
  }
  return { ...at, dirty: true, changes: `sha256:${hash.digest("hex")}` };
}

/** One line for the terminal. */
export function describeProject(v: ProjectVersion): string {
  return `${v.commit.slice(0, 7)}${v.dirty ? ", with uncommitted changes" : ""}`;
}

/**
 * A name for the state two runs must share to have met the same files, or
 * undefined when the state cannot be named (changed files that were not hashed).
 */
export function projectState(v: unknown): string | undefined {
  if (!v || typeof v !== "object") return undefined;
  const p = v as Record<string, unknown>;
  if (typeof p["commit"] !== "string" || typeof p["dirty"] !== "boolean") return undefined;
  const base = typeof p["tree"] === "string" ? `tree:${p["tree"]}` : `commit:${p["commit"]}`;
  if (!p["dirty"]) return base;
  return typeof p["changes"] === "string" ? `${base}+${p["changes"]}` : undefined;
}
