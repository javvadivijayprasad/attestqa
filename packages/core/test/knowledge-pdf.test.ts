import { expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { MAX_DOCX_BYTES } from "../src/knowledge/build.js";
import { docxOf } from "./docx-fixture.js";
import { built, fixture, part, textOf } from "./sme/planned.js";

/**
 * Reading PDF (3.3.0, R-02 to R-07, R-17). N-06 is in `knowledge-pdf-lazy.test.ts`.
 *
 * The files are in `test/fixtures/sme/`, made by `scripts/sme-docs/build_fixtures.cjs`.
 * Their words are made up: each page holds one word that is nowhere else, so
 * a test can say which page a passage came from.
 */
part("pdf")("a PDF is read from its text layer", () => {
  it("T-R-02a: the text of all three pages is in the passages", async () => {
    const b = await built({ "claims.pdf": fixture("text.pdf") });
    const text = textOf(b);
    for (const word of ["FIRSTPAGEWORD", "SECONDPAGEWORD", "THIRDPAGEWORD"])
      expect(text).toContain(word);
    expect(b.files.find((f) => f.file === "docs/claims.pdf")?.kind).toBe("pdf");
  });

  it("T-R-02b: the words of a picture are in no passage", async () => {
    const b = await built({ "claims.pdf": fixture("text.pdf") });
    expect(textOf(b)).not.toContain("PICTUREONLYWORD");
  });

  it("T-R-03a: a rule on page 2 has page 2 and no line range", async () => {
    const b = await built({ "claims.pdf": fixture("text.pdf") });
    const rule = b.passages.find((p) => p.text.includes("within 14 days of the accident"));
    expect(rule?.page?.[0]).toBe(2);
    expect(rule?.lines).toBeUndefined();
  });

  it("T-R-03b: a paragraph that runs from page 2 to page 3 has both pages", async () => {
    const b = await built({ "claims.pdf": fixture("text.pdf") });
    const start = b.passages.find((p) => p.text.includes("SPILLSTART"));
    const end = b.passages.find((p) => p.text.includes("SPILLEND"));
    expect(start?.page?.[0]).toBe(2);
    expect(end?.page?.[1]).toBe(3);
    // One of the pieces of that paragraph crosses the page.
    expect(b.passages.some((p) => p.page?.[0] === 2 && p.page?.[1] === 3)).toBe(true);
  });

  it("T-R-04a: the PDF's outline gives the heading path", async () => {
    const b = await built({ "pricing.pdf": fixture("outline.pdf") });
    const p = b.passages.find((x) => x.text.includes("surcharge of 15 percent"));
    expect(p?.heading).toEqual(["3 Pricing", "3.2 Surcharges"]);
    expect(p?.id.startsWith("docs/pricing.pdf#3-2-surcharges@")).toBe(true);
  });

  it("T-R-04b: a PDF with no outline has passages with a page and no heading", async () => {
    const b = await built({ "claims.pdf": fixture("text.pdf") });
    expect(b.passages.length).toBeGreaterThan(0);
    for (const p of b.passages) {
      expect(p.heading).toEqual([]);
      expect(p.page).toBeDefined();
    }
  });
});

part("pdf")("pages with no text, and files that cannot be read", () => {
  it("T-R-05a: scanned pages are left out by number, the other pages are read", async () => {
    const b = await built({ "acceptance.pdf": fixture("scans.pdf") });
    const text = textOf(b);
    expect(text).toContain("SCANFIRSTPAGE");
    expect(text).toContain("SCANLASTPAGE");
    expect(text).not.toContain("SCANNEDWORD");
    expect(b.passages.find((p) => p.text.includes("SCANLASTPAGE"))?.page?.[0]).toBe(4);
    const left = b.skipped.find((s) => s.file === "docs/acceptance.pdf");
    expect(left?.why).toContain("pages 2 to 3 have no text");
    // Left out in part: the file is still among those read.
    expect(b.files.some((f) => f.file === "docs/acceptance.pdf")).toBe(true);
  });

  it("T-R-05b: a page of 19 characters is not read, one of 20 is", async () => {
    const b = await built({ "short.pdf": fixture("short-pages.pdf") });
    const text = textOf(b);
    expect(text).not.toContain("NINETEEN");
    expect(text).toContain("TWENTYCH chars here!");
    expect(b.skipped.find((s) => s.file === "docs/short.pdf")?.why).toContain("page 1 has no text");
  });

  it("T-R-05c: a PDF that is all scans gives no passage and does not stop the build", async () => {
    const b = await built({
      "scan.pdf": fixture("all-scans.pdf"),
      "rules.md": "# Rules\n\nOne rule.\n",
    });
    expect(b.passages.every((p) => p.file === "docs/rules.md")).toBe(true);
    expect(b.files.some((f) => f.file === "docs/scan.pdf")).toBe(false);
    expect(b.skipped.find((s) => s.file === "docs/scan.pdf")?.why).toContain("no text");
  });

  it("T-R-06a: a PDF that needs a password is left out, and the file beside it is read", async () => {
    const b = await built({
      "locked.pdf": fixture("password.pdf"),
      "rules.md": "# Rules\n\nOne rule.\n",
    });
    expect(b.skipped.find((s) => s.file === "docs/locked.pdf")?.why).toContain("password");
    expect(b.passages.map((p) => p.file)).toEqual(["docs/rules.md"]);
  });

  it("T-R-06b: a .pdf of random bytes is left out as not readable, and nothing is thrown", async () => {
    const b = await built({ "noise.pdf": randomBytes(4000), "rules.md": "# Rules\n\nOne rule.\n" });
    expect(b.skipped.find((s) => s.file === "docs/noise.pdf")?.why).toContain("cannot be read");
    expect(b.passages.map((p) => p.file)).toEqual(["docs/rules.md"]);
  });

  it("T-R-17a: a PDF over the size limit is left out with the limit named", async () => {
    // The limit of a binary file in 3.2.0 is the Word file's.
    const big = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(MAX_DOCX_BYTES + 1, 0x20)]);
    const b = await built({ "big.pdf": big, "rules.md": "# Rules\n\nOne rule.\n" });
    const why = b.skipped.find((s) => s.file === "docs/big.pdf")?.why ?? "";
    expect(why).toMatch(/larger than|over the limit/);
    expect(why).toContain("30");
  });
});

