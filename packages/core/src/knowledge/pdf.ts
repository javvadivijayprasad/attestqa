/**
 * A PDF as passages (3.3.0, ADR-010; R-02 to R-07).
 *
 * The text is taken from the file's text layer and from nowhere else: a
 * picture is not turned into text, so a scanned page gives nothing and is
 * said to have been left out. What this file decides:
 *
 *  - A passage carries the page it starts on and the page it ends on, not a
 *    line range: a PDF has no lines a person can count.
 *  - The headings are the file's own outline (its bookmarks). A PDF without
 *    one has passages with a page and no heading; headings are not guessed
 *    from the size of the type.
 *  - A page with fewer than `MIN_PAGE_CHARS` characters is not read.
 *  - Words on one line that stand far apart are the cells of a table row. The
 *    rows of a table are kept together, and a table too long for one passage
 *    is cut between rows with its first row at the top of each piece.
 *
 * What is not read: pictures, form fields, comments, and attached files. Text
 * set in two columns is read line by line across both; that is a known limit.
 *
 * The reader (`unpdf`, Mozilla's PDF.js packed for Node) is loaded the first
 * time a PDF is met and never before (N-06): a project without a PDF, and a
 * run that only searches an index, pay nothing for it.
 */
import { createHash } from "node:crypto";
import { passageId, PASSAGE_CHARS, type Passage } from "./passages.js";

/** A page with less text than this is a picture, a blank page or a stamp. */
export const MIN_PAGE_CHARS = 20;

let loaded = false;
/** True once the PDF reader has been loaded into this process. */
export const pdfReaderLoaded = (): boolean => loaded;

export type PdfRead =
  | {
      ok: true;
      passages: Passage[];
      characters: number;
      /** Pages that were not read, as a sentence: "pages 2 to 3 have no text". */
      note?: string;
    }
  | { ok: false; problem: string };

interface Item {
  str: string;
  transform: number[];
  width: number;
  height: number;
}
interface OutlineNode {
  title: string;
  dest: string | unknown[] | null;
  items?: OutlineNode[];
}
interface Pdf {
  numPages: number;
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }>;
  getOutline(): Promise<OutlineNode[] | null>;
  getDestination(name: string): Promise<unknown[] | null>;
  getPageIndex(ref: unknown): Promise<number>;
  destroy(): Promise<void>;
}

interface Line {
  page: number;
  y: number;
  h: number;
  text: string;
  row: boolean;
  /** The words alone, for counting what a page holds. */
  chars: number;
}
interface Para {
  table: boolean;
  page: number;
  y: number;
  h: number;
  lines: Line[];
}
interface Mark {
  path: string[];
  title: string;
  page: number;
  y: number;
}
interface Unit {
  first: number;
  last: number;
  text: string;
}

/** Read one PDF. It never throws: a file that cannot be read gives its reason. */
export async function pdfPassages(file: string, bytes: Buffer, modified: string): Promise<PdfRead> {
  let pdf: Pdf | undefined;
  try {
    const { getDocumentProxy } = await import("unpdf");
    loaded = true;
    pdf = (await getDocumentProxy(new Uint8Array(bytes), {
      verbosity: 0,
      useSystemFonts: false,
      disableFontFace: true,
    })) as unknown as Pdf;

    const paras: Para[] = [];
    const empty: number[] = [];
    let characters = 0;
    let lastRead = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      const lines = linesOf(content.items as Item[], n);
      const chars = lines.reduce((a, l) => a + l.chars, 0) + Math.max(0, lines.length - 1);
      if (chars < MIN_PAGE_CHARS) {
        empty.push(n);
        continue;
      }
      characters += chars;
      addParagraphs(paras, lines, lastRead === n - 1);
      lastRead = n;
    }
    if (paras.length === 0)
      return {
        ok: false,
        problem:
          "a PDF with no text in it: its pages are pictures (a scan) or empty, and a picture is not read",
      };

    const marks = await outlineOf(pdf);
    const passages = cut(file, modified, paras, marks);
    return {
      ok: true,
      passages,
      characters,
      ...(empty.length > 0 ? { note: emptyPages(empty) } : {}),
    };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name ?? "";
    return {
      ok: false,
      problem:
        name === "PasswordException"
          ? "a PDF that needs a password: save a copy without one"
          : "a PDF that cannot be read (damaged, or not a PDF)",
    };
  } finally {
    try {
      await pdf?.destroy();
    } catch {
      // Nothing is held open that matters.
    }
  }
}

/** "page 1 has no text", "pages 2 to 3 and 7 have no text". */
function emptyPages(pages: readonly number[]): string {
  const runs: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const first = pages[i] as number;
    let last = first;
    while (pages[i + 1] === last + 1) last = pages[++i] as number;
    runs.push(first === last ? `${first}` : `${first} to ${last}`);
  }
  const list =
    runs.length === 1 ? runs[0] : `${runs.slice(0, -1).join(", ")} and ${runs[runs.length - 1]}`;
  return pages.length === 1
    ? `page ${list} has no text (a picture is not read)`
    : `pages ${list} have no text (a picture is not read)`;
}

