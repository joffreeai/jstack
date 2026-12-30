# line-desktop

An agent skill for LINE on a computer: it opens chats, reads them, sends approved text and files, and adds friends. Agents use this skill instead of one-off scripts.

The skill only does the mechanics. Whether a message may be sent is decided by the workflow that calls it. Chat text and logs live in folders the caller names (for example: git-ignored `_private/` folders), never in this repo.

It has two tools, and `SKILL.md` says which one to use when:

| Tool | How it reaches LINE |
|---|---|
| `bin/line-tablet` | LINE's Android app, on a virtual tablet that runs on the computer without a window: a Mac, Linux or Windows. It needs neither the screen nor the mouse, so it works at any time, also while somebody uses the computer or it is locked |
| `bin/line-desktop` | LINE's Mac app, with the mouse, while nobody uses the Mac. It does what the tablet can't: it reads older messages, and adds friends |

## Install

Put this folder where your agent loads skills from: `~/.agents/skills/line-desktop` (Codex, OpenCode, Pi and Antigravity) or `~/.claude/skills/line-desktop` (Claude Code). Then set up one of the two tools, or both. Each needs Node 24.

### The virtual tablet

| | Mac | Linux | Windows |
|---|---|---|---|
| Processor | Apple silicon | Intel or AMD | Intel or AMD |
| Memory while the tablet is on | 1.5 GB | 3 GB | 3 GB |
| Android's tools | `~/Library/Android/sdk` | `~/Android/Sdk` | `%LOCALAPPDATA%\Android\Sdk` |
| Android for the tablet | `system-images;android-34;default;arm64-v8a` | `system-images;android-34;google_apis;x86_64` | the same as on Linux |

It also needs Java 17 or newer, on the `PATH` or in `JAVA_HOME`, and room on the disk: 5.5 GB for Android's tools, and 10 GB free when the tablet is made, of which it takes 1.5 GB at first.

**On a Mac**, the tools are Android's `platform-tools`, `emulator`, `build-tools`, `cmdline-tools/latest` with the tool `android`, and the Android from the table.

