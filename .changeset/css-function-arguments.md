---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

Less evaluates the arguments of `var()`, `rgb()`, `rgba()`, `hsl()` and `hsla()` and keeps the CSS call: with `@a: 10`, `rgb(@a * 2, 0, 0)` is `rgb(20, 0, 0)`, `hsl(210, percentage((19 / 20)), 50%)` is `hsl(210, 95%, 50%)`, and `var(--x, @a + 1)` is `var(--x, 11)`.
