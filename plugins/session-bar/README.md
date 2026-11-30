# Session Bar

A two-line bar above the Claude Code prompt that keeps the session's vital figures in view,
laid out as five columns, each top item centred over the one below:

| | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| **top** | project | model · effort | git branch, changed files, +/− lines | session time | cost so far |
| **bottom** | context bar and % | tokens used / window, replies left (estimate) | prompt cache countdown and hit rate | 5-hour limit and reset | 7-day limit and reset |

- Context turns yellow, then red as it fills, and suggests `/compact` from 80 %.
- The cache column counts down until the prompt cache expires and says how much the
  next prompt would write again once it has.
- The bar draws on its own dark ground, so it reads the same under a light or a dark theme.
- Nothing to set up: it starts with the next session after install.

## Privacy

Everything is read from what Claude Code already holds (usage figures, each response's
token counts) and from git in the project folder. The bar sends nothing anywhere, makes no
network request and stores nothing outside the session.

## Install

```
/plugin install session-bar --marketplace Martin8O/claude-code-session-bar
```

To remove it: `claude plugin uninstall session-bar`.

## Support

Session Bar is free. If it saves you time, you can [buy me a coffee on Ko-fi](https://ko-fi.com/martin8o).
