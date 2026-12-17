/**
 * The Sources part of the Domain SME tab of `aqa serve` (the Documents screen
 * until 3.3.0; the Ask part is `sme.ts`): which folders the project
 * names as its documents, the index built from them, and a search to try.
 *
 * It does what `aqa index` and `docs.search` do, with the same functions, so
 * what a person sees here is what a run would be given: the same files, the
 * same passages, the same order. Nothing here calls a model or a service, and
 * a run is given no passage by this screen; it searches for itself, through
 * the governed `docs.search` tool, when the docs server is on for the run.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { agentConfigFromObject, parseConfigText } from "../config.js";
import { searchKeywords } from "../knowledge/bm25.js";
import {
  buildIndex,
  collectDocuments,
  DOC_EXTENSIONS,
  isStale,
  readIndex,
  staleness,
  type KnowledgeManifest,
} from "../knowledge/build.js";
import { placeOf } from "../knowledge/passages.js";
import { knowledgePathProblem } from "../knowledge/paths.js";
import { describeStaleness, MAX_PASSAGES } from "../mcp/adapters/docs.js";
import type { ServeContext } from "./api.js";

export interface DocumentsView {
  /** The kinds of file that are read. */
  formats: string[];
  /** `agent.knowledge.paths`, as the config has them. */
  paths: string[];
  /** Folders in the workspace that hold a file of a kind that is read. */
  folders: string[];
  /** What a build would read now. */
  files: Array<{ file: string; characters: number; modified: string }>;
  leftOut: Array<{ file: string; why: string }>;
  /** Why the paths cannot be read as they are. */
  problems: string[];
  index?: { built: string; version: string; files: number; passages: number };
  /** What the last reading took in, by kind of source, each with its class (U-04). */
  kinds: Array<{ name: string; about: string; class: "specified"; holds: string }>;
  /** Why there is no index to search, in a sentence. */
  noIndex?: string;
  /** Said when the documents differ from what the index was built from. */
  outOfDate?: string;
  /** Why the config cannot be changed from the page, when it cannot. */
  locked?: string;
}

async function pathsOf(ctx: ServeContext): Promise<string[]> {
  const text = readFileSync(ctx.configFile, "utf8");
  const c = agentConfigFromObject(
    await parseConfigText(text, extname(ctx.configFile)),
    ctx.configFile,
  );
  return c.knowledge?.paths ?? [];
}

const NOT_FOLDERS = new Set([
  "node_modules",
  ".git",
  ".aqa",
  ".aqa-report",
  ".aqa-profile",
  "test-results",
  "playwright-report",
  "tests",
  "features",
  "pages",
]);

/** Folders, two levels down at most, that hold something the index reads. */
function foldersWithDocuments(workspace: string, ledgerRoot: string): string[] {
  const out: string[] = [];
  const ledger = resolve(ledgerRoot);
  const look = (dir: string, rel: string, depth: number): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (
      rel !== "" &&
      entries.some((e) => e.isFile() && DOC_EXTENSIONS.includes(extname(e.name).toLowerCase()))
    )
      out.push(rel);
    if (depth >= 2) return;
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink()) continue;
      if (e.name.startsWith(".") || NOT_FOLDERS.has(e.name.toLowerCase())) continue;
      const abs = join(dir, e.name);
      if (resolve(abs) === ledger) continue;
      look(abs, rel === "" ? e.name : `${rel}/${e.name}`, depth + 1);
    }
  };
  look(resolve(workspace), "", 0);
  return out.sort().slice(0, 20);
}

