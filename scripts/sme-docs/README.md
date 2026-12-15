# The Toolshop document set for the Domain SME tests

`TestRunApplication/toolshop/docs/` holds the documents the 3.3.0 end-to-end cases and the gold
file use. What each file is for, and what is planted in it, is in
`research/decisions/ADR-010-toolshop-document-set.md`.

The Markdown files and the API document are written by hand. The Word file and the two PDF files
are made by the scripts here, so that they can be made again:

```
python scripts/sme-docs/build_docx.py
node scripts/sme-docs/build_pdfs.cjs
```

`build_docx.py` needs `python-docx`. `build_pdfs.cjs` uses the Chromium that Playwright installs.
The files they write are committed; the tests do not run the scripts.

## The small PDF files of the tests

`build_fixtures.cjs` writes the six PDF files of `packages/core/test/fixtures/sme/`, one case
each (three pages of text, an outline with a table, scanned pages, short pages, a password):

```
node scripts/sme-docs/build_fixtures.cjs
```

Run it only to change a fixture: the tests expect the words and pages these files have now.
