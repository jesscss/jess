---
"@jesscss/core": patch
---

A mixin call runs the definitions of the nearest scope that has one for its arguments, and no longer also those of every scope around it. Importing Bootstrap 3 wrote 20 MB of CSS, as its grid mixins each define a helper of one name.