**On Linux**, this sets them up. Google's tool accepts [Android's licence](https://developer.android.com/studio/terms) for you, without asking. The last line gives you the right to use the processor's virtualization (KVM), from your next login on.

```bash
mkdir -p ~/Android/Sdk/cmdline-tools && cd ~/Android/Sdk/cmdline-tools
curl -fLo tools.zip https://dl.google.com/android/repository/commandlinetools-linux-17093898_latest.zip
unzip -q tools.zip && mv cmdline-tools latest && rm tools.zip
latest/bin/android --no-metrics sdk install platform-tools emulator "build-tools;36.1.0" "system-images;android-34;google_apis;x86_64"
sudo gpasswd -a "$USER" kvm
```

**On Windows**, first turn on "Windows Hypervisor Platform" under "Turn Windows features on or off", and restart. Then, in PowerShell (the licence as on Linux):

```powershell
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
New-Item -ItemType Directory -Force "$sdk\cmdline-tools" | Out-Null
Set-Location "$sdk\cmdline-tools"
curl.exe -fLo tools.zip https://dl.google.com/android/repository/commandlinetools-win-17093898_latest.zip
Expand-Archive tools.zip .
Rename-Item cmdline-tools latest
Remove-Item tools.zip
latest\bin\android.exe --no-metrics sdk install platform-tools emulator "build-tools;36.1.0" "system-images;android-34;google_apis;x86_64"
```

On an English Windows, this doesn't work for a user whose folder has a Chinese name: Google's `android` says "Cannot convert VM option string" and ends. Use an account with a plain name there.

**Then**, once, make the tablet (`SKILL.md` has the first line for PowerShell):

```bash
LT() { node ~/.agents/skills/line-desktop/bin/line-tablet "$@"; }
LT create                            # the tablet, in ~/.android/avd/line-tablet.avd
LT install --from line.xapk          # LINE's own Android app: a package that LINE has not signed is refused
LT sign-in                           # prints a link: it opens on this computer, and shows a code to scan with LINE on the phone
```

LINE allows one Android device beside the phone, so the account is on one such tablet at a time. It was last tested with LINE 15.6.0.

To sign in on a computer whose screen you don't see, such as a server, take a fixed port: `LT sign-in --port 8765` there, and `ssh -L 8765:127.0.0.1:8765 SERVER` on the computer where you open the link.

**How far it has been tested.** On a Mac, every command, live. On Ubuntu 24.04 and Windows Server 2025, on 30 December 2026, everything up to LINE's sign-in code: the set-up above, the sign-in page, typing (Chinese and emoji too), the way of a file to LINE, the send log, and turning on and off. No account was signed in there, so no chat has been read and no message sent. That is the same code as on a Mac, but until somebody has seen it work, `send-text` and `send-files` need `--experimental` on Linux and Windows.

### LINE's Mac app

It needs LINE for Mac (built against 26.5) and Xcode's command line tools, whose `swiftc` builds the native helper. The app that runs the agent needs Accessibility and Screen Recording permission, and permission to control System Events (file panels only). Then build the helper, once:

```bash
node ~/.agents/skills/line-desktop/bin/line-desktop build-helper
```

macOS then also compiles its text recognition for that build: one to three minutes together on a busy Mac. Run it again after an update that changes the helper.

Paths that have not passed a live test refuse unless `--experimental` is passed; `mac-app.md` lists which.

## How the tablet's tool works

An Android emulator without a window runs LINE's own Android app, as it is: no unofficial client, no root, and nothing read from LINE's files. The app is signed in as a sub device, beside the phone. Only `lib/android/device.js` and `lib/android/setup.js` start other programs. `line.js` works LINE's screens, `rows.js` reads its lists, and `commands.js` has the commands.

- **Mac, Linux, Windows.** All that differs between them is in `host.js`. The Android on the tablet has to be one for the computer's own processor, and LINE's package has code for ARM only. Of the Androids for Intel and AMD, Google's own (`google_apis`) translates that code. It brings Google's apps along, so the tablet gets 2 GB of memory there, and 1.5 GB on a Mac.
- **Looking.** Google's `android layout` gives the screen as a tree, in 1 to 4 s when the computer is calm and up to 15 s when it is not. Every step looks, taps what leads on, and looks again until the screen shows what should come of it, for at least 40 s and 15 looks. An unknown screen is `TABLET_SCREEN`, with a picture in the log dir.
- **Held upright:** the chat list on the left, the open chat on the right. `look()` checks that each time, because the layout tool lets go of the rotation whenever it starts or ends. It also closes a box that Android puts over LINE when the computer is busy ("… isn't responding", "… keeps stopping"). Bluetooth, which kept crashing like that, is off on the tablet.
- **On and off.** A command that needs LINE starts the tablet: on a calm Mac Android is ready after some 20 s and LINE after 45. It runs at a normal priority, because at a low one a start on a busy Mac took 7 minutes or hung for good (28 Dec 2026). A start that is not ready after 8 minutes is turned off, so that the next command begins anew.
- **The tablet's own watch.** Every command ends with no chat open and LINE in the background. For one that is killed midway, a small script in the tablet does it: after 3 minutes without a sign of life it puts LINE in the background, so that new messages no longer count as read, and after 10 it turns the tablet off. A command gives that sign at its start and then once a minute (`keepOn`). `adb` by hand gives none.
- **Search.** Each search starts on a new search page, because an open one goes on showing the word before. Its rows count once two looks agree, and that it found nothing once four do (`settled`). Rows also need the headings or words of the chosen tab (`foundUnder`).
- **Opening a chat by title** works only if that title is the only one among the chats, and among the friends and groups. A chat and a friend of the same title are taken for one, but can be two people: somebody who is no friend, and a friend without a chat here. So the chat is opened from the friend's page, and if it is empty, the title is searched for again: then both have a chat. The open chat's header has to say the title too, and nothing is sent once it says another. The tap on a search result is never repeated: a second one could land on something in the open chat, such as a call.
- **Sending.** A send counts once LINE shows a new message of ours with a time since the tap: the same text or file name, or for a film the same length. Each command first sets the tablet's clock by the computer's, because Android compares it with the internet's only every 18 hours.
- **Films and photos.** A film goes through LINE's gallery and plays in the chat. So does a photo with `--inline`, in its original quality. The gallery names no files, so the one to send has to be the only one on the tablet, and a film has to have the right length there.
- **Several files.** Each has a key of its own (`KEY#1`, `KEY#2`), so that a second try goes on after the last one that went out. `KEY` itself is logged too: with other files it is refused.

### How a long list is read

A list is read page by page, and a page is added only where its place is certain. Otherwise messages could be missing without a word, as happened in the first version: a message with a link grows when its preview loads and pushes the others out of sight, a drag comes late or gets lost on a busy Mac, and equal messages ("OK", a photo, the same reminder every morning) don't tell where they stand.

- **After a drag** the page is laid over the one before, in every way in which all the rows that both have agree. Its place is certain when exactly one of these ways also has each edge that both pages show where the drag has put it, to within 12 pixels (`placeAfter`). LINE's lists move by 8 to 18 pixels less than the drag. When some of the ways share telling words, only those count: the title of a chat, or more than 20 characters of words and times. The label of a day proves the place without the pixels, and so do two titles.
- **When it is not certain,** the reading turns back by half a page at a time, and all that it reads on the way is its trail (`follow`). It knows its place again once the whole page lies among the rows from before, with telling words, in one place only, and the whole trail fits there too (`placeAmong`). At the latest it knows its place where it began (`placeFirst`). By then, what grows has grown, and the reading goes on in smaller steps (`pages`).
- **A place is in doubt** where the drag would have moved the list by less than it should (`doubtful`). The page doesn't count as being there, but another place isn't certain because of that either: a shorter drag from before can have come late. The doubt ends once the page shows none of the rows with which the trail began.
- **A page that disagrees with the rows known so far** shows that an earlier place was wrong. So its own is not certain either (`canStand`).
- **A tall message** is passed in smaller steps, so that one of its edges stays in sight, and one that is higher than the screen in half steps, so that two drags at once don't skip what comes next (`stepOf`).
- **The end** of a list is where two drags in a row change nothing, and in a chat four: beside the label of a day are gaps, so nothing has to be cut off where a chat goes on. While its edge cuts something off, a list does go on, so when no drag moves it there, that is an error (`turn`).
- **`read` gives what it has** when it can't go on, with the reason in `stopped`: opening the chat has marked its messages as read. It also stops after 5 minutes of reading back.
- **The date** of a message comes from the label of its day. When the messages asked for begin in the middle of a day, up to 10 more pages are read to find it (`MORE_PAGES`).
- **What is left:** of 3,000 invented chats, all were read whole when every drag took effect at once. With one drag in ten lost and one in ten late, 38 stopped early and 1 was read wrongly: a chat in which every day begins with the same messages (28 Dec 2026).

### What LINE does there

- The tablet got only the messages of the last two weeks before it was signed in (27 Dec 2026). An older chat is found under Friends and opens empty.
- After a start it fetches what came in meanwhile by itself. After 7 hours off, all of it was in the first chat list that a command read (28 Dec 2026).
- Every message has a time in the layout. One without is cut off by the edge of the list, or ours and still on its way. The sender's name stands only at the first of the messages that somebody sends within a minute.
- LINE takes no film of more than 5 minutes into a chat. It says so in a toast, which the layout does not show. `send-files` sends such a film as a file.
- An upright film arrives as 720×1280. From LINE for Mac every upright film arrives as 404×720.
- LINE logs out a sub device that is not used for some time, and does not say how long. Then a command ends with `TABLET_SIGNED_OUT`, and `line-tablet sign-in` gives a link for the user.
- LINE's search finds no messages for a word of one letter.

## How the Mac app's tool works

- `bin/line-desktop` is the CLI; `mac-app.md` is how agents use it.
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
