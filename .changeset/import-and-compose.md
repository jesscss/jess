---
"@jesscss/core": patch
---

You can `@import` and `@compose` the same file, in either order and from different files, so a project can move to `@compose` one file at a time. The file's CSS is written once, by whichever comes first. It was an error when the `@import` came first.
