import { expect, it } from "vitest";
import { DocsTools } from "../src/mcp/adapters/docs.js";
import { built, handIndex, part, passage, pdfModule } from "./sme/planned.js";

/**
 * The PDF reader is loaded only when a PDF is met (3.3.0, N-06).
 *
 * This file reads no PDF, and a test file has its own modules: so the reader
 * must still be unloaded at the end of each case here. Keep PDF fixtures out
 * of this file.
 */
part("pdf")("the PDF reader is not loaded when no PDF is read", () => {
  it("T-N-06a: an index build over a folder with no PDF does not load it", async () => {
    await built({ "rules.md": "# Rules\n\nPhone must be between 11 and 21 characters.\n" });
    expect((await pdfModule()).pdfReaderLoaded()).toBe(false);
  });

  it("T-N-06b: docs.search on an index that holds PDF passages does not load it", async () => {
    // The index as a build over a PDF leaves it: the passages are in it, and a
    // search reads the index, never the file.
    const b = handIndex([
      passage("docs/claims.pdf", [], "A claim that is accepted is paid within 30 days.", {
        page: [3, 3],
      }),
    ]);
    const found = await new DocsTools(b.root, b.ledgerRoot).call("docs", "search", {
      query: "claim accepted paid",
    });
    expect(found.ok).toBe(true);
    expect(JSON.stringify(found)).toContain("paid within 30 days");
    expect((await pdfModule()).pdfReaderLoaded()).toBe(false);
  });
});