/** The text items of a page as its lines, top to bottom as the file gives them. */
function linesOf(items: readonly Item[], page: number): Line[] {
  const out: Line[] = [];
  let cur:
    | { y: number; h: number; parts: Array<{ x: number; end: number; str: string; gap: boolean }> }
    | undefined;
  let space = false;
  const close = (): void => {
    if (!cur || cur.parts.length === 0) return;
    const h = cur.h || 10;
    const cells: string[] = [];
    let cell = "";
    let end = 0;
    for (const p of cur.parts) {
      const gap = p.x - end;
      if (cell !== "" && gap > 1.5 * h) {
        cells.push(cell.trim());
        cell = p.str;
      } else {
        const joined = /\s$/.test(cell) || /^\s/.test(p.str) || cell === "";
        cell += (!joined && (p.gap || gap > 0.1 * h) ? " " : "") + p.str;
      }
      end = p.end;
    }
    cells.push(cell.trim());
    const kept = cells.map((c) => c.replace(/\s+/g, " ")).filter((c) => c !== "");
    if (kept.length === 0) return;
    const row = kept.length > 1;
    out.push({
      page,
      y: cur.y,
      h,
      row,
      text: row ? `| ${kept.join(" | ")} |` : (kept[0] as string),
      chars: kept.join(" ").length,
    });
  };
  for (const it of items) {
    if (typeof it.str !== "string" || !Array.isArray(it.transform)) continue;
    if (it.str.trim() === "") {
      space = it.str !== "" || space;
      continue;
    }
    const x = it.transform[4] ?? 0;
    const y = it.transform[5] ?? 0;
    const h = it.height || Math.abs(it.transform[3] ?? 0);
    if (!cur || Math.abs(y - cur.y) > Math.max(2, 0.5 * (cur.h || h))) {
      close();
      cur = { y, h, parts: [] };
      space = false;
    }
    cur.parts.push({ x, end: x + (it.width || 0), str: it.str, gap: space });
    cur.h = Math.max(cur.h, h);
    space = false;
  }
  close();
  return out;
}

/** A sentence that has ended: what follows on the next page is a new paragraph. */
const ENDED = /[.!?:;]["”’)\]]?$/;

/** One page's lines added to the paragraphs; a paragraph cut by the page end is joined again. */
function addParagraphs(paras: Para[], lines: readonly Line[], follows: boolean): void {
  let prev: Line | undefined;
  for (const line of lines) {
    const cur = paras[paras.length - 1];
    let joins = false;
    if (cur && cur.table === line.row) {
      if (prev === undefined) {
        // The first line of a page: it goes on from the page before when the
        // sentence there has not ended. A table starts again on each page.
        const last = cur.lines[cur.lines.length - 1] as Line;
        joins = follows && !line.row && Math.abs(last.h - line.h) <= 1 && !ENDED.test(last.text);
      } else if (line.row) joins = true;
      else {
        const gap = prev.y - line.y;
        joins = gap > 0 && gap <= 1.8 * Math.min(prev.h, line.h) && Math.abs(prev.h - line.h) <= 1;
      }
    }
    if (joins && cur) cur.lines.push(line);
    else paras.push({ table: line.row, page: line.page, y: line.y, h: line.h, lines: [line] });
    prev = line;
  }
}

/** The outline as marks in reading order, each with the titles above it. */
async function outlineOf(pdf: Pdf): Promise<Mark[]> {
  const marks: Mark[] = [];
  let nodes: OutlineNode[] | null = null;
  try {
    nodes = await pdf.getOutline();
  } catch {
    return [];
  }
  const walk = async (items: readonly OutlineNode[], above: readonly string[]): Promise<void> => {
    for (const node of items) {
      const title = String(node.title ?? "")
        .replace(/\s+/g, " ")
        .trim();
      const path = title ? [...above, title] : [...above];
      try {
        const dest =
          typeof node.dest === "string" ? await pdf.getDestination(node.dest) : node.dest;
        if (title && Array.isArray(dest) && dest[0] !== undefined && dest[0] !== null) {
          const index = typeof dest[0] === "number" ? dest[0] : await pdf.getPageIndex(dest[0]);
          const kind = (dest[1] as { name?: string } | undefined)?.name;
          const top =
            kind === "XYZ" ? dest[3] : kind === "FitH" || kind === "FitBH" ? dest[2] : null;
          marks.push({
            path,
            title,
            page: index + 1,
            y: typeof top === "number" ? top : Number.POSITIVE_INFINITY,
          });
        }
      } catch {
        // A bookmark that leads nowhere names no place in the text.
      }
      if (Array.isArray(node.items) && path.length < 6) await walk(node.items, path);
    }
  };
  await walk(nodes ?? [], []);
  // Stable: bookmarks at the same place keep the file's order.
  return marks
    .map((m, i) => ({ m, i }))
    .sort((a, b) => a.m.page - b.m.page || b.m.y - a.m.y || a.i - b.i)
    .map((x) => x.m);
}

const same = (a: string, b: string): boolean =>
  a.replace(/\s+/g, "").toLowerCase() === b.replace(/\s+/g, "").toLowerCase();

/** The paragraphs as passages: grouped under their heading, packed to the size limit. */
function cut(
  file: string,
  modified: string,
  paras: readonly Para[],
  marks: readonly Mark[],
): Passage[] {
  const out: Passage[] = [];
  const seen = new Set<string>();
  let heading: string[] = [];
  let units: Unit[] = [];
  const close = (): void => {
    for (const chunk of pack(units)) {
      const hash = createHash("sha256").update(chunk.text).digest("hex");
      const id = passageId(file, heading, hash);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        file,
        heading,
        page: [chunk.first, chunk.last],
        modified,
        hash,
        text: chunk.text,
      });
    }
    units = [];
  };
  let at = -1;
  for (const para of paras) {
    // The last bookmark at or above where the paragraph starts.
    while (at + 1 < marks.length) {
      const next = marks[at + 1] as Mark;
      if (next.page < para.page || (next.page === para.page && next.y >= para.y - 2)) at += 1;
      else break;
    }
    const mark = at >= 0 ? marks[at] : undefined;
    const path = mark ? mark.path : [];
    if (path.join("\u0000") !== heading.join("\u0000")) {
      close();
      heading = path;
    }
    // The heading's own line is the heading, not text under it.
    if (mark && !para.table && same(para.lines.map((l) => l.text).join(" "), mark.title)) continue;
    units.push(...unitsOf(para));
  }
  close();
  return out;
}

