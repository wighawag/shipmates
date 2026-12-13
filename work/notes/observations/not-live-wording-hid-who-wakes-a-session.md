---
title: "not live: the message waits until it resumes" hid that a host or an owner starts the session within seconds
type: observation
status: wording fixed (D45); gap closed in shipmates (D46), wherever side to do
spotted: 2026-12-13
---

# "not live: the message waits until it resumes" hid who wakes a session

## What was reported

On 2026-12-13 `conquest/bootstrap-plan` sent `session_tell` to a child it owned that had exited. The result said `(not live: the message waits until it resumes)`. It read that as "nothing will happen until someone resumes it by hand", concluded shipmates could not resume the session, and spawned a fork of the child's transcript to do the work. Seconds later the original child was running again, because the host loaded it to deliver the message. Two sessions then had the same task. The behaviour was right; the wording misled.

## What actually starts a session that is not live

Read from the code on 2026-12-13 (`packages/shipmates-pi/src/session.ts` `wakeOwned`, `packages/shipmates/src/shipmates.ts` `wakeCandidates`, wherever `server/src/shipmates-host.ts` `wakeEvicted`). In every case the message stays pending in shipmates and is delivered when the session next runs; the question is only what starts that run.

| receiver (not live) | what starts it |
| --- | --- |
| spawned through a host (`via host`: wherever's server) | the host loads it again within seconds, while the server runs, whoever sent the message and whether or not the owner runs |
| any other wherever server session the pool unloaded (idle 5 minutes, a restart) | the same: wherever loads it again within seconds |
| headless terminal child (`via headless`) | its owner's process, within seconds (`pi --session <file> -p`), but only while the owner is live (D29); otherwise it waits for the owner to run again or the human |
| zellij child (`via zellij`), or a terminal pi that exited | nothing: it waits until someone resumes it |
| declared `waiting-for-human` with an item open (D42) | held: only a human-origin message starts it, and only through the starters above (the owner's or host's wake follows the same rule); a zellij child or a headless child with its owner gone is not started even by the human's answer |
| waking turned off, or archived (owned or not) | nothing |

For a live receiver the old result already showed its state; it now also says when the message lands (now when idle or blocked in a wait, during the run when running, held for the human).

## What changed

`session_tell` / `session_ask` / `session_read` / `session_wait`'s timeout now print a `delivery:` line computed by `deliveryOutlook` (`packages/shipmates-pi/src/outlook.ts`): now, during its current run, within seconds, held for the human, only when someone resumes it, or (until D46 below) "cannot tell from here". After a send, a second line says what to do: wait for a session that will start (a fork would do the work twice), or `session_withdraw` and hand the work on when only a resume starts it. `session_spawn`'s fork description says a fork is a new session for a second line of work, and that more work for an existing session is a `session_tell`, live or not. The guideline and the skill say the same.

## The gap, closed in shipmates (D46); wherever's side to do

The sender could not tell an unowned session that wherever unloaded (woken within seconds) from a terminal pi that exited (never woken): presence is deleted on unload in both cases, and wherever's list of the sessions it unloaded (`shipmates-unloaded.json`) is its own file. The human chose to make the wording precise rather than wake more sessions (2026-12-13). D46 adds `markResumer` / `clearResumer` / `resumer` (migration 4): a host marks each session it will load again, stamped with its own process, and the delivery line reads the mark first.

wherever must now call them (`server/src/shipmates-host.ts`): `markResumer(file, {name: 'wherever'})` in `noteUnloaded`, inside its existing try/catch; for every entry of `unloaded` and `children` once the shipmates connection first exists (not in `load()`, which runs in the constructor before `ShipmatesService.open()` has opened the database; the first `wakeEvicted` call, which `open()` triggers, is the place), so the stamp is the running server; `clearResumer(file)` in `forget` and where an entry is dropped because its transcript is gone. Until then, a session wherever unloads reads "only when someone resumes it" (with the advice to withdraw before handing the work on, which is safe), so the wherever change should ship with the shipmates release that adds the migration.

Also not done: the CLI's `shipmates tell` prints no delivery line (humans and scripts use it; the same function could serve it if wanted).
