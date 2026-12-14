# @shipmates/pi

## 0.9.3

### Patch Changes

- 7ba9439: A spawn's first prompt may now be up to 64 KB (`MAX_SPAWN_PROMPT_BYTES`, was 8 KB) and `session_spawn`'s `appendSystemPrompt` up to 32 KB (was 8 KB). Messages sent with `session_tell` and `session_ask` stay capped at 8 KB (`MAX_TEXT_BYTES`).
- Updated dependencies [7ba9439]
  - shipmates@0.9.0

## 0.9.2

### Patch Changes

- 124324c: session_tell, session_ask, session_read and session_spawn say when a message reaches the receiver (a `delivery:` line: now, during its current run, within seconds because its owner or host starts it, held for the human, or only when someone resumes it) and, after a send, whether to wait for its reply or hand the work on. Before, a message to a session that was not live read "waits until it resumes" even when its host or owner was about to start it, and an orchestrator spawned a fork to do the same work.
- c0e3ffe: A host marks the sessions it loads again for their mail (`markResumer`, `clearResumer`, `resumer`; schema migration 4), and the delivery line uses it: a session wherever unloaded reads "within seconds: wherever unloaded it and is running" (or "when wherever starts again"), and a session no owner or host starts reads "only when someone resumes it", instead of naming both outcomes. Older shipmates copies refuse the migrated database: upgrade wherever and the pi extension together.
- Updated dependencies [c0e3ffe]
  - shipmates@0.8.0

## 0.9.1

### Patch Changes

- fa488ba: Fix `session_spawn` with `model` (and `fork`) failing from an installed package with "Cannot find package '@earendil-works/pi-coding-agent'": pi's module is now imported statically, so pi's extension loader resolves it.

## 0.9.0

### Minor Changes

- ffa7401: `session_spawn` says how the child runs: `model` (what `pi --model` accepts, e.g. `sonnet` or `anthropic/claude-sonnet-4-5:high`), `thinking`, `tools`, `excludeTools` and `appendSystemPrompt`. They are checked in the spawner, so an unknown model or a bad value is refused at once, and the shipmates tools a child needs to reach its owner are always kept. A terminal child gets the pi flags (again on a wake), and a host gets them as `SpawnRequest.run` (spec D44).

### Patch Changes

- b5a1a13: Build with TypeScript 6 (the `node` types are now listed in `tsconfig.json`, since TypeScript 6 no longer includes every `@types` package by default). No runtime change.
- Updated dependencies [ffa7401]
- Updated dependencies [b5a1a13]
  - shipmates@0.7.0

## 0.8.0

### Minor Changes

