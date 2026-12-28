---
name: line-desktop
description: "Drive the LINE desktop app on the user's Mac: check it is safe to take over, open a chat, read recent messages, send an approved text or files, add a friend by LINE ID. Use when work involves LINE chats with vendors, printers, accountants or partners: \"send on LINE\", \"check LINE\", \"did they reply on LINE\", 讀 LINE, 回 LINE, 傳 LINE, or a LINE ID or line.me link. Not for a LINE Official Account (that is the Messaging API), Messenger or email."
---

# line-desktop

Mechanics for LINE on the user's Mac: find a chat, read it, send text or files, add a friend. Every command prints one JSON object.

**This skill never decides whether a message may be sent.** The workflow that calls it keeps its own approval rule (for example: the user approves the first message to a new contact). Only call a send command for text or files that rule has approved.

**When not to use it:**
- A LINE Official Account: replies there go through the LINE Messaging API, not this app.
- Messenger, email or anything in a browser.

**`line-desktop`** drives LINE's Mac app with the mouse and the keyboard, so it needs an unlocked Mac that nobody uses. Before its first command, read its guide: [`mac-app.md`](mac-app.md).

