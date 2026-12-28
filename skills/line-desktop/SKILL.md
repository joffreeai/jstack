---
name: line-desktop
description: "Drive the LINE desktop app on the user's Mac: check it is safe to take over, open a chat, read recent messages, send an approved text or files, add a friend by LINE ID. Use when work involves LINE chats with vendors, printers, accountants or partners: \"send on LINE\", \"check LINE\", \"did they reply on LINE\", 讀 LINE, 回 LINE, 傳 LINE, or a LINE ID or line.me link. Not for a LINE Official Account (that is the Messaging API), Messenger or email."
---

# line-desktop

Mechanics for the LINE app on the user's Mac: open a chat, read it, send text or files, add a friend. Every command prints one JSON object.

**This skill never decides whether a message may be sent.** The workflow that calls it keeps its own approval rule (for example: the user approves the first message to a new contact). Only call a send command for text or files that rule has approved.

**When not to use it:**
- A LINE Official Account: replies there go through the LINE Messaging API, not this app.
- Messenger, email or anything in a browser.
- The user at the Mac: if `guard` says `ACTIVE`, skip LINE this run. Never fight the user for the mouse.

## Verified and experimental

Some paths have not passed a live test on the user's Mac yet. They refuse with `EXPERIMENTAL` (and `details.unverified` names the path) unless you pass `--experimental`. Pass it only for a test the user approved.

