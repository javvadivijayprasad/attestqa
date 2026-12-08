/**
 * What a suite run would run, read from the workspace at the moment a person
 * is asked: each test's scenario as it stands in the feature file, and the
 * checks its script makes. Shown beside the request to run the suite, so the
 * scenarios and the assertions are seen before anything runs.
 *
 * Read-only, and of the files as they are now. It is what the page shows, not
 * what is approved or recorded: the approved thing is the call.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { ASSERTION_CALL } from "../design/test-design.js";

export interface ScriptTest {
  title: string;
  /** The story the test is tagged with, as written in its tag. */
  story?: string;
  /** The design item it implements (D1). */
  design?: string;
  /** functional, accessibility, cross-browser… */
  kind?: string;
  /** Whether it belongs to the story this run is for. */
  mine: boolean;
  /** Its scenario's Given / When / Then lines; empty when the feature file has none for it. */
  steps: string[];
  /** Every check the script makes, as written. */
  checks: string[];
}

export interface ScriptView {
  spec: string;
  /** The feature file the scenarios were read from, when there is one. */
  feature?: string;
  tests: ScriptTest[];
}

interface Scenario {
  title: string;
  tags: string[];
  steps: string[];
}

const STEP = /^(Given|When|Then|And|But|\*)\s+/;

/** The scenarios of a feature file, each with its tags and its lines. */
export function scenariosOf(feature: string): Scenario[] {
  const out: Scenario[] = [];
  let tags: string[] = [];
  let current: Scenario | undefined;
  for (const raw of feature.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("@")) {
      tags.push(...line.split(/\s+/));
      current = undefined;
      continue;
    }
    const m = /^Scenario(?: Outline| Template)?:\s*(.*)$/i.exec(line);
    if (m) {
      current = { title: (m[1] ?? "").trim(), tags, steps: [] };
      out.push(current);
      tags = [];
      continue;
    }
    if (/^(Feature|Background|Rule):/i.test(line)) {
      current = undefined;
      tags = [];
      continue;
    }
    // A step, the Examples heading of an outline, or a row of its table.
    if (current && (STEP.test(line) || /^Examples:/i.test(line) || line.startsWith("|")))
      current.steps.push(line);
  }
  return out;
}

const tagValue = (tags: string[], name: string): string | undefined => {
  for (const t of tags) {
    const m = new RegExp(`^@${name}:(.+)$`, "i").exec(t);
    if (m?.[1]) return m[1];
  }
  return undefined;
};

/** One check, from `expect` to the end of its statement, on one line. */
function checksOf(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(ASSERTION_CALL)) {
    const start = m.index ?? 0;
    let depth = 0;
    let quote = "";
    let i = start;
    for (; i < body.length; i++) {
      const c = body[i] as string;
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = "";
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") {
        depth--;
        if (depth < 0) break;
      } else if (c === ";" && depth === 0) break;
      // A line break ends the check unless the next line carries it on (`.poll(…)` then `.toBe(…)`).
      else if (c === "\n" && depth === 0 && !/^\s*\./.test(body.slice(i + 1))) break;
    }
    out.push(body.slice(start, i).replace(/\s+/g, " ").replace(/ \./g, ".").trim());
  }
  return out;
}

