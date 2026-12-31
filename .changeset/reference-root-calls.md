---
"@jesscss/core": patch
---

`@import (reference)` hides what a stylesheet writes, not what it defines.

- A mixin called at the top of a hidden stylesheet runs, so `@import (reference) "antd/lib/style/themes/default"` compiles.
- `:extend()` reaches hidden rules named by a variable from another file, such as `.@{ant-prefix}-btn`.
- `:extend()` reaches hidden rules that a mixin writes, such as Bootstrap 3's `.col-md-6` and `.navbar-form .form-control`.
