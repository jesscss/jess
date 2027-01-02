---
'@jesscss/core': patch
'@jesscss/less-parser': patch
---

`color: #ab123` is reported as a color with the wrong number of digits, and `calc(1px +2px)` as a missing space, at the text that is wrong.
