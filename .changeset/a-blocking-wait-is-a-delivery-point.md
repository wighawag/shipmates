---
'@shipmates/pi': minor
---

A blocking wait is now a delivery point (spec D43). `human_ask` raises nothing while messages are pending for the session: it returns them, so the agent reads them before asking the human a question they may have changed. While a blocking `human_ask` or `session_wait` waits, a message that arrives ends the wait and is its result; the item or question stays open. New `itemId` parameter on `human_ask` to wait again on an item the session raised. Before, a non-urgent message (such as the human's relayed correction) reached a running session only when its run settled, after the human had answered the stale question.
