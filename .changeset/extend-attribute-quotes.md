---
'@jesscss/core': patch
---

`:extend([title="x"])` reaches a rule written `[title=x]` or `[title='x']`. The quotes had to be the same, though all three select the same elements, and nothing said that the extend found no match.
