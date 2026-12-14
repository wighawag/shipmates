---
'shipmates': minor
'@shipmates/pi': patch
---

A spawn's first prompt may now be up to 64 KB (`MAX_SPAWN_PROMPT_BYTES`, was 8 KB) and `session_spawn`'s `appendSystemPrompt` up to 32 KB (was 8 KB). Messages sent with `session_tell` and `session_ask` stay capped at 8 KB (`MAX_TEXT_BYTES`).
