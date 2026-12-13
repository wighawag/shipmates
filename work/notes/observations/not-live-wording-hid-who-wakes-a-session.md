---
title: "not live: the message waits until it resumes" hid that a host or an owner starts the session within seconds
type: observation
status: wording fixed; one gap open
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

`session_tell` / `session_ask` / `session_read` / `session_wait`'s timeout now print a `delivery:` line computed by `deliveryOutlook` (`packages/shipmates-pi/src/outlook.ts`): now, during its current run, within seconds, held for the human, only when someone resumes it, or "cannot tell from here". After a send, a second line says what to do: wait for a session that will start (a fork would do the work twice), or `session_withdraw` and hand the work on when only a resume starts it. `session_spawn`'s fork description says a fork is a new session for a second line of work, and that more work for an existing session is a `session_tell`, live or not. The guideline and the skill say the same.

## Gap still open

The sender cannot tell an unowned session that wherever unloaded (woken within seconds) from a terminal pi that exited (never woken): presence is deleted on unload in both cases, and wherever's list of the sessions it unloaded (`shipmates-unloaded.json`) is its own file. So that case prints "depends on where it ran" with both outcomes, and advises checking with `session_read` before handing the work on. The same blind spot makes the line too pessimistic for a headless or zellij child that the human later opened in wherever and wherever then unloaded: wherever wakes it, the line says only a resume does. That direction is safe, since the advice is to `session_withdraw` first, which fails once the message was delivered. Closing it needs a fact in shipmates' database, for example a host recording at unload that it will load the session again for mail (a `session_setting` column, so a migration), or a host member that answers the question, which works only in the host's own process. Not done: it is a schema or host-contract change, for the human to decide.

Also not done: the CLI's `shipmates tell` prints no delivery line (humans and scripts use it; the same function could serve it if wanted).
