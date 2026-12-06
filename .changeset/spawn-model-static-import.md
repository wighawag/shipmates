---
'@shipmates/pi': patch
---

Fix `session_spawn` with `model` (and `fork`) failing from an installed package with "Cannot find package '@earendil-works/pi-coding-agent'": pi's module is now imported statically, so pi's extension loader resolves it.
