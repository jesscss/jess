---
'@jesscss/core': patch
---

Security: `@use` of a `.less` or `.scss` file ran the file as a script in Node.js, outside the sandbox. It is now an error. `disableScriptModules` no longer blocks a dialect's own modules, such as `#less`.
