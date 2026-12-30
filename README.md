# jstack

Agent skills from Joffree AI, with the code and static content that go with them, shared in public. A skill is a folder that teaches an AI coding agent one job: a `SKILL.md` that says when to use it and how, with the code and the tests it needs. They work with Claude Code, Codex, OpenCode, Pi and Antigravity.

| Skill | What it does |
|---|---|
| [`line-desktop`](skills/line-desktop/) | Reads chats and sends approved texts, files, photos and films in LINE. It has two tools. One works in LINE's Android app on a virtual tablet, on a Mac, Linux or Windows, at any time, also while you use the computer or it is locked. The other drives LINE's Mac app with the mouse, for older messages and new friends. |

## Use a skill

Copy its folder to where your agent loads skills from:

- `~/.claude/skills/<name>` for Claude Code;
- `~/.agents/skills/<name>` for Codex, OpenCode, Pi and Antigravity.

Each skill's own `README.md` says what else it needs. For `line-desktop`: Node 24, then Android's command-line tools and Java 17 for the virtual tablet, or a Mac with LINE for Mac and Xcode's command line tools for the Mac app.

## About this repository

- **It is a read-only copy.** A tool writes it from Joffree AI's own repository whenever a skill listed for sharing changes, and nothing else changes it. It accepts no pull requests: the next sync would overwrite them.
- **What is left out is left out on purpose.** The tool leaves out files that are for Joffree AI's own use, and rewrites the names and paths in the rest, so each skill reads on its own.
- **License:** [MIT](LICENSE), Copyright (c) 2026 Joffree AI.
- **Not affiliated.** LINE is a trademark of its owner. These skills are independent of LINE and are not endorsed by it. A skill that drives another company's app does what a person would do on its screen: use it only with accounts you own, and read that app's terms of use first. LINE's terms restrict automation, and LINE may close an account that breaks them.
