# Vitals Bar

A two-line bar above the Claude Code prompt that keeps the session's vital figures in view,
laid out as five columns, each top item centred over the one below:

| | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| **top** | project | model · effort | git branch, changed files, +/− lines | session time | cost so far |
| **bottom** | context bar and % | tokens used / window, replies left (`~16 left`, an estimate) | prompt cache countdown and hit rate | 5-hour limit and reset | 7-day limit and reset |

- Context turns yellow, then red as it fills; from 80 % a `/compact` warning takes the place
  of the replies-left estimate.
- The cache column counts down until the prompt cache expires; once it is cold (✕) it shows how
  much the next prompt will write again.
- Every figure has a fixed place: nothing shifts as numbers change, only the context bar fills.
- Nothing is ever hidden: all five columns always show, about 92 characters wide, so they fit
  a narrow desktop window as well as a terminal.
- The bar draws on its own dark ground, so it reads the same under a light or a dark theme.
- Nothing to set up: it starts with the next session after install.

## Zero token cost

**Vitals Bar does not use a single token.** It never talks to the model: it adds nothing to
your prompts or to the system prompt, changes nothing in what is sent, and makes no model
calls of its own. Your context window and your plan limits are exactly what they would be
without it.

## How it works

Vitals Bar is a Claude Code plugin that only *listens* and *draws*:

1. **It listens.** As each answer finishes, Claude Code already knows the model used, how
   many tokens the request read from and wrote to the prompt cache, how full the context is,
   what the session has cost and where your plan limits stand. The bar picks up those figures
   as they pass by, without altering them.
2. **It looks at git locally.** It runs two read-only git commands in the project folder to
   count changed files and lines (details below).
3. **It draws.** The two lines are rendered on your machine above the prompt, in the terminal
   or the desktop app. A one-second clock keeps the session time and the cache countdown fresh.

Nothing leaves your machine: no network requests, no telemetry, no files of its own.

## What it runs, reads and sends

**Programs it runs.** Only `git`, and only these two read-only commands, in the folder the
session works in:

- `git -C <project folder> status --porcelain=v1 -b`: the branch name and the changed files
- `git -C <project folder> diff HEAD --numstat`: the added and removed lines

They run when a session starts and after each answer, and also after tool calls and every
20 seconds, those two at most once every 8 seconds. If git is missing or the folder is not a repository,
the bar shows "no git" and runs nothing else.

**What it reads.** The session's folder path and the figures Claude Code already keeps for
the session: the model name,
each request's effort and token counts (prompt-cache reads and writes), the context fill, the
session's cost and the plan-limit percentages with their reset times. It reads no settings,
no files, no keys and no environment variables.

**What it sends.** Nothing, to anyone. It makes no network requests and has no telemetry.

**What it changes.** Nothing. It watches each model request only to read its token counts
after the request has finished: the request and Claude's reply pass through untouched, and it
adds, removes or changes no tool calls. Around tool calls it only notes that files may have
changed, so git is looked at again; the call itself is untouched. It adds nothing to the
system prompt.

**What it keeps.** Only the figures it shows, in the session's own memory; they are gone when
the session ends.

## Install

Vitals Bar is not in the official plugin directory, so searching the plugin list finds nothing.
Add its marketplace first, then install the plugin, from a shell (not a Claude chat):

```
claude plugin marketplace add Martin8O/claude-code-vitals-bar
claude plugin install vitals-bar@claude-code-vitals-bar
```

The name ends in the letter O, not a zero. In the desktop app: **Settings → Customize →
Plugins**, the **Add** menu, add that marketplace, then install **vitals-bar**. More in the
[main README](../../README.md#install).

To remove it: `claude plugin uninstall vitals-bar`.

## Support

Vitals Bar is free. If it saves you time, you can [buy me a coffee on Ko-fi](https://ko-fi.com/martin8o).
