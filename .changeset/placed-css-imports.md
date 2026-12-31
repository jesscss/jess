---
"@jesscss/core": patch
---

A CSS `@import` written at the top level by a mixin, a detached ruleset or a root `& { … }` goes to the top of the output. It used to stay after the rules before it, where browsers ignore it, so Semantic UI's Google font never loaded.
