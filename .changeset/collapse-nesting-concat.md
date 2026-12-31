---
"@jesscss/core": patch
"jess": patch
---

`collapseNesting: 'concat'` flattens nesting by joining selectors as text, one per parent, with no `:is()`, as Less 4 did. In the other modes, `.x&` under a parent of several parts now warns, because it applies to the parent's last part.

With `unitMode: 'loose'`, dividing a unit by itself keeps it, as in Less 4: `(1em / 2em)` is `0.5em`.
