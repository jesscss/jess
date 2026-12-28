---
"@jesscss/core": patch
---

Comments between `@import`s stay where they are written in nested output. A file of only imports lost every comment after the first import, and with a rule ahead of the imports all of them printed above the imported files.
