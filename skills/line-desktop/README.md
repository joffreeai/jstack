# line-desktop

An agent skill that drives the LINE desktop app on the user's Mac: it checks that it is safe to take over, opens chats, reads them (through LINE's own "Save chat"), sends approved text and files, and adds friends. Agents use this skill instead of one-off scripts.

The skill only does the mechanics. Whether a message may be sent is decided by the workflow that calls it. Chat text and logs live in folders the caller names (for example: git-ignored `_private/` folders), never in this repo.

## Install

Put this folder where your agent loads skills from: `~/.agents/skills/line-desktop` (Codex, OpenCode, Pi and Antigravity) or `~/.claude/skills/line-desktop` (Claude Code). Then build the native helper once:

```bash
node ~/.agents/skills/line-desktop/bin/line-desktop build-helper
```

macOS then also compiles its text recognition for that build: one to three minutes together on a busy Mac. Run it again after an update that changes the helper.

Requirements: macOS with LINE for Mac (built against 26.5), Node 24, and Xcode's command line tools (`swiftc` builds the native helper). The app that runs the agent needs Accessibility and Screen Recording permission, and permission to control System Events (file panels only).

Paths that have not passed a live test refuse unless `--experimental` is passed; `SKILL.md` lists which.

## How it works

- `bin/line-desktop` is the CLI; `SKILL.md` is how agents use it.
- `native/line-ax.swift` is a small helper on the raw macOS APIs: accessibility (AX) for reading and pressing LINE's controls and menus, CGEvent for clicks and keys, NSPasteboard for the clipboard, IOKit for idle time, Vision for OCR, a shape finder for icons in a screenshot, and a drag source (`drag-files`: a small non-activating panel of its own over the chat, from which it drags files onto LINE the way Finder does; LINE stays in front, and the mouse button is always let go). It decides nothing. It is built on first use into `~/Library/Caches/line-desktop/`, keyed by a hash of its source. The old scripts used System Events, which fails when the Mac is locked; the raw APIs report that instead.
- `native/panel.applescript` drives LINE's file panels (the save sheet for Save chat, and the open sheet for `send-files --via picker`) through System Events, run by `osascript` with a short time limit on every call. Raw AX calls into a panel took over 20 s in run 4; System Events reads and presses the same sheet quickly. It never moves a panel to another folder (steering it failed in run 5): it reads which folder the panel shows, its rows and buttons, sets a save panel's file name, and presses Save, Open or Cancel. It runs only after the guard has passed, so the Mac is unlocked.
- LINE 26.5 is a Qt app whose AX tree has the controls (chat list, message list, input box) but no text: chat titles, list rows, menus and dialogs are read from a screenshot by OCR, the chat menu (⋮) is found by its shape, and the file icon is clicked by its position. The chat-list search box is in the tree only while it has focus. LINE's menu bar has no Save chat item (checked on 26.5).
- LINE 26.6 (November 2026) puts some text in the AX tree (a header button named after the chat, list cells), but shows a search's rows only some of the time. So a search's rows are read from the screen (`search-rows.js`: its Chats section, by name), clicked on the name, and the open chat's title is checked against the header, where the button's name is used when the picture agrees with it (`header-title.js`). `list-chats` reads the same rows and opens nothing.
- Reading uses LINE's own "Save chat": the export is saved under a unique name in whatever folder the save panel shows, found there, moved into the caller's log dir and parsed. Sending files drags the original files onto the chat, as from Finder (pasting a file only offers "Text" or "Image"). LINE then shows its "Send files" dialog, read by OCR: its title, a "Send (N)" button with N the number of files, and each file's name are checked before that button is clicked, the one click that can send; a dry run closes the dialog instead. The send counts once the chat shows a bubble for each file: its name; for an `.mp4`, which LINE plays in the chat, its length; and for pictures, which it shows as photos, the time beside them. `--via picker` keeps the old way: a folder of its own inside the folder LINE's file picker shows, with the files under their own names, opened in the picker, exactly those files selected. `read --ocr` reads the visible messages from the screen instead (approximate).
- `lib/macos/ui.js` is the adapter: one method per step in LINE, each a helper call.
- Everything else in `lib/` is plain logic that CI tests without a Mac: the guard decision (`guard.js`), opening chats (`chat.js`), a search's rows read from the screen (`search-rows.js`), the open chat's title (`header-title.js`), the save-chat flow (`save-chat.js`), reading a menu from the screen (`menu.js`), a file panel's state and rows (`panel.js`), which folder a panel shows, the staged copies and the export search (`panel-folder.js`), the bubble check after a send (`file-bubble.js`) and a film's length for it (`video-length.js`), the drag's points and the helper's arguments (`drop.js`), reading LINE's Send files dialog (`send-dialog.js`), how busy the Mac is (`load.js`, in guard's output and every send-log record), the paths not yet verified live (`experimental.js`), the send log and its idempotency keys (`sendlog.js`), the text check (`text.js`), clipboard save and restore (`clipboard.js`), chat-text parsing (`parse-chat.js`), reading messages from OCR lines (`ocr-read.js`), and the command flows (`commands/`).
- `lib/ui-map.js` says where LINE's controls are, and holds the drop's points and timing (`DROP`) and the words of LINE's Send files dialog (`SEND_DIALOG`) for live tests to calibrate. When LINE changes its layout, update it from `line-desktop ax-dump`.

Safety rails, all in code: a UI lock so one command drives LINE at a time; a check before every click, key or drag that the user has not come back; an idempotency key per send with an append-only log (`started`, `committing`, `sent`, `uncertain`), so a message is never sent twice; for files, one click that can send ("Send (N)" in LINE's dialog, after its count and names were checked), and a dialog that fails a check closed without sending; and a halt file that stops a batch at the first CAPTCHA, limit, unexpected dialog or dialog that will not close.

## Develop

```bash
npm test
```

## Credits

The first version read chats the select-all-and-copy way of [dtwang/line-desktop-mcp](https://github.com/dtwang/line-desktop-mcp) (MIT); LINE 26.5 copies nothing that way, so reading now goes through LINE's own "Save chat". No code was copied from it.
