---
'shipmates': minor
'@shipmates/pi': minor
---

A declared `waiting-for-human` now holds other sessions' messages only while the session still has an item open with the human (an open item it raised, or an answer it has not read yet). Before, a session that declared it while really waiting for another session's report sat on that report until the human typed into it. New: `waitsForHuman(session)`, and `waitsForHuman` on `Presence` and `SessionSetting`, which hosts such as wherever should read instead of `declaredWaiting`. The owner's wake of a headless child, delivery, and the restored state on load all follow it, and a settled session whose last item closes goes back to `idle`. `session_register` adds a note when it declares waiting with nothing open, and the guidelines and the skill say the state is never for waiting on another session (spec D42).

A resumed session no longer takes back a role another session claimed after it last held it, even if that session is not live now: `claimRole` takes `heldSince` and refuses with `takenAt`, and @shipmates/pi passes the time of the transcript's role entry. Before, a session reloaded days after giving a role up took it back and received the new holder's mail. `session_register` with `takeover: true` still takes a role back on purpose.
