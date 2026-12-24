---
"@jesscss/core": patch
"@jesscss/compiler": patch
"@jesscss/plugin-js": patch
"@jesscss/plugin-less-compat": patch
"@jesscss/awaitable-pipe": patch
---

A compile that fails while a plugin function is still working no longer breaks the next compile or ends the process.

`allowLeakyScope: false` now works. It is the default for `.jess` and `.scss`, and `strict: true` sets it for `.less`: a variable or mixin declared inside a called mixin is no longer visible to the caller. Set `allowLeakyScope: true` to keep it visible.

`@import (inline, optional)` skips a missing file. A plugin passed as an object gets `this.context` and `less.logger`. With `breakOnError: false`, a plugin function that returns something that is not a value is recorded and the compile goes on. Source maps name files outside the base folder with a relative path.
