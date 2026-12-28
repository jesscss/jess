---
"@jesscss/core": patch
"@jesscss/jess-parser": patch
---

Comments between `@import`s stay where they are written in nested output. A file of only imports lost every comment after the first import, and with a rule ahead of the imports all of them printed above the imported files. A comment after an unquoted `url(https://…)` is no longer dropped, and `.jess` keeps the comment at the end of a file. A `/* … */` inside a `//` line is not printed.
