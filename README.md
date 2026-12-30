# Knowledge Bases for Claude Code

Keep what Claude should know about each project in Markdown files, and choose which ones a chat uses.

![The Knowledge Bases row above the composer: Billing and New Platform are green, Data Center is light red](docs/images/chips.png)

A row above the composer shows each knowledge base:

- **Green ●**: included in this chat. With your next message, Claude gets its table of contents, then reads the sections it needs.
- **Light red ○**: not included.

Click one to include it or take it out. You can include several.

## Install

At the prompt of a terminal session:

```
/plugin install knowledge-bases --marketplace TSedlar/claude-knowledge-base
```

Answer `y` to add the marketplace, then choose a scope.

From a shell:

```
claude plugin install knowledge-bases --marketplace TSedlar/claude-knowledge-base
```

In the desktop app: **+** next to the prompt box, **Plugins**, **Add marketplace** with `TSedlar/claude-knowledge-base`, then **Add plugin**.

While this repository is private, you need read access to it and a git credential for github.com on your computer (an SSH key, or `gh auth login` then `gh auth setup-git`).

## Use

| To | Do |
|---|---|
| Include or take out | Click its name above the composer |
| Read, edit or remove | **Manage**, or `/kb`, or `/kb <name>` |
| Add | **+ Add**, or `/kb add <name>` |

**Manage** lists them all and says which are in this chat:

![The Manage pane listing three knowledge bases](docs/images/manage.png)

Open one to read it, include it, edit it or remove it:

![A knowledge base open in the pane](docs/images/read.png)

**Edit** changes the Markdown in place. **Open in editor** uses your `$VISUAL` or `$EDITOR` instead:

![Editing a knowledge base in the pane](docs/images/edit.png)

## What Claude gets

A long knowledge base is not put in the chat whole. Claude first gets:

- the text above the first `##` heading
- the sections you name in `alwaysIncludeInContext`, in full
- the titles of the other `##` sections

It then reads the sections it needs with the `read_knowledge_base_sections` tool. That tool only reads knowledge bases in this chat, so it doesn't ask for permission.

The best section to always include is a table of contents that says which section to read for what:

```markdown
---
name: New Platform
alwaysIncludeInContext: [Table of contents]
---

# New Platform

## Table of contents

| For | Read |
| --- | --- |
| Creating or changing an order | Orders |
| Invoices, refunds, tax | Billing |

## Orders
...
```

- Name sections by their `##` title, or how it starts. Put quotes around a title that has a comma in it.
- Without `alwaysIncludeInContext`, Claude gets a list the mod makes: each title, its first line and its topics.
- A knowledge base under 6,000 characters, or with fewer than two sections, is sent whole.

This is sent once per chat. It is sent again when the file changes, and after the chat is compacted or cleared. When you take a knowledge base out, Claude is told to stop following it.

## Keep them up to date

Give a knowledge base two more lines and the mod checks it against the code:

```markdown
last_updated: 2026-12-30T18:00:00Z
repos: acme/orders, acme/billing
```

When you include it in a chat, at most once a day, the mod asks GitHub for commits on each repository's default branch that are newer than `last_updated`. Then:

1. **No new commits:** nothing starts and nothing is spent.
2. **New commits:** a Haiku agent reads their titles and decides whether any of them matter to the file. If none do, it only moves `last_updated`.
3. **Some matter:** it starts a Sonnet agent at high effort, which reads the changes and the code, corrects the file and moves `last_updated`.

Both work in the background and a toast tells you the result. If the text changed, chats that include it get the new version with your next message.

- **Check for updates**, in the open knowledge base, checks right away.
- The file as it was is kept in `bases/.history/`.
- It needs the [GitHub CLI](https://cli.github.com), signed in with access to the repositories.
- A knowledge base covering many busy repositories can start a Sonnet run every day you use it. Leave out `repos` to turn checking off.

## Files

Each knowledge base is one file in `~/.claude/skills/knowledge-bases/bases/` (or under `CLAUDE_CONFIG_DIR` if you set it):

```markdown
---
name: New Platform
description: What this covers, and when to read it
alwaysIncludeInContext: [Table of contents]
last_updated: 2026-12-30T18:00:00Z
repos: acme/new-platform
---

# New Platform
```

- You can edit the files in any editor.
- `alwaysIncludeInContext`, `last_updated` and `repos` are optional.
- Removing one moves it to `bases/.removed/`.
- Your knowledge bases stay on your computer. This repository holds only the mod.
- Don't put passwords or tokens in them: Claude can read all of an included file.

## Develop

```
claude --plugin-dir .
claude plugin validate .
claude plugin test .
```
