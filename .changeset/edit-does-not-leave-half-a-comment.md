---
"attestqa": patch
---

An edit that replaces the first half of a comment line with code is not written. The generator leaves long `// TODO: … . Add a locator field to the POM, or …` lines; an edit that replaced only the start of one left the rest behind as code and the spec stopped compiling. The file tool now refuses that edit, writes nothing, and shows the rest of the line so the next edit takes the whole of it.