export async function documentsView(ctx: ServeContext): Promise<DocumentsView> {
  const view: DocumentsView = {
    formats: [...DOC_EXTENSIONS, ".pdf"],
    paths: [],
    folders: foldersWithDocuments(ctx.workspace, ctx.ledgerRoot),
    files: [],
    leftOut: [],
    problems: [],
    kinds: [],
  };
  if (!existsSync(ctx.configFile)) {
    view.locked = "Set the project up first: there is no config file yet.";
    return view;
  }
  if (extname(ctx.configFile).toLowerCase() === ".json")
    view.locked = "This config is a JSON file; agent.knowledge.paths is edited by hand.";
  try {
    view.paths = await pathsOf(ctx);
  } catch (e) {
    view.problems.push((e as Error).message);
    view.locked = "The config file does not load; mend it before changing it from here.";
    return view;
  }
  if (view.paths.length > 0) {
    const now = collectDocuments(ctx.workspace, view.paths, ctx.ledgerRoot);
    view.files = now.documents.map((d) => ({
      file: d.file,
      characters: d.text.length,
      modified: d.modified,
    }));
    view.leftOut = now.skipped;
    view.problems = now.problems;
  }
  const index = readIndex(ctx.ledgerRoot);
  if (!index.ok) {
    view.noIndex =
      view.paths.length === 0
        ? "No folder is named yet."
        : existsSync(join(resolve(ctx.ledgerRoot), "knowledge", "manifest.json"))
          ? index.message.replace(/run "aqa index"( first| again)?/, "build it again")
          : "The documents have not been read yet.";
    return view;
  }
  const m = index.manifest;
  view.index = { built: m.built, version: m.version, files: m.files.length, passages: m.passages };
  view.kinds = kindsOf(m.files);
  const same = JSON.stringify(m.paths) === JSON.stringify(view.paths);
  if (!same)
    view.outOfDate =
      "The index was built from other folders than the config names now. Read the documents again.";
  else {
    // Whether a PDF can be read is known once it has been read: the last
    // reading says which ones gave no text and why, and how much the others hold.
    const read = new Set(m.files.map((f) => f.file));
    const isPdf = (file: string): boolean => file.toLowerCase().endsWith(".pdf");
    const there = new Set(view.files.map((f) => f.file));
    view.files = view.files
      .filter(
        (f) => !isPdf(f.file) || read.has(f.file) || !m.skipped.some((x) => x.file === f.file),
      )
      .map((f) =>
        isPdf(f.file) && read.has(f.file)
          ? {
              ...f,
              characters: index.passages
                .filter((x) => x.file === f.file)
                .reduce((n, x) => n + x.text.length, 0),
            }
          : f,
      );
    view.leftOut = [
      ...view.leftOut,
      ...m.skipped.filter((x) => isPdf(x.file) && there.has(x.file)),
    ].sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : 0));
    const stale = staleness(m, ctx.workspace, ctx.ledgerRoot);
    if (isStale(stale))
      view.outOfDate = (describeStaleness(stale) ?? "").replace(
        /These passages[\s\S]*$/,
        "Read the documents again to bring the index up to date.",
      );
  }
  return view;
}

