---
"rollup-plugin-jess": patch
"vite-plugin-jess": patch
---

A stylesheet with `@expose` builds when another package, such as `less`, has installed a different version of Jess's packages. The page's script took its helpers from that version, and the build failed. Vite's server builds now bundle those helpers, for the same reason.
