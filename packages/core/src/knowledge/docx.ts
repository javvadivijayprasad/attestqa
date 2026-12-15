/**
 * The text of a Word document (.docx), as Markdown the passage cutter reads:
 * a heading paragraph becomes a `#` line, a table row one line of cells.
 *
 * A .docx is a zip holding `word/document.xml`. Both are read here with
 * nothing but `node:zlib`, synchronously, like every other document: the index
 * build calls no service and loads no parser. What is not read: text boxes,
 * headers and footers, footnotes, comments, tracked deletions' markup (their
 * text stays), and anything in a picture.
 *
 * A paragraph of a numbered list starts with its number ("1.", "2."), as a
 * Markdown list does (3.3.0, R-22). Word keeps no number in the paragraph: it
 * keeps which list the paragraph is in, on the paragraph or on its style, and
 * counts when it shows the page. The count is made here, so that "step 4" in
 * an answer is the fourth step of the document. Each list and each level
 * counts from 1; letters and Roman numerals are written as numbers; a bullet
 * list gets none. A numbered heading is left as it is, because a heading's
 * words are part of every passage id under it.
 */
import { inflateRawSync } from "node:zlib";

/** The most one part of the file may hold once unpacked. */
const MAX_PART_BYTES = 40_000_000;

/** One file out of a zip, or a sentence saying why not. */
export function zipEntry(zip: Buffer, name: string): Buffer | string {
  // The end-of-central-directory record is at the end, before an optional comment.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--)
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) return "not a zip file";
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  if (count === 0xffff || at === 0xffffffff) return "a zip64 file, which is not read";
  for (let n = 0; n < count; n++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) return "a damaged zip file";
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const entry = zip.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (entry !== name) continue;
    if (size > MAX_PART_BYTES) return "too large once unpacked";
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50)
      return "a damaged zip file";
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + packed);
    if (method === 0) return data;
    if (method !== 8) return "packed in a way that is not read";
    try {
      return inflateRawSync(data, { maxOutputLength: MAX_PART_BYTES });
    } catch {
      return "a damaged zip file";
    }
  }
  return `no ${name} in it`;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, e: string) => {
    if (e.startsWith("#x")) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith("#")) return String.fromCodePoint(parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? whole;
  });

/** The text of one paragraph's XML: its runs, tabs and line breaks. */
function paragraphText(xml: string): string {
  let out = "";
  for (const m of xml.matchAll(
    /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br(?:\s[^>]*)?\/>/g,
  )) {
    if (m[1] !== undefined) out += decode(m[1]);
    else if (m[0].startsWith("<w:tab")) out += " ";
    else out += "\n";
  }
  return out.replace(/[ \t]+/g, " ").trim();
}

/** 1 to 6 for a heading paragraph ("Heading 2", "Title"), else 0. */
function headingLevel(xml: string): number {
  const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(xml)?.[1] ?? "";
  if (/^title$/i.test(style)) return 1;
  const n = /^heading\s*([1-9])$/i.exec(style)?.[1];
  if (n) return Math.min(6, Number(n));
  const outline = /<w:outlineLvl\s+w:val="(\d)"/.exec(xml)?.[1];
  return outline !== undefined ? Math.min(6, Number(outline) + 1) : 0;
}

interface ListPlace {
  /** Which list (`w:numId`); "0" is Word's way of saying none. */
  num?: string;
  level?: number;
}

/** The list a paragraph or a style is put in by its own `w:numPr`. */
function listPlace(xml: string): ListPlace {
  const pr = /<w:numPr>([\s\S]*?)<\/w:numPr>/.exec(
    xml.replace(/<w:pPrChange[\s\S]*?<\/w:pPrChange>/g, ""),
  )?.[1];
  if (pr === undefined) return {};
  const num = /<w:numId\s+w:val="(\d+)"/.exec(pr)?.[1];
  const level = /<w:ilvl\s+w:val="(\d+)"/.exec(pr)?.[1];
  return {
    ...(num !== undefined ? { num } : {}),
    ...(level !== undefined ? { level: Number(level) } : {}),
  };
}

/** `word/styles.xml`: for each style, the list it puts its paragraphs in and the style it is based on. */
function styleLists(file: Buffer): Map<string, ListPlace & { basedOn?: string }> {
  const out = new Map<string, ListPlace & { basedOn?: string }>();
  const part = zipEntry(file, "word/styles.xml");
  if (typeof part === "string") return out;
  for (const m of part
    .toString("utf8")
    .matchAll(/<w:style\s[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const basedOn = /<w:basedOn\s+w:val="([^"]+)"/.exec(m[2] ?? "")?.[1];
    out.set(m[1] as string, {
      ...listPlace(m[2] ?? ""),
      ...(basedOn !== undefined ? { basedOn } : {}),
    });
  }
  return out;
}

