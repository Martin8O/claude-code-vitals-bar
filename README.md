# claude-tools

Small tools for [Claude Code](https://claude.com/claude-code).

## session-band

A two-line band above the prompt that keeps the session's vital figures in view,
laid out as five aligned columns:

| | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| **top** | project | model · effort | git branch, changed files, +/− lines | session time | cost so far |
| **bottom** | context bar and % | tokens used / window, replies left (estimate) | prompt cache countdown and hit rate | 5-hour limit and reset | 7-day limit and reset |

- Context turns yellow, then red as it fills, and suggests `/compact` from 80 %.
- The cache column counts down until the prompt cache expires and says how much the
  next prompt would write again once it has.
- The band draws on its own dark ground, so it reads the same under a light or a dark theme.
- Everything is read from what Claude Code already holds and from git on disk. The band
  sends nothing anywhere and makes no network request.

### Install

At the prompt of a Claude Code terminal session:

```
/plugin install session-band --marketplace Martin8O/claude-tools
```

Answer `y` to add the marketplace, then pick a scope (user scope shows the band in every project).

From a shell:

```
claude plugin install session-band --marketplace Martin8O/claude-tools
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace**
with `Martin8O/claude-tools`, then **Add plugin**.

### Remove

```
claude plugin uninstall session-band
```

## License

MIT
