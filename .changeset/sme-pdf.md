---
"attestqa": minor
---

A PDF among a project's documents is now read. Its text is taken from the file's text layer; each passage carries its page, the PDF's own bookmarks give the headings, and a table is kept together. A scanned page is a picture and is not read: the pages left out are listed by number, and a PDF that needs a password or cannot be parsed is listed as left out with the reason. The reader (`unpdf`) is loaded only when a PDF is met. A table in a Word file that is too long for one passage now starts each piece with its header row.
