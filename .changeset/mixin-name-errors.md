---
'@jesscss/less-parser': patch
'@jesscss/core': patch
---

A Less mixin, class or id name that CSS doesn't have, such as `.- { }` or `.1()`, now gives an error at the name that says why, not "Unexpected Less syntax". The rest of the file is still checked in an editor.
