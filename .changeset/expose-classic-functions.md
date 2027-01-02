---
'@jesscss/plugin-less': patch
'@jesscss/core': patch
---

An exposed variable works in every Less function of a file that does not import `#less`. `lightness(@brand)`, `extract(@sizes, 1)` and the others with no CSS form were an error there, where `@less.lightness(@brand)` worked.
