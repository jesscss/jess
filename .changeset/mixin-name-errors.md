---
"@jesscss/core": patch
"@jesscss/less-parser": patch
"@jesscss/diagnostics-core": patch
"jess": patch
---

A mixin, class or id name CSS doesn't have at the start of a statement, such as `.- { }`, `.1()` or `#1a { }`, gives an error at the name that says why. It was "Unexpected Less syntax". An at-rule Less doesn't know, such as `@foo { .1 { } }`, still passes through. The rest of the file is still checked in an editor.
