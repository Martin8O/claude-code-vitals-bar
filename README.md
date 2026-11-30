# Session Bar for Claude Code

[![Support on Ko-fi](https://img.shields.io/badge/Ko--fi-support_this_project-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/martin8o)

A free, privacy-first bar above the [Claude Code](https://claude.com/claude-code) prompt that
keeps the session's vital figures in view.

![Session Bar in a sample session: the context fills, the cache counts down and expires, limits climb](docs/session-bar.gif)

<sub>A sped-up sample session with made-up figures.</sub>

Five columns, each top item centred over the one below:

| | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| **top** | project | model · effort | git branch, changed files, +/− lines | session time | cost so far |
| **bottom** | context bar and % | tokens used / window, replies left (estimate) | prompt cache countdown and hit rate | 5-hour limit and reset | 7-day limit and reset |

- Context turns yellow, then red as it fills, and suggests `/compact` from 80 %.
- The cache column counts down until the prompt cache expires and says how much the
  next prompt would write again once it has.
- The bar draws on its own dark ground, so it reads the same under a light or a dark theme.
- **Uses zero tokens** and sends nothing anywhere: see [How it works](#how-it-works).

## Zero token cost

**Session Bar does not use a single token.** It never talks to the model: it adds nothing to
your prompts or to the system prompt, changes nothing in what is sent, and makes no model
calls of its own. Your context window and your plan limits are exactly what they would be
without it.

## How it works

Session Bar is a Claude Code plugin that only *listens* and *draws*:

1. **It listens.** As each answer finishes, Claude Code already knows the model used, how
   many tokens the request read from and wrote to the prompt cache, how full the context is,
   what the session has cost and where your plan limits stand. The bar picks up those figures
   as they pass by, without altering them.
2. **It looks at git locally.** After tool calls (throttled to once every few seconds) it runs
   `git status` and `git diff HEAD --numstat` in the project folder to count changed files and lines.
3. **It draws.** The two lines are rendered on your machine above the prompt, in the terminal
   or the desktop app. A one-second clock keeps the session time and the cache countdown fresh.

Nothing leaves your machine: no network requests, no telemetry, no files of its own.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install session-bar --marketplace Martin8O/claude-code-session-bar
```

Answer `y` to add the marketplace, then pick a scope (user scope shows the bar in every project).

From a shell:

```
claude plugin install session-bar --marketplace Martin8O/claude-code-session-bar
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace**
with `Martin8O/claude-code-session-bar`, then **Add plugin**.

## Remove

```
claude plugin uninstall session-bar
```

## Support

Session Bar is free. If it saves you time, you can [buy me a coffee on Ko-fi](https://ko-fi.com/martin8o).

## License

MIT
