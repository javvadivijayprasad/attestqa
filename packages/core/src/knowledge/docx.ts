/**
 * The text of a Word document (.docx), as Markdown the passage cutter reads:
 * a heading paragraph becomes a `#` line, a table row one line of cells.
 *
 * A .docx is a zip holding `word/document.xml`. Both are read here with
 * nothing but `node:zlib`, synchronously, like every other document: the index
 * build calls no service and loads no parser. What is not read: text boxes,
 * headers and footers, footnotes, comments, tracked deletions' markup (their
 * text stays), and anything in a picture.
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

/** The document as Markdown text, or `{ problem }` when it cannot be read. */
export function docxText(file: Buffer): { text: string } | { problem: string } {
  const part = zipEntry(file, "word/document.xml");
  if (typeof part === "string")
    return { problem: `not a Word document that can be read (${part})` };
  const xml = part.toString("utf8");
  const lines: string[] = [];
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
      continue;
    }
    const text = paragraphText(block);
    if (!text) continue;
    const level = headingLevel(block);
    if (level > 0) lines.push("", `${"#".repeat(level)} ${text.replace(/\n/g, " ")}`, "");
    // A body line that begins with # is text, not a heading of the document.
    else lines.push(text.replace(/^(\s*)#/gm, "$1\\#"), "");
  }
  return {
    text:
      lines
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim() + "\n",
  };
}
