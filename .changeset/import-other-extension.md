---
"@jesscss/core": patch
"@jesscss/style-resolver": patch
"@jesscss/plugin-less": patch
"@jesscss/plugin-js": patch
---

`@import "theme.txt"` in a Less file finds `theme.txt`, then `theme.txt.less`, and reads either as Less when no plugin supports `.txt`; it said "No plugin found for extension", or tried `theme.txt.less` first. An import that a `@plugin` stylesheet does not find now says which folders its sandbox can read.