part("pdf")("a table is kept together", () => {
  it("T-R-07a: a PDF table of 6 rows that fits is one passage with its header", async () => {
    const b = await built({ "pricing.pdf": fixture("outline.pdf") });
    const table = b.passages.filter((p) => p.text.includes("Group A"));
    expect(table).toHaveLength(1);
    const text = table[0]?.text ?? "";
    expect(text).toContain("Car group");
    expect(text).toContain("Base price a year");
    for (const g of ["A", "B", "C", "D", "E", "F"]) expect(text).toContain(`Group ${g}`);
    expect(text).toContain("690 euro");
  });

  it("T-R-07b: a Word table of 80 rows is cut between rows, each piece starting with the header row", async () => {
    const rows = Array.from(
      { length: 80 },
      (_, i) => `Field number ${i + 1} | at most ${i + 10} characters, and it is required`,
    );
    const b = await built({
      "fields.docx": docxOf(["# Fields", "## The table", "Field | Rule", ...rows]),
    });
    const pieces = b.passages.filter((p) => p.text.includes("Field number"));
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) {
      expect(p.text.split("\n")[0]).toBe("| Field | Rule |");
      // Cut between rows: every line is a whole row.
      for (const line of p.text.split("\n").filter(Boolean)) expect(line).toMatch(/^\|.*\|$/);
    }
    const all = pieces.map((p) => p.text).join("\n");
    for (const n of [1, 40, 80]) expect(all).toContain(`| Field number ${n} |`);
  });
});

/** A one-page PDF written by hand: each line 14 points under the one before. */
const pdfOf = (lines: string[]): Buffer => {
  const stream = `BT /F1 12 Tf 14 TL 56 750 Td ${lines.map((l) => `(${l}) Tj T*`).join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  return Buffer.from(
    `${out}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
    "latin1",
  );
};

part("pdf")("a list in a PDF", () => {
  it("each step starts its own line, and a wrapped step stays one line", async () => {
    const b = await built({
      "steps.pdf": pdfOf([
        "Do this in order:",
        "1. Open the registration page.",
        "2. Enter the first name and the last name, then",
        "the date of birth.",
        "3. Choose Register.",
      ]),
    });
    expect(textOf(b).split("\n")).toEqual([
      "Do this in order:",
      "1. Open the registration page.",
      "2. Enter the first name and the last name, then the date of birth.",
      "3. Choose Register.",
    ]);
  });
});