/** `word/numbering.xml`: for each list, how each of its levels is shown ("decimal", "bullet", …). */
function listFormats(file: Buffer): Map<string, Map<number, string>> {
  const out = new Map<string, Map<number, string>>();
  const part = zipEntry(file, "word/numbering.xml");
  if (typeof part === "string") return out;
  const xml = part.toString("utf8");
  const abstract = new Map<string, Map<number, string>>();
  for (const a of xml.matchAll(
    /<w:abstractNum\s[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g,
  )) {
    const levels = new Map<number, string>();
    for (const l of (a[2] ?? "").matchAll(
      /<w:lvl\s[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g,
    )) {
      const format = /<w:numFmt\s+w:val="([^"]+)"/.exec(l[2] ?? "")?.[1];
      if (format !== undefined) levels.set(Number(l[1]), format);
    }
    abstract.set(a[1] as string, levels);
  }
  for (const n of xml.matchAll(/<w:num\s[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    const of = /<w:abstractNumId\s+w:val="(\d+)"/.exec(n[2] ?? "")?.[1];
    const levels = of !== undefined ? abstract.get(of) : undefined;
    if (levels) out.set(n[1] as string, levels);
  }
  return out;
}

/** The document as Markdown text, or `{ problem }` when it cannot be read. */
export function docxText(file: Buffer): { text: string } | { problem: string } {
  const part = zipEntry(file, "word/document.xml");
  if (typeof part === "string")
    return { problem: `not a Word document that can be read (${part})` };
  const xml = part.toString("utf8");
  const lines: string[] = [];
  const formats = listFormats(file);
  const styles =
    formats.size > 0 ? styleLists(file) : new Map<string, ListPlace & { basedOn?: string }>();
  /** How far each numbered list has counted, level by level. */
  const counts = new Map<string, number[]>();
  /** "1. " for a paragraph of a numbered list, indented by its level; "" for any other. */
  const numberOf = (xml: string): string => {
    if (formats.size === 0) return "";
    const pPr = /<w:pPr>[\s\S]*?<\/w:pPr>/.exec(xml)?.[0] ?? "";
    let place = listPlace(pPr);
    let style = /<w:pStyle\s+w:val="([^"]+)"/.exec(pPr)?.[1];
    for (let hop = 0; hop < 10 && style !== undefined; hop++) {
      const s = styles.get(style);
      if (!s) break;
      place = {
        ...(s.num !== undefined ? { num: s.num } : {}),
        ...(s.level !== undefined ? { level: s.level } : {}),
        ...place,
      };
      style = s.basedOn;
    }
    if (place.num === undefined || place.num === "0") return "";
    const level = place.level ?? 0;
    const format = formats.get(place.num)?.get(level);
    if (format === undefined || format === "bullet" || format === "none") return "";
    const count = counts.get(place.num) ?? [];
    count[level] = (count[level] ?? 0) + 1;
    count.length = level + 1;
    counts.set(place.num, count);
    return `${"   ".repeat(level)}${count[level]}. `;
  };
  let inList = false;
  const blocks = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p(?:\s(?:[^>]*[^/>])?)?>[\s\S]*?<\/w:p>/g;
  for (const b of xml.matchAll(blocks)) {
    const block = b[0];
    if (block.startsWith("<w:tbl>")) {
      for (const row of block.matchAll(/<w:tr(?:\s[^>]*)?>[\s\S]*?<\/w:tr>/g)) {
        const cells = [...row[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map((c) =>
          [...c[0].matchAll(/<w:p(?:\s(?:[^>]*[^/>])?)?>[\s\S]*?<\/w:p>/g)]
            .map((p) => paragraphText(p[0]))
            .filter(Boolean)
            .join(" ")
            .replace(/\n/g, " "),
        );
        if (cells.some(Boolean)) lines.push(`| ${cells.join(" | ")} |`);
      }
      lines.push("");
      inList = false;
      continue;
    }
    const text = paragraphText(block);
    if (!text) continue;
    const level = headingLevel(block);
    if (level > 0) {
      lines.push("", `${"#".repeat(level)} ${text.replace(/\n/g, " ")}`, "");
      inList = false;
      continue;
    }
    // A body line that begins with # is text, not a heading of the document.
    const body = text.replace(/^(\s*)#/gm, "$1\\#");
    const number = numberOf(block);
    if (number === "") {
      lines.push(body, "");
      inList = false;
      continue;
    }
    // The steps of one list are consecutive lines, so they are cut as one paragraph.
    if (inList) lines.pop();
    lines.push(`${number}${body.replace(/\n/g, " ")}`, "");
    inList = true;
  }
  return {
    text:
      lines
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim() + "\n",
  };
}
