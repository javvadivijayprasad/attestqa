/**
 * An API document (OpenAPI 3) as passages (3.3.0, ADR-010; R-08 to R-15).
 *
 * One passage for each operation and one for each named schema, so that a
 * question about "POST /users/login" finds that operation whole and not a
 * slice of YAML cut at 1,200 characters. Four things are decided here:
 *
 *  - What an API document is: a YAML or JSON file whose top level has an
 *    `openapi` key with a version 3. Any other YAML or JSON file is not a
 *    document at all and is passed over without a word, like a picture is.
 *  - A `$ref` inside the same file is replaced by what it points to. One to
 *    another file or to an address is kept as written; nothing is opened and
 *    nothing is fetched.
 *  - Values under `example` and `examples` are left out: they are sample data,
 *    often a password or a token, and a passage is shown to a model.
 *  - A passage's id is made from the method and path, or the schema's name,
 *    and not from the `operationId`, which a generator may rename.
 *
 * `yaml` is already a dependency of the package (the config file is YAML), and
 * JSON is read by the same parser.
 */
import { createHash } from "node:crypto";
import { isNode, LineCounter, parseDocument, stringify } from "yaml";
import { headingSlug, PASSAGE_CHARS, type Passage } from "./passages.js";

export const API_EXTENSIONS: readonly string[] = [".yaml", ".yml", ".json"];

export type ApiRead =
  /** Not an API document: not read, and not listed as left out. */
  | { kind: "none" }
  /** An API document this version does not read. */
  | { kind: "skip"; why: string }
  | { kind: "api"; passages: Passage[]; operations: number; schemas: number };

type Json = Record<string, unknown>;
const isMap = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Keys of a path item that are not operations. Every other key holding an object is one (R-10). */
const NOT_OPERATIONS = new Set([
  "summary",
  "description",
  "servers",
  "parameters",
  "$ref",
  "additionalOperations",
]);

/** The most values one passage is built from: a web of schemas naming each other stops growing here. */
const MAX_VALUES = 20_000;