/** One row for each kind of source that was read. All three are specified sources. */
function kindsOf(files: KnowledgeManifest["files"]): DocumentsView["kinds"] {
  const many = (n: number, one: string, more = `${one}s`): string =>
    `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
  const pdf = files.filter((f) => f.kind === "pdf");
  const api = files.filter((f) => f.kind === "api");
  const spec = files.filter((f) => f.kind !== "pdf" && f.kind !== "api");
  const total = (of: "operations" | "schemas"): number => api.reduce((n, f) => n + (f[of] ?? 0), 0);
  const row = (name: string, about: string, holds: string) => ({
    name,
    about,
    class: "specified" as const,
    holds,
  });
  return [
    ...(spec.length > 0
      ? [row("Specification files", "Markdown, text, Word", many(spec.length, "file"))]
      : []),
    ...(pdf.length > 0 ? [row("PDF", "read from its text", many(pdf.length, "file"))] : []),
    ...(api.length > 0
      ? [
          row(
            "API documents",
            "OpenAPI 3",
            `${many(api.length, "file")}, ${many(total("operations"), "operation")}, ` +
              many(total("schemas"), "schema"),
          ),
        ]
      : []),
  ];
}

export type DocumentsSaved = { ok: true; paths: string[] } | { ok: false; message: string };

/**
 * Sets `agent.knowledge.paths`, and nothing else in the file (the YAML is
 * edited as a document, as Settings does). A folder must be inside the
 * workspace and be there; the result must load as a valid config.
 */
export async function documentsPaths(ctx: ServeContext, wanted: unknown): Promise<DocumentsSaved> {
  if (!existsSync(ctx.configFile))
    return { ok: false, message: `no config file at ${ctx.configFile}` };
  if (extname(ctx.configFile).toLowerCase() === ".json")
    return { ok: false, message: "this config is a JSON file; it is edited by hand" };
  if (!Array.isArray(wanted) || !wanted.every((p) => typeof p === "string"))
    return { ok: false, message: "give the folders as a list" };
  const paths = [
    ...new Set(
      (wanted as string[])
        .map((p) => p.trim().replace(/\\/g, "/").replace(/\/+$/, ""))
        .filter((p) => p !== ""),
    ),
  ];
  if (paths.length > 20) return { ok: false, message: "at most 20 folders" };
  for (const p of paths) {
    const bad = knowledgePathProblem(p);
    if (bad)
      return {
        ok: false,
        message: `"${p}" ${bad}. Copy or move the documents into a folder of this project (${ctx.workspace}).`,
      };
  }
  if (paths.length > 0) {
    const tried = collectDocuments(ctx.workspace, paths, ctx.ledgerRoot);
    if (tried.problems.length > 0) return { ok: false, message: tried.problems.join("; ") };
  }

  const before = readFileSync(ctx.configFile, "utf8");
  const { parseDocument } = await import("yaml");
  const doc = parseDocument(before);
  if (doc.errors.length > 0)
    return {
      ok: false,
      message: `the config file does not parse: ${doc.errors[0]?.message ?? ""}`,
    };
  if (paths.length === 0) {
    if (doc.hasIn(["agent", "knowledge"])) doc.deleteIn(["agent", "knowledge"]);
  } else {
    const list = doc.createNode(paths, { flow: true });
    for (const item of (list as { items: Array<{ type?: string }> }).items)
      item.type = "QUOTE_DOUBLE";
    if (doc.hasIn(["agent", "knowledge"])) doc.setIn(["agent", "knowledge", "paths"], list);
    else doc.setIn(["agent", "knowledge"], doc.createNode({ paths: list }));
  }
  const after = doc.toString({ flowCollectionPadding: false, lineWidth: 0 });
  try {
    agentConfigFromObject(await parseConfigText(after, extname(ctx.configFile)), ctx.configFile);
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  if (after !== before) writeFileSync(ctx.configFile, after, "utf8");
  return { ok: true, paths };
}

export type DocumentsBuilt =
  | { ok: true; files: number; passages: number; leftOut: number; built: string }
  | { ok: false; message: string };

/** What `aqa index` does. */
export async function documentsBuild(
  ctx: ServeContext,
  version: string,
  now: () => Date = () => new Date(),
): Promise<DocumentsBuilt> {
  let paths: string[];
  try {
    paths = await pathsOf(ctx);
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  if (paths.length === 0) return { ok: false, message: "Name a folder first." };
  const r = await buildIndex({
    workspace: ctx.workspace,
    ledgerRoot: ctx.ledgerRoot,
    paths,
    version,
    now: now(),
  });
  if (!r.ok) return { ok: false, message: r.message };
  return {
    ok: true,
    files: r.manifest.files.length,
    passages: r.manifest.passages,
    leftOut: r.manifest.skipped.length,
    built: r.manifest.built,
  };
}

export interface FoundOnPage {
  id: string;
  file: string;
  heading: string;
  lines: string;
  /** A PDF's passage: its page or pages. */
  page?: string;
  modified: string;
  score: number;
  text: string;
}

export type DocumentsFound =
  | { ok: true; query: string; passages: FoundOnPage[]; outOfDate?: string }
  | { ok: false; message: string };

/**
 * The passages a search finds, best first: the same search `docs.search`
 * runs. The words may be a story's title and criteria, so they may be long;
 * the run's own searches are held to 300 characters each.
 */
export function documentsSearch(
  ctx: ServeContext,
  wanted: unknown,
  limit = MAX_PASSAGES,
): DocumentsFound {
  const query = typeof wanted === "string" ? wanted.trim().slice(0, 4000) : "";
  if (!query) return { ok: false, message: "Give some words to look for." };
  const index = readIndex(ctx.ledgerRoot);
  if (!index.ok) return { ok: false, message: "The documents have not been read yet." };
  const byId = new Map(index.passages.map((p) => [p.id, p]));
  const passages: FoundOnPage[] = [];
  for (const hit of searchKeywords(
    index.keywords,
    query,
    Math.max(1, Math.min(MAX_PASSAGES, limit)),
  )) {
    const p = byId.get(hit.id);
    if (!p) continue;
    passages.push({
      id: p.id,
      file: p.file,
      heading: p.heading.join(" > "),
      ...placeOf(p),
      modified: p.modified.slice(0, 10),
      score: Math.round(hit.score * 1000) / 1000,
      text: p.text,
    });
  }
  const stale = staleness(index.manifest, ctx.workspace, ctx.ledgerRoot);
  return {
    ok: true,
    query,
    passages,
    ...(isStale(stale)
      ? { outOfDate: "The documents have changed since they were last read." }
      : {}),
  };
}