- fede42b: A blocking wait is now a delivery point (spec D43). `human_ask` raises nothing while messages are pending for the session: it returns them, so the agent reads them before asking the human a question they may have changed. While a blocking `human_ask` or `session_wait` waits, a message that arrives ends the wait and is its result; the item or question stays open. New `itemId` parameter on `human_ask` to wait again on an item the session raised. Before, a non-urgent message (such as the human's relayed correction) reached a running session only when its run settled, after the human had answered the stale question.

## 0.7.0

### Minor Changes

- 361a94e: A declared `waiting-for-human` now holds other sessions' messages only while the session still has an item open with the human (an open item it raised, or an answer it has not read yet). Before, a session that declared it while really waiting for another session's report sat on that report until the human typed into it. New: `waitsForHuman(session)`, and `waitsForHuman` on `Presence` and `SessionSetting`, which hosts such as wherever should read instead of `declaredWaiting`. The owner's wake of a headless child, delivery, and the restored state on load all follow it, and a settled session whose last item closes goes back to `idle`. `session_register` adds a note when it declares waiting with nothing open, and the guidelines and the skill say the state is never for waiting on another session (spec D42).

  A resumed session no longer takes back a role another session claimed after it last held it, even if that session is not live now: `claimRole` takes `heldSince` and refuses with `takenAt`, and @shipmates/pi passes the time of the transcript's role entry. Before, a session reloaded days after giving a role up took it back and received the new holder's mail. `session_register` with `takeover: true` still takes a role back on purpose.

### Patch Changes

- Updated dependencies [361a94e]
  - shipmates@0.6.0

## 0.6.0

### Minor Changes

- 49fdddd: A status line that lags no longer passes for the truth, and the human's answer reaches a running session at the turn end (spec D41).

  - `shipmates`: `planDelivery` delivers a pending message of origin `human` to a running session `at-turn-end`, as an urgent one. New reads `outstandingItems(session)` (items it raised that are open, or answered with the answer not yet delivered to it), `itemStatus(id)` (type `ItemStatus` with `answerPending`) and `statusFacts(session, status?)` (type `StatusFacts`: those items, plus each `h_`/`q_` id the status names that is no longer open, type `StatusRef`); formatters `formatStatusFacts`, `formatStatusRef`, `formatItemFact`; `Question.finishedAt`. The CLI's `list` and `read` print the facts under the status. No migration.
  - `@shipmates/pi`: the human's answer (and any origin-`human` message) is delivered at the next `turn_end` of a running session instead of when its run settles, so a non-blocking `human_ask`'s answer arrives while the agent still works. `session_list`, `session_read`, `session_tell`, `session_wait` and `/shipmates` show the derived facts under each status; `session_register` notes when your own status names an item whose answer you have already read. The guidelines and the skill tell readers to trust those lines over status text.

### Patch Changes

- Updated dependencies [49fdddd]
  - shipmates@0.5.0

## 0.5.0

### Minor Changes

- c80257f: `/shipmates wake off` and a declared `waiting-for-human` now survive a session being unloaded and loaded again (wherever's pool, a server restart, `pi --resume`) (spec D40).

  - `shipmates`: migration 3 adds the `session_setting` table, kept per transcript file and pruned only once the transcript is gone. `update(file, {wake})` writes it; new `update(file, {declaredWaiting})`; `Presence.declaredWaiting`; new reads `settings()` and `setting(file)` (type `SessionSetting`) for a host showing sessions with no live presence; `register` restores `waiting-for-human` for a session that declared it and has not run since. A fork (a new file) starts from the defaults, and presence and liveness are unchanged. `wakeCandidates` now skips a headless child with wake off, and one that declared `waiting-for-human` unless a pending message has origin `human`.
  - `@shipmates/pi`: the declaration is written through to shipmates and read back at `session_start`, so after a reload messages from other sessions are still held for the human. A blocking `human_ask` cut off by a shutdown or a host's abort (not by a stop request) leaves the session declared `waiting-for-human`, as a timeout does.

### Patch Changes

- Updated dependencies [c80257f]
  - shipmates@0.4.0

## 0.4.0

### Minor Changes

- 40ae3bf: `human_ask` now waits for the human by default, and the human may answer by replying in the asking session (spec D39).

  - `@shipmates/pi`: `human_ask` blocks unless `blocking: false` is passed (for an agent with independent work to do meanwhile). On timeout it declares the session `waiting-for-human` and tells the agent to end its turn. A recorded human turn in the asking session (a host's `shipmates:human-input` mark, or TUI typing) answers that session's open items on channel `session`: while a blocking `human_ask` waits, the reply becomes its result and is not also queued (the `input` handler returns `handled`); otherwise the items close with no duplicate answer message, and one notice names the items the reply closed. A `/` command is not an answer. New tool `human_withdraw(itemId)`. Tool description, guidelines and skill rewritten to say when to block.
  - `shipmates`: `AttentionItem.finishedAt`; `answerItem(..., {deliver: false})` closes an item without an answer message; `answerOpenItemsOf(session, text, opts)` (with an optional notice); `itemsFinishedSince(since)` for hosts that keep pushed notifications in step with the inbox; `SESSION_ANSWER_CHANNEL`. `withdrawItem` now throws for an unknown item or another session's item, and returns the item. `answerItem` now checks the item is open inside its write, so two channels answering at once cannot both win.

### Patch Changes

- Updated dependencies [40ae3bf]
  - shipmates@0.3.0

## 0.3.0

### Minor Changes

- 9e79cd2: Renamed from `kenning-pi` to `@shipmates/pi` (spec D38). This package was published as `kenning-pi` up to 0.2.0; it continues here, and `kenning-pi` is deprecated. What users must change: replace `npm:kenning-pi` with `npm:@shipmates/pi` in pi's settings (`pi remove npm:kenning-pi`, then `pi install npm:@shipmates/pi`), and rename the environment variables `KENNING_STATE_DIR`, `KENNING_POLL_MS`, `KENNING_WORKTREES_DIR`, `KENNING_ROLE`, `KENNING_SPAWN` and `KENNING_SPAWN_COMMAND` to their `SHIPMATES_*` names. The skill is now `shipmates` (was `kenning`; `ralph-loop` keeps its name), the command is `/shipmates` (was `/kenning`), the flag is `--shipmates-role` (was `--kenning-role`), and delivered messages are of type `shipmates` with the header `[shipmates]`. The session tools keep their names (`session_*`, `human_ask`, `human_answers`). Nothing reads the old state directory or the old `kenning-role` transcript entries, so a session from before the rename must re-declare its role when resumed (`session_register`, `--shipmates-role` or `SHIPMATES_ROLE`).

### Patch Changes

- Updated dependencies [9e79cd2]
  - shipmates@0.2.0

## 0.2.0

### Minor Changes

- 4b226c9: New skill `ralph-loop`, typed by the human (`/skill:ralph-loop` with a brief): the session becomes the orchestrator of a Ralph loop over a plan in git. It spawns one fresh worker session per step (each runs the same step prompt from the plan), has each step reviewed by a read-only reviewer session with a bounded number of fix rounds, and gates the pushes by the approval policy in the brief: `always`, `when-unsure` (the human is asked only when a step is not certain: a clean review, "Done when" met, no decision the agent took itself, only fast-forward or new-branch pushes, nothing flagged unsure), `never`, or the human's own words. Going ahead relays the human's approval sentence as `human-relayed`, so an agent never approves a push by itself; deletions, force pushes, publishing and merges always go to the human.

## 0.1.1

### Patch Changes

- 2cb0c5b: A session that declared `waiting-for-human` now wakes when the human answers it. Before, an answer given from the inbox (`kenning answer`, or a host's inbox such as wherever's web and Telegram) was held like any other message until the human also typed into that session, so a session that asked a non-blocking `human_ask` and then waited, as the guidelines say, never saw the answer by itself. Messages from other sessions are still held for the human's next turn, and nothing wakes a session while the human is typing into it or with `/kenning wake off` (spec D37).
- Updated dependencies [2cb0c5b]
  - kenning@0.1.1

## 0.1.0

### Minor Changes

- 377783a: First milestone: presence and roles, messages with provenance (human, agent, human-relayed), questions with answers and waiting, the human's attention inbox, supersede and withdraw, retention, and the `kenning` CLI; the pi extension delivers at pi's boundary hooks (before settling, at turn end, waking idle sessions, holding for the human's next turn).
- 2ac04de: Spawn, stop and ownership. The core records who spawned which session (a new migration; ownership is set once, outlives presence, is transitive, and is kept while the session's transcript exists), marks archive and delete cascades as one batch undoable for 7 days, and records stop requests. `registerHost` / `currentHost` give each process one host registry on `globalThis[Symbol.for('kenning.host')]`, shared across copies of the module; `KenningHost.spawn` resolves `{sessionFile}` as soon as the session exists, and `stop(sessionFile, {by})` stops only its current turn. The CLI adds `kenning owned <target>` and `kenning stop <target>` (the human at a terminal only). The pi extension adds `session_spawn` (through the registered host, else a zellij pane or a detached headless `pi -p` woken later by its owner; optional worktree under `~/dev/worktrees/<repo>/<branch>` and fork) and `session_stop` (refused unless the caller owns the target). A spawned session's first prompt arrives as a `spawn` message from its owner, origin agent. `session_list`, `session_read` and `/kenning` show owners and owned sessions. An aborted run (a stop, or Esc) is no longer continued or re-woken by messages that were already pending.

### Patch Changes

- 2ac04de: A host's `kenning:human-input` mark is now valid for 5 s after it is emitted and is then dropped, never matched. Before, a mark whose send never reached kenning-pi's `input` handler (another extension handled the input, or a terminal pi refused the send while compacting) stayed queued, and a later identical `extension`-sourced input in that session, such as a scheduled job's prompt, was recorded as a human turn and could be relayed as `human-relayed`. A host that awaits its send can now close its mark at once with `kenning:human-input-end` `{text, id?}` (exported as `HUMAN_INPUT_END_EVENT` from `kenning`; marks may carry an `id`); the 5 s expiry stays as the backstop for fire-and-forget sends. Also, a `pi -p` prompt (which pi reports as source `interactive`) is a human turn only at a terminal outside an agent session.
- 2f29d2d: A print-mode or json-mode session wakes itself again when it runs inside wherever's server (`globalThis[Symbol.for('wherever-dev.server-process')] === true`). The rule that a `pi -p` run never wakes itself had stopped all delivery to idle wherever server sessions, which run in print mode but are long-lived, and sessions spawned through wherever's host never started. A real `pi -p`, where the marker is absent, still never wakes itself. Also, inside wherever an input with source `interactive` is no longer taken for the human at a terminal, even when the server's stdin is a TTY; a host's `kenning:human-input` mark is the only human act there (D36).
- Updated dependencies [377783a]
- Updated dependencies [2ac04de]
- Updated dependencies [2ac04de]
  - kenning@0.1.0