/** True when the first bytes of a file too large to parse say it is an API document. */
export function looksLikeApi(head: string): boolean {
  return /(^|[\n{,])\s*["']?(openapi|swagger)["']?\s*:/.test(head);
}

/** Read one YAML or JSON file. It never throws and never opens another file. */
export function openapiDocument(file: string, text: string, modified: string): ApiRead {
  const counter = new LineCounter();
  let root: unknown;
  let doc: ReturnType<typeof parseDocument>;
  try {
    doc = parseDocument(text, { lineCounter: counter, prettyErrors: false });
    if (doc.errors.length > 0) return { kind: "none" };
    root = doc.toJS({ maxAliasCount: 100 });
  } catch {
    return { kind: "none" };
  }
  if (!isMap(root)) return { kind: "none" };
  const version = (v: unknown): string | undefined =>
    typeof v === "string" || typeof v === "number" ? String(v) : undefined;
  const openapi = version(root.openapi);
  if (openapi === undefined) {
    return /^2(\.|$)/.test(version(root.swagger) ?? "")
      ? { kind: "skip", why: "Swagger 2.0: convert it to OpenAPI 3" }
      : { kind: "none" };
  }
  if (!/^3(\.|$)/.test(openapi))
    return {
      kind: "skip",
      why: `OpenAPI ${openapi}, which this version does not read: it reads OpenAPI 3`,
    };

  const lines = (path: readonly string[]): [number, number] => {
    const node: unknown = doc.getIn(path, true);
    const range = isNode(node) ? node.range : undefined;
    if (!range) return [1, 1];
    const first = counter.linePos(range[0]).line;
    return [first, Math.max(first, counter.linePos(Math.max(range[0], range[1] - 1)).line)];
  };

  const passages: Passage[] = [];
  const seen = new Set<string>();
  const add = (name: string, shown: string, texts: string[], at: [number, number]): void => {
    for (const text of texts) {
      const hash = createHash("sha256").update(text).digest("hex");
      const id = `${file}#${headingSlug(name) || "top"}@${hash.slice(0, 8)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      passages.push({ id, file, heading: [shown], lines: at, modified, hash, text });
    }
  };

  let operations = 0;
  const paths = isMap(root.paths) ? root.paths : {};
  for (const [path, raw] of Object.entries(paths)) {
    const item = resolved(raw, root);
    if (!isMap(item)) continue;
    const found: Array<{ method: string; operation: Json; at: string[] }> = [];
    for (const [key, value] of Object.entries(item)) {
      if (NOT_OPERATIONS.has(key) || key.startsWith("x-") || !isMap(value)) continue;
      found.push({ method: key, operation: value, at: ["paths", path, key] });
    }
    if (isMap(item.additionalOperations))
      for (const [key, value] of Object.entries(item.additionalOperations))
        if (isMap(value))
          found.push({
            method: key,
            operation: value,
            at: ["paths", path, "additionalOperations", key],
          });
    for (const { method, operation, at } of found) {
      operations += 1;
      const name = `${method.toUpperCase()} ${path}`;
      const id = typeof operation.operationId === "string" ? operation.operationId : "";
      const shown = id ? `${name} (${id})` : name;
      const where = lines(at);
      add(
        name,
        shown,
        pieces(shown, operationParts(item, operation), "\n\n"),
        where[0] === 1 && where[1] === 1 ? lines(["paths", path]) : where,
      );
    }
  }

  const schemas =
    isMap(root.components) && isMap(root.components.schemas) ? root.components.schemas : {};
  for (const name of Object.keys(schemas)) {
    const pointer = `#/components/schemas/${name.replace(/~/g, "~0").replace(/\//g, "~1")}`;
    // The schema is being written out here, so a reference to itself stays as written.
    const schema = resolved(schemas[name], root, [pointer]);
    const shown = `schema ${name}`;
    add(
      shown,
      shown,
      pieces(shown, schemaParts(schema), "\n"),
      lines(["components", "schemas", name]),
    );
  }
  return { kind: "api", passages, operations, schemas: Object.keys(schemas).length };
}

/** What a `#/…` pointer names in the document, or undefined. */
function pointed(root: Json, ref: string): unknown {
  let at: unknown = root;
  for (const raw of ref.slice(2).split("/")) {
    let key = raw;
    try {
      key = decodeURIComponent(raw);
    } catch {
      // A stray % is part of the name.
    }
    key = key.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(at)) at = at[Number(key)];
    else if (isMap(at) && Object.prototype.hasOwnProperty.call(at, key)) at = at[key];
    else return undefined;
  }
  return at;
}

/**
 * A value with every `$ref` into the same file replaced by what it names, and
 * `example` and `examples` left out. A reference that is already being written
 * out (a schema that holds itself), one to another file or an address, and one
 * that names nothing are kept as written.
 */
function resolved(value: unknown, root: Json, open: readonly string[] = []): unknown {
  const budget = { left: MAX_VALUES };
  const walk = (node: unknown, opened: readonly string[], names: boolean): unknown => {
    budget.left -= 1;
    if (Array.isArray(node)) return node.map((n) => walk(n, opened, false));
    if (!isMap(node)) return node;
    const ref = node.$ref;
    // Under `properties` a key is a field's name, whatever it is called.
    if (!names && typeof ref === "string") {
      const rest: Json = {};
      for (const [k, v] of Object.entries(node))
        if (k !== "$ref" && k !== "example" && k !== "examples") rest[k] = walk(v, opened, false);
      const target =
        ref.startsWith("#/") && !opened.includes(ref) && budget.left > 0
          ? pointed(root, ref)
          : undefined;
      if (target === undefined) return { $ref: ref, ...rest };
      const inner = walk(target, [...opened, ref], false);
      // OpenAPI 3.1 allows a description beside a reference; it is the nearer one.
      return isMap(inner) && Object.keys(rest).length > 0 ? { ...inner, ...rest } : inner;
    }
    const out: Json = {};
    for (const [k, v] of Object.entries(node)) {
      if (!names && (k === "example" || k === "examples")) continue;
      out[k] = walk(v, opened, !names && (k === "properties" || k === "patternProperties"));
    }
    return out;
  };
  return walk(value, open, false);
}

const yamlOf = (value: unknown): string =>
  stringify(value, { lineWidth: 0, aliasDuplicateObjects: false }).trimEnd();

/** An operation as its parts: what it is for, its parameters, its request body, each response. */
function operationParts(item: Json, operation: Json): string[] {
  const parts: string[] = [];
  const said = [operation.summary, operation.description]
    .filter((s): s is string => typeof s === "string" && s.trim() !== "")
    .map((s) => s.trim());
  if (operation.deprecated === true) said.push("Deprecated.");
  if (said.length > 0) parts.push(said.join("\n"));

  // A parameter declared on the path belongs to each of its operations; the operation's own wins.
  const key = (p: unknown): string => (isMap(p) ? `${String(p.in)}:${String(p.name)}` : "");
  const own = Array.isArray(operation.parameters) ? operation.parameters : [];
  const shared = (Array.isArray(item.parameters) ? item.parameters : []).filter(
    (p) => !own.some((o) => key(o) !== "" && key(o) === key(p)),
  );
  const parameters = [...shared, ...own];
  if (parameters.length > 0) parts.push(`Parameters:\n${yamlOf(parameters)}`);
  if (operation.requestBody !== undefined)
    parts.push(`Request body:\n${yamlOf(operation.requestBody)}`);
  if (isMap(operation.responses))
    for (const [code, response] of Object.entries(operation.responses))
      parts.push(`Response ${code}:\n${yamlOf(response)}`);
  return parts;
}

/** A schema as its parts: each key of its own, and each property. */
function schemaParts(schema: unknown): string[] {
  if (!isMap(schema)) return [yamlOf(schema)];
  const parts: string[] = [];
  for (const [key, value] of Object.entries(schema)) {
    if (key !== "properties" || !isMap(value) || Object.keys(value).length === 0) {
      parts.push(yamlOf({ [key]: value }));
      continue;
    }
    Object.entries(value).forEach(([name, property], i) => {
      const text = yamlOf({ [name]: property }).replace(/^/gm, "  ");
      parts.push(i === 0 ? `properties:\n${text}` : text);
    });
  }
  return parts;
}

/**
 * The parts packed into texts no longer than a passage. Each text starts with
 * the operation's or schema's name (R-15); a part is cut only when it is
 * larger than a passage by itself, and then between lines.
 */
function pieces(name: string, parts: readonly string[], joiner: string): string[] {
  const more = `${name} (continued)`;
  const room = Math.max(200, PASSAGE_CHARS - more.length - 2);
  const out: string[] = [];
  let cur = name;
  let filled = false;
  for (const atom of parts.flatMap((p) => (p.length <= room ? [p] : byLines(p, room)))) {
    const gap = filled ? joiner : "\n\n";
    if (cur.length + gap.length + atom.length <= PASSAGE_CHARS) {
      cur = `${cur}${gap}${atom}`;
    } else {
      out.push(cur);
      cur = `${more}\n\n${atom}`;
    }
    filled = true;
  }
  out.push(cur);
  return out;
}

/** A text as blocks of whole lines no longer than `room`; a longer line is cut at a space. */
function byLines(text: string, room: number): string[] {
  const out: string[] = [];
  let cur = "";
  const push = (line: string): void => {
    if (cur !== "" && cur.length + 1 + line.length <= room) cur = `${cur}\n${line}`;
    else {
      if (cur !== "") out.push(cur);
      cur = line;
    }
  };
  for (const line of text.split("\n")) {
    let rest = line;
    while (rest.length > room) {
      const at = rest.lastIndexOf(" ", room);
      const end = at > 0 ? at : room;
      push(rest.slice(0, end).trimEnd());
      rest = rest.slice(end).trimStart();
    }
    push(rest);
  }
  if (cur !== "") out.push(cur);
  return out;
}
