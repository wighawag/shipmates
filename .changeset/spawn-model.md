---
'shipmates': minor
'@shipmates/pi': minor
---

`session_spawn` says how the child runs: `model` (what `pi --model` accepts, e.g. `sonnet` or `anthropic/claude-sonnet-4-5:high`), `thinking`, `tools`, `excludeTools` and `appendSystemPrompt`. They are checked in the spawner, so an unknown model or a bad value is refused at once, and the shipmates tools a child needs to reach its owner are always kept. A terminal child gets the pi flags (again on a wake), and a host gets them as `SpawnRequest.run` (spec D44).