/** The tests of a spec in order: title, the `// @tag` lines above it, and its text. */
function testsOf(spec: string): Array<{ title: string; tags: string[]; body: string }> {
  // The same reading of "a test" as `testsByTitle` (design/test-design.ts): not a step, not a group.
  const re = /\btest(?:\.(?:only|skip|fixme|fail|slow))?\s*\(\s*(["'`])([\s\S]*?)\1/g;
  const starts = [...spec.matchAll(re)].map((m) => ({
    title: (m[2] ?? "").trim(),
    at: m.index ?? 0,
  }));
  return starts.map((s, i) => {
    const tags: string[] = [];
    const before = spec.slice(0, s.at).split(/\r?\n/);
    before.pop();
    for (let k = before.length - 1; k >= 0; k--) {
      const line = before[k] ?? "";
      // The tags of an outline's tests stand above the loop that makes them.
      if (tags.length === 0 && (!line.trim() || /^\s*for\s*\(.*\{\s*$/.test(line))) continue;
      const m = /^\s*\/\/\s*(@\S+(?:\s+@\S+)*)\s*$/.exec(line);
      if (!m?.[1]) break;
      tags.unshift(...m[1].split(/\s+/));
    }
    return { title: s.title, tags, body: spec.slice(s.at, starts[i + 1]?.at ?? spec.length) };
  });
}

/** A path inside the workspace, or nothing: the page reads no file outside it. */
function inside(workspace: string, path: string): string | undefined {
  const root = resolve(workspace);
  const file = resolve(root, path);
  const rel = relative(root, file);
  if (!rel || rel.startsWith("..") || resolve(root, rel) !== file) return undefined;
  if (!existsSync(file)) return undefined;
  try {
    const real = relative(realpathSync(root), realpathSync(file));
    if (real.startsWith("..") || real.includes(`..${sep}`)) return undefined;
  } catch {
    return undefined;
  }
  return file;
}

/**
 * The tests a run of `specPath` would run. `storyId` is the story the run is
 * for, as its request names it; its tests come first.
 */
export function scriptsFor(
  workspace: string,
  specPath: string,
  storyId?: string,
): ScriptView | undefined {
  const specFile = inside(workspace, specPath);
  if (!specFile || !/\.spec\.[cm]?[jt]s$/.test(specFile)) return undefined;
  let spec = "";
  try {
    spec = readFileSync(specFile, "utf8");
  } catch {
    return undefined;
  }
  const featurePath = specPath
    .replace(/\\/g, "/")
    .replace(/(^|\/)tests\//, "$1features/")
    .replace(/\.spec\.[cm]?[jt]s$/, ".feature");
  const featureFile = featurePath !== specPath ? inside(workspace, featurePath) : undefined;
  let scenarios: Scenario[] = [];
  if (featureFile)
    try {
      scenarios = scenariosOf(readFileSync(featureFile, "utf8"));
    } catch {
      /* shown without its scenarios */
    }
  const used = new Set<Scenario>();
  const tests: ScriptTest[] = testsOf(spec).map((t) => {
    const story = tagValue(t.tags, "story");
    const design = tagValue(t.tags, "design");
    // By its name; or, for a test an outline generated, by the story and item it carries.
    const scenario =
      scenarios.find((s) => !used.has(s) && s.title === t.title) ??
      scenarios.find(
        (s) =>
          !used.has(s) &&
          !!design &&
          tagValue(s.tags, "design") === design &&
          tagValue(s.tags, "story") === story,
      );
    if (scenario) used.add(scenario);
    const kind =
      tagValue(t.tags, "type") ?? (scenario ? tagValue(scenario.tags, "type") : undefined);
    return {
      title: t.title,
      ...(story ? { story } : {}),
      ...(design ? { design } : {}),
      ...(kind ? { kind } : {}),
      mine: !!storyId && !!story && story.toLowerCase() === storyId.toLowerCase(),
      steps: scenario?.steps ?? [],
      checks: checksOf(t.body),
    };
  });
  tests.sort((a, b) => Number(b.mine) - Number(a.mine));
  return {
    spec: specPath.replace(/\\/g, "/"),
    ...(featureFile ? { feature: featurePath } : {}),
    tests,
  };
}

/** The story a request names: "AB#193", "#193", "193", "TOOL-34". */
export function storyNamed(request: string): string | undefined {
  return /\b([A-Z][A-Z0-9]+-\d+)\b/.exec(request)?.[1] ?? /(?:AB)?#?(\d+)\b/.exec(request)?.[1];
}