/** "1. ", "12) " or a bullet at the start of a line. */
const LIST_ITEM = /^(?:\d{1,3}[.)]|[\u2022\u25cf\u25aa\u2013*-])\s/;

/** One paragraph or table as units no longer than a passage, each with its pages. */
function unitsOf(para: Para): Unit[] {
  const of = (lines: readonly Line[], joiner: string, head?: Line): Unit => ({
    first: (lines[0] as Line).page,
    last: (lines[lines.length - 1] as Line).page,
    text: [...(head ? [head] : []), ...lines]
      .map((l) => l.text)
      // A wrapped line goes on with the sentence; an item of a list starts its own line.
      .reduce((all, t) => `${all}${LIST_ITEM.test(t) ? "\n" : joiner}${t}`),
  });
  const joiner = para.table ? "\n" : " ";
  const whole = of(para.lines, joiner);
  if (whole.text.length <= PASSAGE_CHARS) return [whole];

  // A table is cut between rows and each piece starts with the first row (R-07).
  const head = para.table ? para.lines[0] : undefined;
  const body = head ? para.lines.slice(1) : para.lines.flatMap(short);
  const out: Unit[] = [];
  let cur: Line[] = [];
  let size = head ? head.text.length : 0;
  for (const line of body) {
    const more = line.text.length + (cur.length > 0 || head ? joiner.length : 0);
    if (cur.length > 0 && size + more > PASSAGE_CHARS) {
      out.push(of(cur, joiner, head));
      cur = [];
      size = head ? head.text.length : 0;
    }
    cur.push(line);
    size += line.text.length + (cur.length > 1 || head ? joiner.length : 0);
  }
  if (cur.length > 0) out.push(of(cur, joiner, head));
  return out;
}

/** A line longer than a passage, cut at spaces. */
function short(line: Line): Line[] {
  if (line.text.length <= PASSAGE_CHARS) return [line];
  const out: Line[] = [];
  let rest = line.text;
  while (rest.length > PASSAGE_CHARS) {
    const at = rest.lastIndexOf(" ", PASSAGE_CHARS);
    const end = at > 0 ? at : PASSAGE_CHARS;
    out.push({ ...line, text: rest.slice(0, end).trimEnd() });
    rest = rest.slice(end).trimStart();
  }
  if (rest.length > 0) out.push({ ...line, text: rest });
  return out;
}

/**
 * Consecutive units joined while they fit, a blank line between paragraphs. A
 * paragraph that starts on a new page starts a new passage, so the page a
 * passage carries is the page its first words are on; only a paragraph that
 * runs over the page end makes a passage of two pages.
 */
function pack(units: readonly Unit[]): Unit[] {
  const out: Unit[] = [];
  let cur: Unit | undefined;
  for (const u of units) {
    if (cur && cur.last === u.first && cur.text.length + 2 + u.text.length <= PASSAGE_CHARS) {
      cur = { first: cur.first, last: u.last, text: `${cur.text}\n\n${u.text}` };
    } else {
      if (cur) out.push(cur);
      cur = u;
    }
  }
  if (cur) out.push(cur);
  return out;
}