| Verified live: use freely | Experimental: refused without `--experimental` |
|---|---|
| `guard` | `send-files --via picker` (LINE's file picker), `--dry-run` included |
| `read` through LINE's "Save chat", and `read --ocr` | `add-friend` that presses Add for a personal account: an ID without `@`, or a link that does not name one |
| `send-text` and `open-chat` by `--chat` title, LINE 26.6 included (run 11) | |
| `list-chats` (read-only: the chat titles a search shows) | |
| `send-files` by drag and drop (the default), `--dry-run` included; an `.mp4` as a film that plays in the chat (run 14) | |
| Opening a chat by `--id` or `--link`: official accounts, and personal accounts through LINE's profile popup and its Chats button | |
| `add-friend` for official accounts (an ID with `@`), LINE 26.7 included (run 12), and `add-friend --until-popup` for any account | |
| `status`, `resolve`, `clear-halt`, `ax-dump` | |

When an experimental path passes its live test, its gate is removed and it moves to the left column (`lib/experimental.js`).

## The tool

```bash
LD() { node ~/.agents/skills/line-desktop/bin/line-desktop "$@"; }   # a function: zsh does not split "$LD"
LD help
```

- Exit status: 0 ok, 1 refused or failed (`error.code` says why), 2 usage error.
- `error.action` says what to do. `error.stop: true` means stop the whole batch and tell the user.
- The first command after an update of this skill builds a small Swift helper into `~/Library/Caches/line-desktop/` (needs Xcode's command line tools), and macOS then compiles its text recognition for that build: one to three minutes together on a busy Mac, before LINE comes to the front. A command cut off meanwhile starts over the next time. So if one dies at your shell's time limit with no output, run `LD build-helper` once with a limit of 10 minutes; it does both.
- A chat is named by one of `--chat "Title"` (as the chat list shows it), `--id @shopid` (official accounts start with `@`) or `--link https://line.me/ti/p/...`.
- By title, the tool switches the left column to Chats (View > Chats) and uses the chat-list search box. LINE 26.5 shows that box to accessibility only while it has focus, so the tool clicks it first when needed (on its placeholder text, or where LINE draws it). It clears the box before typing and again afterwards (`chat.search.cleared`).
- LINE 26.6 draws a search's result in sections: "Chats N" (chats whose name matches) and "Messages N" (chats whose messages match), five rows each before "See more". It shows those rows to accessibility only some of the time, so the tool reads them from the screen (`chat.row: "screen"`): the name on each row's first line, from the Chats section only. It waits until the view shows its sections (or "No results"), and until two reads agree. A name LINE cut short ("Sample Shop Ta…") stands for the full title only when it is the one candidate.
- A search for a whole title colours it, and on a 1x display (an external monitor) OCR misreads coloured Chinese characters. When no name matches, the tool reads the list again at two and three times the size, and then takes the one name that is close: one character in five off, three at most (`chat.near: true`).
- The click goes on the row's name. Under it LINE 26.6 reports a row, nothing (a blank role) or the chat list itself, and LINE 26.7 now and then a button that is the whole row; any other control, and any other list, is refused. Then the chat's header must show the title: LINE 26.6 names a header button after the chat, which the tool takes when the picture agrees with it (OCR also reads the icons beside the title, "D Keep Memo G"). That name must be the `--chat` title to the letter ("Keep Memo 2" is `WRONG_CHAT` for "Keep Memo"), and so must the header after a `near` row.
- By ID or link, an existing friend's chat opens directly, except for personal accounts: LINE then shows the profile popup ("This user is already your friend.") and the tool presses its Chats button. LINE opens the chat behind the popup and leaves the popup open, so the tool closes it and checks the chat title. Either way the chat title is checked before anything else happens.
- Logs and chat text go only to the folder you pass as `--log-dir`. Use a git-ignored `_private/` folder of the job (for example `…/<job>/_private/line/`). The tool refuses a folder inside a git repo that git does not ignore, and any folder inside this repo.

## 1. Guard first

```bash
LD guard                 # one check
LD guard --wait 600      # wait up to 10 min for the user to be idle
LD guard --wake          # wake a sleeping display first, if the Mac is not locked
```

It passes when the Mac is unlocked, the display is on, the user has been idle for 60 s (`--min-idle`), LINE is running (a closed LINE window is reopened), and Accessibility and Screen Recording are on. Every command that drives LINE runs the same check itself, and checks again before every click or key: if the user touches the Mac mid-command, it stops with `ACTIVE`.

The output also says how busy the Mac is: `load` (`avg`: the load averages over 1, 5 and 15 minutes, `cores`, `perCore`, and `swap` in use). Every send-log record carries the same, so a slow run can be told apart from a run on a busy Mac. It never makes guard refuse.

| Code | Meaning | Do |
|---|---|---|
| `LOCKED` | The Mac is locked (or the login window is in front) | Skip LINE this run. |
| `DISPLAY_ASLEEP` | The display sleeps (or the screen saver runs) | Retry with `--wake`, or skip. |
| `ACTIVE` | The user used the Mac in the last 60 s | Skip, or `guard --wait`. |
| `NOLINE` | LINE is not running, or shows no window even after reopening | Tell the user to open LINE and log in. |
| `AX_STUCK` | macOS has stopped describing windows to accessibility: LINE's windows, and every other app's, read as apps | It clears when the display goes off and comes on again: `guard --wait 3500 --wake`, with nothing holding the display on, or skip LINE this run and tell the user. LINE does not need a new login. |
| `NOPERM` | Accessibility is off for the app running you | See "Permissions" below. Stop. |
| `NOSCREEN` | Screen Recording is off (chat titles are read from the screen) | See "Permissions" below. Stop. |
| `BUSY` | Another line-desktop command is driving LINE | Wait and retry. |

On the user's Mac (26 Dec 2026) the display sleeps after 10 minutes idle on the charger and after 2 on battery (`pmset -g custom`), and the Mac locks 5 minutes after the display sleeps (`sysadminctl -screenLock status`). So an unattended run can start from 60 s of idle until the lock: `guard --wait 600 --wake` catches it, and `guard --keep-awake 600` then holds the display (and the unlocked Mac) for the run. `--wake` helps only while the display sleeps and the Mac is not locked yet. Keeping the display awake keeps the Mac unlocked; ask for no more time than the run needs.

## Find a chat's title (read-only)

```bash
LD list-chats --query "ACME-" --query "Kiwi"
```

- Types each query into the chat-list search box and reads from the screen the chats whose name matches (LINE's Chats section) and those whose messages do (Messages). It clicks nothing but the search box, so no chat opens and nothing is marked read.
- Output: `results`, one per query: `chats` (each `title`, `truncated` when LINE cut the name short, `group` when a member count followed it), `messages` (the chats with a message that contains the query: `title`, `truncated`), `more` (LINE has more matches behind "See more": a longer query narrows them), `none` (LINE said "No results"), `searched` (the search ran; a search that never ran gives no chats).
- `messages` tells whose chat it is without opening it: search for a company, a surname or an event. It never shows the message. Do not click such a row to see it: that opens the chat. LINE seems to list the newest matching message first, whatever the chat's latest activity (27 Dec 2026).
- Use it to find the exact title to pass to `--chat`, such as a contact's alias. OCR may slip on a character (實 for 賓); a name cut short is only its start. A friend never messaged has no chat yet, so the search does not find them.
- LINE's search takes spaces as typed, while OCR drops or adds them: a title with a space LINE doesn't have finds nothing. If a full title shows no results, search for it without the space.
- The Chats section also lists the groups a person belongs to, so one name can show several rows: look for the one direct chat, not for a single result.
- At most 30 queries a run.

## 2. Read a chat

```bash
LD read --chat "Sample Print Shop" --ocr
LD read --id @shopid --expect-title "Sample Print Shop" --ocr --log-dir "$JOB/_private/line"
LD read --id @shopid --expect-title "Sample Print Shop" --log-dir "$JOB/_private/line"     # Save chat
```

- `--ocr` (verified) reads the visible messages from the screen (Apple Vision); no log dir needed. It is approximate: `sender` is `me` (bubbles on the right) or `them` (on the left; the chat title in a 1:1 chat), `time` and `date` are as LINE shows them, and images and stickers are missing. With `--log-dir`, the raw OCR lines are saved there too.
- Without `--ocr`, it uses LINE's own **Save chat**: it opens the chat's menu (⋮ at the right of the chat header, found in a picture of the header; never anything in the sidebar or the chat list), reads the menu from the screen, chooses the save item (found by reading, never by position), and saves the chat under a unique name (`line-desktop-export-<time>.txt`, no chat in it) in whatever folder the save panel shows. It then finds that file, moves it into `--log-dir` and parses it.
  - LINE's menu can reach past the edge of its window, so the tool reads the screen around the button. Garbled text is read again, closer and larger; if it is still garbled, or nothing like a menu opened, the tool stops before choosing anything.
  - A menu is closed with a click into the chat's input box, never with Escape: with the menu open, Escape closes the chat.
  - The save panel is never moved to another folder (in run 5 that failed). Before Save, the tool reads the name of the folder it shows and matches it against a short list: the folder it found the last export in, the log dir and the folders around it, Downloads, Desktop, Documents, LINE's own Downloads and home. If the panel shows none of these (`PANEL_FOLDER_UNKNOWN`), or a folder a git repo tracks (`PANEL_FOLDER_TRACKED`: an automatic backup could commit the chat), it cancels before anything is saved. If the name cannot be read, it saves and searches the short list.
  - `--log-dir` is required. Output: `file` (the saved chat, in the log dir), `savedIn` (the folder the panel saved it in), `moved` (when it was moved from there), `format`, `total`, and `messages` (`date`, `time`, `sender`, `text`): the newest 100, or `--last N`. With an unknown format, `messages` is empty: read `file` yourself.
  - LINE 26.5 saves `time sender text` with plain spaces (`format: "space"`, marked `approximate: true`). A sender whose name has spaces is matched against the chat title (pass `--expect-title`); other names are the words every message from that sender starts with, so a sender with one message may come out as their first word. A line that starts with a time inside a long message may be taken for a new message.
  - A file that is not found within 15 s is `EXPORT_NOT_FOUND`, with its name and the folders searched: tell the user, since it holds chat text.
  - If anything unexpected shows up, the tool cancels the panel (or closes the menu) and stops. It saves pictures in the log dir for whoever fixes it: `read-failed-<time>.png` (LINE's window), `menu-failed-<time>.png` (the menu area) and `panel-<time>.txt` (the panel's controls).
- `--scroll-pages N` scrolls up first, so LINE loads older messages (for Save chat, before it saves).
- `--screenshot` also saves a picture of the chat pane to the log dir, for images and stickers.

## 3. Send an approved text

```bash
LD send-text --chat "Sample Print Shop" --text-file "$JOB/_private/reply-07.txt" \
  --key "job-sample-shop-reply-07" --log-dir "$JOB/_private/line"
```

- `--key` is required: one key per approved message. Retry with the **same** key; never reuse a key for another message. A repeated key with the same text does nothing and says `"status": "duplicate"`.
- With `--id` or `--link`, also pass `--expect-title`: the chat title must match before anything is typed.
- What it does: checks the chat title; refuses if the input box already holds text (it may be the user's draft); types the text; checks the input box holds exactly that text; presses Enter in the same step; checks the box emptied.
- `"status": "sent"` is the only success. Then log it in your workflow's own record.
- `--dry-run` does everything except Enter, then clears the box. Use it only on the user's Keep Memo chat.

## 4. Send approved files

One line from a workflow:

```bash
LD send-files --chat "<chat name>" --file "<path>" [--file "<path>" ...] \
  --key "<idempotency key>" --log-dir "<workflow>/_private/line"
```

For example:

```bash
LD send-files --chat "Sample Print Shop" --file "$DIR/quote.pdf" --file "$DIR/card.png" \
  --key "job-sample-shop-files-1" --log-dir "$JOB/_private/line"
```

- By drag and drop (the default) it is verified: live run 10 (16 Nov 2026) sent a file to Keep Memo. `--via picker` is still refused without `--experimental` (`details.unverified`: `sendFilesPicker`); use it only in a test the user approved, to the user's own Keep Memo chat.
- The calling workflow keeps its approval rule: send only files it has approved.
- `--key` works as for `send-text`: one key per approved send, the same key for a retry. Files sent one way count as sent the other way too. With `--id` or `--link`, also pass `--expect-title`.
- The files may sit in any folder. Names starting with a dot are refused, and so are two files with the same name.
- **The chat shows each file under its own name**, except pictures and films.
- **A picture (`.jpg`, `.png`) arrives as a photo, without its name.** The pictures of one command become one album, and other files get a bubble each. The tool confirms them by the time beside the album and LINE's row of actions under it (1 to 3 s in run 15). Whether LINE keeps a photo's full quality has not been checked, so send artwork as a `.pdf` or a `.zip`.
- **Keep a file's name short.** LINE cuts a long one short in its Send files dialog and OCR may lose the dots, so the command refuses (`SEND_DIALOG_MISMATCH`, nothing sent). In run 15, names of 20 characters passed and names of 32 did not.
- `"status": "sent"` is the only success. It comes only after the chat shows a new bubble for each file (read by OCR): its name, a film's length, or the time beside the pictures. Then log it in your workflow's own record.
- **An `.mp4` plays in the chat, and shows no name there.** LINE draws its first picture with its length ("02:18"), and the tool reads that length from the file. LINE shows it only once the film is uploaded (55 MB took 80 s, 14 MB took 20 s to 3 minutes), so the command waits as long as LINE's percentage moves, 30 minutes at most, and what you send next comes after the film. Give the command that time. If the user comes back meanwhile, the wait pauses and goes on when the Mac is idle again. Send one film per command: several in one drop have not been tried.
- A bubble is new when more of the newest lines read as the name than before, or when its time label is the minute of the send: the second matters when the same name was sent before, since an old bubble may scroll out as the new one comes in (run 11). LINE's row of actions under a file ("Save | Save as... | Share", in 26.7 also "Send to Keep Memo") is not read as message text.
- Two ways: `--via drop` (the default) drags the files onto the chat; `--via picker` goes through LINE's file picker, the old way.

### By drag and drop (the default)

Pasting a file does not send it: LINE asks whether to paste it as "Text" (the file's name) or "Image". A file dragged from Finder onto the open chat opens LINE's own "Send files" dialog, and LINE sends the real file under its name once its "Send (N)" button is pressed (the user, by hand, 15 Nov 2026). So the tool drags the files the way Finder does:

1. Opens the chat and checks its title. Reads the bottom of the chat and LINE's window (OCR), so that what the drop opens, and the new file bubbles, can be told from what was there. If LINE already shows a "Send files" dialog, it stops with `SEND_DIALOG_OPEN` and touches nothing.
2. Shows a small panel of its own (the first file's icon) over the chat's message area, presses the mouse on it, drags the files about 160 points to the right, waits there a moment and lets go. The drop point is in the message area, below the chat header and above the input box. The files are the originals: no copies, no staging folder. LINE stays in front all along; the helper never leaves the mouse button down.
3. Reads LINE's window for up to 15 s for LINE's "Send files" dialog: its title, a "Send (N)" button with N the number of files, and a row with each file's name (a name LINE cuts short, such as `a-long-file-na…`, still counts).
4. Reads the dialog once more and clicks "Send (N)": the one click that can send, made only after every check passed, and never in a dry run. Then it checks the dialog closed and waits for a new bubble for each file: as long as an upload moves, else 20 s (5 minutes for one stuck at a percentage). None: `SEND_UNCONFIRMED`, with a picture of the chat in the log dir (`details.uploaded` is the last percentage read).

- Output: `files`, `via: "drop"`, `drop` (`from`, `to`: the two points; `operation`, `accepted`: how the drag ended), `dialog` (`title`, `button`, `count`, `rows`, and `texts`: what OCR read) and `confirmed` (`bubble`: the names seen, `films` and `pictures`: those LINE shows as such, `ms`).
- `--dry-run` does steps 1 to 3, then closes the dialog without sending: first its X (worked out from where OCR saw the title and the button: the dialog has no text and no AX entry for it), then Escape, and Escape only while the dialog is still on screen. `dialog.closed` says how (`x` or `escape`). Nothing is sent. Run it on Keep Memo before the first real send, and use `dialog.texts` to check the strings in `lib/ui-map.js` (`SEND_DIALOG`).
- A dialog that fails a check is closed the same way, and nothing is sent: another count or other names (`SEND_DIALOG_MISMATCH`, `details.mismatch`), another dialog, for photos say (`SEND_DIALOG_UNKNOWN`: its OCR text is in `details.texts`, for calibrating), LINE's offer to zip a file or its refusal of one (`FILE_UNSUPPORTED`, `FILE_REJECTED`, with `details.phase: "drop"`). A picture of LINE's window goes to the log dir (`send-dialog-<time>.png`).
- A dialog that cannot be closed is `SEND_DIALOG_STUCK`: tell the user at once. It is still on screen with its Send button; never press it. The log dir halts.
- No dialog: `DROP_REFUSED` (LINE did not take the drop), `DRAG_FAILED` (the drag could not be made: `details.drop.error` says why) or `SEND_DIALOG_MISSING`. Nothing was sent. If the chat shows new bubbles or an upload anyway (LINE sent without asking), it is `SEND_UNCONFIRMED`: uncertain, and the log dir halts.
- If the user comes back after the drop, the tool stops with `ACTIVE` and leaves the dialog to the user (`details.dialog: "left-open"`). `ACTIVE` with `details.afterSend: true` came after Send, when the user stayed longer than the wait for the bubbles: the film may have arrived. Read the chat, then `resolve`.
- Verified live on 16 Nov 2026 (run 10) with the values in `lib/ui-map.js`: the dialog's words (`SEND_DIALOG`), its X (`dialog.closed: "x"`), and the drag's points and timing (`DROP`). LINE shows the same Send files dialog for a .txt, a .png and a .pdf; a .png or .jpg then arrives as a photo (run 15). OCR may slip on a letter of a name in the dialog or the bubble (it read `line-desktop-test.tt`); the name check allows one slip per 12 letters and digits of a name, and shorter names must read exactly.

### Through LINE's file picker (`--via picker`, the old way)

Live runs failed in the picker on a busy Mac: every System Events question to it took 5 to 6 s, and finding a row in a folder of 229 items ran past the 15 s limit (all safely: nothing was sent). It is kept as it was:

1. Opens the chat and checks its title. Reads the bottom of the chat (OCR), to tell new file bubbles from old ones.
2. Clicks the file icon under the input box. The picker opens in the folder it was last used in, and is never moved from there (in run 5 its folder menu and sidebar failed). The tool reads the folder's name through System Events (`native/panel.applescript`, a time limit on every call) and finds it on disk: the folder it found last time, the files' own folders and the folders around them, Downloads, Desktop, Documents and home. If it cannot tell which folder that is, it cancels and stops with `PANEL_FOLDER_UNKNOWN` (`details.shown` is the name it showed).
3. Makes a new folder there, `_line-desktop-send-<id>`, and copies each file into it under its own name (checked against the original). The folder also holds a `.gitignore`, so a git repo around it (an automatic backup) never commits a copy.
4. Finds that folder's row in the picker's list without reading a long list whole: the list's two ends first (the folder is the newest entry, and `_` sorts before letters and digits), then a halving search by name. Only if that fails (a list sorted by kind, say) is the list read in parts of 40 rows, for at most 15 s. `picker.lookup` says how long it took (`ms`) and how many rows were read.
5. Opens the folder with one double click. The helper posts it only while the row under the pointer shows the folder's name, so a list that moved can never turn it into an Open of someone else's file. It is never repeated: a picker that does not show the folder afterwards is cancelled (`PICKER_FOLDER_NOT_OPENED`).
6. Selects exactly the staged files (each click again only on a row showing that name), checks the selection is exactly those names, then clicks Open.
7. LINE asks nothing for a file it takes. For a format it does not take, it offers to zip the file ("Compress and send the file?"): the tool declines (the recipient would get a zip, not the file under its name) and stops with `FILE_UNSUPPORTED`. If LINE refuses a file (too large, in use, a limit), the tool closes the message and stops with `FILE_REJECTED`.
8. Waits up to 20 s for a new file bubble with each name at the bottom of the chat. None: `SEND_UNCONFIRMED`, with a picture of the chat in the log dir.
9. Deletes the staging folder, whatever happened: after the send (2 s later, a second more per MB, so LINE has read the files), after a cancel, after any failure. Only what it made goes, and the `.DS_Store` the picker may leave; anything else in the folder is left and named in `staged.left`.

- Output: `files`, `via: "picker"`, `picker` (`folder`, `via`, `lookup`), `confirmed` (`bubble`: the names seen, `ms`), and `staged` (`folder`, `removed`).
- Any failure cancels the picker before the command ends, unless the user came back (then nothing is touched, and `details.panel` says so). A file that was not staged is never selected.
- If the picker is not in list view, it stops with `PICKER_VIEW`: ask the user to switch the picker to list view once (it remembers).
- `--dry-run` does everything up to the checked selection, then cancels the picker and deletes the folder. Nothing is sent.

## 5. Add a friend

```bash
LD add-friend --id @shopid --until-popup                      # reads the popup, closes it; adds nothing
LD add-friend --id @shopid --key "job-add-shopid" --log-dir "$JOB/_private/line"
```

- Adding sends a friend request in the user's name: only with the calling workflow's approval. For a new company, look at the name with `--until-popup` first: the popup shows who the ID belongs to.
- Verified for official accounts (IDs with `@`). For a personal account pressing Add is still experimental: refused without `--experimental`.
- The tool presses the word "Add" in the popup (`method`: `ax`, or `ocr` when read from the screen), and looks for LINE's green (`colour`) only when it reads no such word. `"status": "added"` comes only after the link opens the account's chat instead of the popup.
- `ADD_BUTTON_NOT_FOUND`: nothing was pressed; the same key may try again.
- A CAPTCHA stops the tool (`CAPTCHA`, left on screen). Never solve it. LINE shows one after about 10 adds in an hour; the user adds the rest by hand.
- Personal accounts (IDs without `@`) ask which profile to use: pass `--profile "<profile name as LINE shows it>"` only if the workflow says which; otherwise it stops with `PROFILE_CHOICE`.
- `"status": "already-friend"` means nothing was needed. Some links show "User not found." on the Mac (`USER_NOT_FOUND`): the user adds the account on a phone and it syncs.

## Batches: stop at the first problem

- After a `stop: true` error, do not go on to the next chat. Report it to the user.
- `CAPTCHA`, `RATE_LIMIT`, `UNEXPECTED_DIALOG`, `SEND_UNCONFIRMED`, `PICKER_STILL_OPEN` and `SEND_DIALOG_STUCK` (and any error after the send step, such as `FILE_UNSUPPORTED` or `FILE_REJECTED`) also write a halt file in the log dir: every later send with that log dir answers `HALTED` until the problem is fixed **with the user** and someone runs `LD clear-halt --log-dir …`.
- `UNCERTAIN_PREVIOUS`: an earlier attempt with this key may have sent (Enter was pressed, the outcome is unknown). Read the chat, then record what happened: `LD resolve --log-dir … --key K --outcome sent` (or `not-sent`, which allows a retry).
- `LD status --log-dir …` lists the keys and any halt.

## Other errors

| Code | Do |
|---|---|
| `WRONG_CHAT`, `CHAT_NOT_FOUND` | Nothing was typed. Check the title as LINE shows it (`LD list-chats --query …`), spaces included, or open by `--id` with `--expect-title`. `details.seen` lists the names the search showed (for `WRONG_CHAT`, the title of the chat that is open); `details.more: true` means more chats matched than LINE lists before "See more": pass the full title. |
| `SEARCH_FAILED` | The chat-list search box could not be found, focused or cleared; nothing was typed. Open by `--id` with `--expect-title`. |
| `NOT_FRIEND` | The link opened the Friend search popup for someone who is not a friend (closed again). Add the friend first, with approval. |
| `INPUT_NOT_EMPTY` | The chat already has a draft. Nothing was changed. Tell the user. |
| `TEXT_MISMATCH` | The input box did not hold the exact text; Enter was not pressed and the box was cleared. |
| `CHAT_MENU_NOT_FOUND`, `SAVE_ITEM_NOT_FOUND`, `SAVE_PANEL_NOT_OPEN` | Nothing was saved, and the menu was closed. Use `read --ocr`, and look at the pictures in the log dir. |
| `PANEL_FOLDER_UNKNOWN` | The file panel showed a folder the tool could not find (`details.shown`), or did not list the staging folder made there; it was cancelled, nothing was sent or saved, and no staging folder was left. Tell the user which folder it showed. |
| `PANEL_FOLDER_TRACKED` | The save panel showed a folder a git repo tracks; nothing was saved. Ask the user to save one chat by hand into Downloads, so the panel opens there. |
| `SAVE_PANEL_UNEXPECTED`, `EXPORT_NOT_FOUND` | Stop and tell the user (the panel was cancelled, or the export is in a folder that was not searched: `details.searched`). |
| `READ_EMPTY` | No messages in the saved chat (or on screen with `--ocr`). Try `read --screenshot`. |
| `CLIPBOARD_RESTORE_FAILED` | Tell the user the clipboard may have lost what it held. |
| `UI_NOT_FOUND`, `TITLE_UNVERIFIED`, `ATTACH_BUTTON_NOT_FOUND` | LINE's layout changed. Run `LD ax-dump --log-dir …` and fix `lib/ui-map.js`. |
| `EXPERIMENTAL` | The path has not passed a live test (`details.unverified`). Use a verified path, such as `read --ocr`. |
| `NOAUTOMATION` | The app running the agent may not control System Events (file panels). See "Permissions". Stop. |
| `PANEL_SCRIPT_FAILED`, `PICKER_BUTTON`, `PANEL_NO_NAME`, `PICKER_SELECTION_MISMATCH` | The file panel (Save chat, or `send-files --via picker`) did not behave as expected. `details.panel` says whether it was cancelled; check LINE on screen. |
| `PICKER_FOLDER_NOT_OPENED`, `NOT_TARGET` | The picker did not open the staging folder, or the row under the pointer did not show the expected name, so nothing was clicked there. The picker was cancelled and nothing sent. Check LINE on screen; if it repeats, tell the user. |
| `FILE_UNSUPPORTED` | LINE does not send this file type as it is and offered to zip it; the offer was declined. With `details.phase: "drop"` nothing was sent; otherwise read the chat, then `resolve`. To send it anyway, zip it yourself and send the `.zip`, with approval. |
| `FILE_REJECTED` | LINE refused the file (`details.texts` says why: too large, in use, a limit). With `details.phase: "drop"` nothing was sent; otherwise read the chat, then `resolve`. Tell the user. |
| `SEND_UNCONFIRMED` (send-files) | Send (or Open) was clicked, or LINE sent without asking, but no new bubble for the file showed, or the dialog stayed open after Send. Look at the picture in the log dir and the chat, then `resolve`. |
| `SEND_DIALOG_OPEN` | LINE already showed a "Send files" dialog (maybe the user's); nothing was dragged or clicked. Ask the user to close it. |
| `DROP_REFUSED`, `DRAG_FAILED`, `SEND_DIALOG_MISSING` | The drop opened no "Send files" dialog; nothing was sent (`details.drop` says how the drag ended). Check LINE on screen and try again; if it repeats, tell the user. |
| `SEND_DIALOG_MISMATCH`, `SEND_DIALOG_UNKNOWN`, `SEND_BUTTON_UNSAFE` | The dialog after the drop was not the expected one (or its Send button not where it may be clicked); it was closed without sending. Look at `details` (OCR text, and the picture in the log dir) with the user, and recalibrate `lib/ui-map.js`. |
| `SEND_DIALOG_STUCK` | A dialog with a Send button is still on screen and could not be closed. Tell the user at once; never press Send. |
| `TIMEOUT` | The helper (`line-ax ocr`, a screen read) did not answer in 30 s; nothing was sent. On 9 Dec 2026 the cause was a full disk (6 GB free): macOS purged the Neural Engine cache, so every text read compiled its model again and took 1 to 2 minutes, worse while other jobs loaded the Mac. Check `df -h /System/Volumes/Data` and free space, then retry when the Mac is calmer. On 25 Dec 2026, with 110 GB free, macOS was compiling the model again (`ANECompilerService` in the process list): one read took 59 s and the next 0.8 s, so with space left, wait a minute and try again. The limit is in `lib/macos/ui.js` (`ocrRect`). |

All codes and actions are in `lib/errors.js`.

## Permissions

The tool needs these permissions for the app that runs the agent:
- **Accessibility**: to read LINE's controls, click, type and drag.
- **Screen Recording**: LINE shows chat titles, list rows, menus and dialogs only as pictures, so the tool reads them from the screen (Apple Vision OCR). The pictures are deleted at once; only `read --screenshot`, a failed `read` and a failed `send-files` keep one, in your log dir.
- **Automation of System Events** (file panels only: Save chat and `send-files --via picker`; the drag and drop needs none).

If `guard` says `NOPERM` or `NOSCREEN`, or a command says `NOAUTOMATION`, stop and ask the user to:
1. Open System Settings > Privacy & Security > Accessibility (for `NOPERM`), Screen & System Audio Recording (for `NOSCREEN`) or Automation (for `NOAUTOMATION`: System Events under the app that runs the agent).
2. Turn on the app that runs the agent. If it is already on, turn it off and on again.

Never click a macOS permission prompt yourself, and never try to work around one.

When the lid is closed or the Mac is locked, everything looks broken (no windows, black screenshots). That is `LOCKED` or `DISPLAY_ASLEEP`, not lost permissions: the guard tells them apart.

## Live tests so far

- 13 Nov 2026: `guard` (lock, sleeping display, idle, permissions), LINE's accessibility tree, opening a chat by link with the title read by OCR.
- 15 Nov 2026, run 4 (LINE 26.5, English): `read --ocr`, `send-text` to Keep Memo by title, `guard`, and the "already your friend" check of `add-friend --until-popup` passed. Save chat, the Chats button and `send-files` failed; they were rebuilt and stay experimental until a live test passes.
- 15 Nov 2026, run 5: opening a personal account's chat by ID through the Chats button passed (now verified). Save chat and `send-files` failed while steering the file panel to a folder (the save panel's folder could not be read; a System Events call on the picker hung). Both were rebuilt to leave the panel where it is.
- 15 Nov 2026, run 6: Save chat passed (now verified): the export was saved in Downloads, found there, moved into the log dir and parsed (LINE 26.5's space-separated layout). `send-files` found the picker's folder and staged the copy, but reading the picker's rows through System Events ran past 10 s; the picker was cancelled, the copy deleted, nothing sent. It was rebuilt to stage the files under their own names in a folder of its own and to read only a few rows (section 4), and stays experimental until a live test passes.
- 15 Nov 2026, run 7: not run. The Mac stayed locked through the 10-minute guard wait, so `send-files` is still untested live.
- 15 Nov 2026, later picker runs: on a heavily loaded Mac (load average about 22 on 8 cores, swap nearly full) every System Events or AX question to the picker took 5 to 6 s, and finding the row in a folder of 229 items ran past the 15 s limit. Each run failed safely; nothing was sent.
- 15 Nov 2026, by hand (the user): pasting a file (⌘V) only offers to paste it as "Text" (its name) or "Image"; dragging it from Finder onto the open chat opens LINE's "Send files" dialog (a title, an X, a row per file with its size, a green "Send (N)" button) and sends the real file under its name. `send-files` now drags by default and stays experimental until a live test passes; the picker stays as `--via picker`.
- 16 Nov 2026, run 8: `send-files` stopped before the drag (`DRAG_COVERED`). The helper took the front of the window list for the window under the pointer, and Notification Center keeps a layer that lets clicks through over the whole screen. The helper now asks the window server where a press would go.
- 16 Nov 2026, run 9: the drag went through and LINE opened its Send files dialog. The dry run stopped on the name check: OCR read `line-desktop-test.tt`, and chat text beside the dialog was taken for rows. The dialog was closed with its X; nothing was sent.
- 16 Nov 2026, run 10: `send-files` by drag and drop passed (now verified). A dry run with a .txt, one real send of it to Keep Memo (the dialog checked, "Send (1)" clicked once, the file bubble seen by OCR about 1 s later), and dry runs with a .png and a .pdf (the same Send files dialog, each closed with its X).
- 29 Nov 2026 (LINE 26.6.0, installed 22 Nov; the earlier runs were on 26.5): `guard`, `ax-dump` and a read-only title search passed; `open-chat --chat "Keep Memo"` failed with `CHAT_NOT_FOUND` on the full account (a stale cached path, since fixed, and rows missing from accessibility). What 26.6 changed: chat-list cells now carry their text in the AX tree (`AXCell` title, `<name>, <preview>, <date>`; a group adds `<N> people, <unread>`), and the chat header shows its title as a button; a search draws header rows (`Chats, 8, Close list`) and a "See more" row. A scratch script that typed a name into the search box and read the result rows by OCR found the chat titles of ten contacts without opening a chat; a chat title is the first line of a row's text cluster, and a long one ends in an ellipsis.
- 29 Nov 2026, run 11 (LINE 26.6.0, the user's full account): passed, so search by title is verified on 26.6. `list-chats` read the Chats sections of five queries; `open-chat --chat "Keep Memo"` opened it through the search (`row: "screen"`) after another chat; `read --ocr`, `send-text --dry-run` and one real send to Keep Memo; `send-files --dry-run` (26.6's Send files dialog, closed with its X) and real sends of the same .txt to Keep Memo. Found and fixed on the way: the element under a search row has a blank role or is the list itself; OCR reads icons beside the header's title ("D Keep Memo G"); "No results found." comes under the query in quotes; and the newest file bubble gets a "Save | Save as... | Share" row. The first two real file sends arrived but ended `SEND_UNCONFIRMED`: the same file had been sent before, so as the new bubble came in an old one scrolled out and the counts tied. A bubble whose time is the minute of the send now counts as new; the third send was confirmed in 0.7 s. The first two were resolved as sent from their pictures.
- 26 Dec 2026, run 12 (LINE 26.7.0, installed 18 Dec; an external display): `add-friend` passed for three official accounts the user had approved, each `added` with `method: "ocr"`, then for each one real `send-text --id` and one `read --id --ocr --screenshot`. Found and fixed on the way: LINE 26.7 names one label of the Friend search popup to accessibility ("Phone number") and nothing else, so the tool took that for the whole popup and never read the picture; and on the external display the Add button's green was too far from LINE's for the colour search, so the tool now presses the word. Before the run, after the window server had crashed that evening, every app's windows read as apps to accessibility; the tool called that `NOLINE` (now `AX_STUCK`), and it cleared once the display had gone off for 4 minutes and come on again.
- 27 Dec 2026, run 13 (LINE 26.7.0, an external 1x display): two approved texts and a .pptx went out by `--chat` title. Found and fixed on the way: a full Chinese title, coloured by the search, was read with one to five characters wrong at every size (fewest at three times), so its chat was not found; and in 2 of 12 opens LINE reported the row as a button 71 points high and as wide as the list, which was refused. With the fix, 16 of 16 opens by title found the right chat, half of them through a `near` row. Also fixed: an open chat whose name had one or two characters more than the title passed for it.
- 27 Dec 2026, run 14 (LINE 26.7.0, an external 1x display): `send-files` with an `.mp4` to Keep Memo. LINE sent both films (58 s, 14 MB; 138 s, 55 MB) as videos that play in the chat, but the tool ended `SEND_UNCONFIRMED` each time, since such a bubble shows no file name. With the check by length, the next send was confirmed after 169 s; on the way LINE's upload had stood at 84% for about 50 s with its connection broken, and gone on by itself. An attempt before it had stopped with `NOT_LINE` on LINE's own window, nothing sent: for a moment macOS gave no bundle ID for LINE's process, so the helper now asks the program's path too.
- 28 Dec 2026, run 15 (LINE 26.7.0, an external 1x display): three approved `.jpg` files arrived in a vendor's chat as one album, but the tool ended `SEND_UNCONFIRMED`, since LINE shows no name for a picture; resolved as sent from the screenshot. With the check by time and row of actions, sends to Keep Memo were confirmed in 1 to 3 s: two `.jpg` files (one album), a `.png` alone, and a `.jpg` with a `.txt`. Until then this file said that a PNG goes as a file under its name: that came from a dry run, which shows only the dialog. Also seen: LINE 26.7 shows the row of actions under every file and picture, not only the newest.

## For maintainers

`LD ax-dump --log-dir <private dir>` saves LINE's accessibility tree with chat names and messages replaced by their length (`--show-text` keeps them; never commit that).
