---
'@jesscss/compiler': patch
---

Security: the `styles.config` of an installed package no longer runs when the package is reached through a link, by a name in another case, or as the file to compile. On Windows, none runs from a network share that a stylesheet names.
