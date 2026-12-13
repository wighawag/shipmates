---
'@shipmates/pi': patch
---

session_tell, session_ask, session_read and session_spawn say when a message reaches the receiver (a `delivery:` line: now, during its current run, within seconds because its owner or host starts it, held for the human, or only when someone resumes it) and, after a send, whether to wait for its reply or hand the work on. Before, a message to a session that was not live read "waits until it resumes" even when its host or owner was about to start it, and an orchestrator spawned a fork to do the same work.
