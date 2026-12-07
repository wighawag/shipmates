# shipmates: Agent Guidelines

## Read this first

`docs/spec.md` is the specification, and its "Decisions" section (D1 to D42) records every choice with the alternative rejected; `docs/adr/` holds the costly-to-reverse ones. Do not contradict a decision without new evidence; propose a change to the spec instead.

## Invariants that must not be broken

1. **Nothing enters pi's in-memory queues** (`deliverAs` steer, followUp, nextTurn). Delivery happens at `before_agent_start`, `turn_end`, `agent_before_settle`, or `sendMessage` with `triggerTurn` for an idle session (ADR 0002). Queued messages cannot be withdrawn and are lost on crash.
2. **Delivered means "in the receiver's transcript".** A message is claimed (one process, with a lease) right before injection, and marked delivered by scanning the branch for its id (`reconcile` in `shipmates-pi/src/session.ts`). Boundary entries emit no `message_end` (measured), so the scan is the only reliable signal. Always reconcile before claiming.
3. **A process never re-claims a message it is already delivering.** `claim()` skips messages under any live, unexpired lease, this process's included (measured: the opposite injected messages twice).
4. **`claim()` takes the write lock only when something is claimable.** The poller calls it every second in every process (measured: four processes claiming in a loop pushed a writer past `busy_timeout`).
5. **No shipmates tool can produce origin `human`.** A spawned session's first prompt is an `agent` message from its owner, never user input and never marked (D28). Human acts are TUI input (`source: "interactive"`), a slash command, the CLI at a terminal outside an agent session, or a host's `shipmates:human-input` mark (ADR 0003). `human-relayed` always carries the human's verbatim words.
6. **The database is not a cache.** Schema changes are new entries appended to `MIGRATIONS` in `packages/shipmates/src/store.ts`; never edit a migration that shipped, never drop and rebuild.
7. **Every write goes through `BEGIN IMMEDIATE`** (`write()` in `store.ts`); setup alone is retried on `SQLITE_BUSY`, because the first switch to WAL can refuse without calling the busy handler (measured).
8. **Never leave a process behind.** The pi tests start real `pi` processes in their own process group and assert that none survives; keep that assertion.

## Layout

- `packages/shipmates`: the core (`Shipmates` in `src/shipmates.ts` is the one deep module), the transcript tail reader, the delivery planner, the change watcher, the host-interface types, and the CLI (`src/cli-run.ts`, testable; `src/cli.ts` is the bin). No runtime dependencies.
- `packages/shipmates-pi`: the extension. `src/session.ts` is one session's presence and delivery (and acting on stop requests, waking its headless children), `src/tools.ts` the tools, `src/spawn.ts` spawning (the registered host, else the terminal default, worktrees, forks), `src/shared.ts` the one connection and watcher per process, `src/index.ts` only wiring. Depends on the core, never the other way round. The host registry is in the core's `src/host.ts`, on `globalThis` (ADR 0008).
- `skills/` is the skills' only home (`shipmates`, model-invoked; `ralph-loop`, typed by the human to run a plan as an orchestrated loop); `@shipmates/pi`'s build copies the folder.

## Measured facts

- Poller: `changeToken()` (`PRAGMA data_version`) costs about 2 µs, so the 1 s poll is about 7 ms of CPU per hour per process. A `send` is about 0.12 ms.
- The pi suite runs in about 11 s: the lane flows (about 9.5 s, of which 5.3 s is waiting out a human-input mark's 5 s window) and the spawn flows in parallel. A headless `pi -p` child binds 0.20 to 0.25 s after it starts; a stop request ends it about 0.11 s later.
- The owner's per-change wake check (`wakeCandidates`) is about 3 µs for a session that owns nothing, 42 µs with 5 children; `openStops` about 2 µs. Both use cached statements: compiling one is most of a small query's cost (measured 15 to 60 µs uncached).

## Conventions

- Tabs, single quotes, no bracket spacing (`.prettierrc`). Run `pnpm format` before finishing.
- Comments explain why. If a line encodes a measured fact, say the number.
- Every behavioural change gets a test at a seam already in use: the `Shipmates` interface, `readTail`, `planDelivery`, `runCli`, the multi-process writer, the real-pi flows in `packages/shipmates-pi/test/flows.test.ts`, or a long-lived print-mode session built with the SDK as wherever builds one (`packages/shipmates-pi/test/print-host.test.ts`).
- Add a changeset (`pnpm changeset`, or `.changeset/<name>.md` by hand) for every change to a package.

## Never stage or commit unless asked

Do not run `git add`, commit, push or publish unless the user explicitly asks. Leave changes unstaged.

## Shipping

What "ship it" means here (the global rule in the user's AGENTS.md says when to cascade):

- Release: add a changeset, push to `main`, then merge the "Version Packages" PR.
- Consumers:
  - `wherever` depends on `shipmates` and `@shipmates/pi`. Bump it when a release changes anything wherever calls or ships (the core API, the store schema, the pi extension). Skip it for CLI-only, docs or test-only changes. Ship that bump by wherever's own Shipping section.
  - `nixos-modules` packages `@shipmates/pi` for every host (`pkgs/shipmates-pi.nix`, with its package lock). Bump it only when `@shipmates/pi` itself got a new version.
- The installed versions must move together: when wherever and `nixos-modules` both bump, `../my-boxes` takes both in ONE commit (see commit 9970ce5 there), so no host runs a wherever and a `shipmates-pi` built against different shipmates versions.
