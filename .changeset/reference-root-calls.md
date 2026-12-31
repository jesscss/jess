---
"@jesscss/core": patch
---

`@import (reference)` hides what a stylesheet writes, not what it defines. A mixin called at the top of a hidden stylesheet now runs, so `@import (reference) "antd/lib/style/themes/default"` compiles. `:extend()` also reaches hidden rules named by a variable from another file, such as `.@{ant-prefix}-btn`.
