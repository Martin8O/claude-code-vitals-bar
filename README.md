# claude-code-tools

[![Support on Ko-fi](https://img.shields.io/badge/Ko--fi-support_this_project-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/martin8o)

Free, privacy-first add-ons for [Claude Code](https://claude.com/claude-code). Each one installs on its own.

## Session Bar

![Session Bar: a two-line bar of session figures in five aligned columns](docs/session-bar.png)

A two-line bar above the prompt that keeps the session's vital figures in view,
laid out as five columns, each top item centred over the one below:

| | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| **top** | project | model · effort | git branch, changed files, +/− lines | session time | cost so far |
| **bottom** | context bar and % | tokens used / window, replies left (estimate) | prompt cache countdown and hit rate | 5-hour limit and reset | 7-day limit and reset |

- Context turns yellow, then red as it fills, and suggests `/compact` from 80 %.
- The cache column counts down until the prompt cache expires and says how much the
  next prompt would write again once it has.
- The bar draws on its own dark ground, so it reads the same under a light or a dark theme.
- Everything is read from what Claude Code already holds and from git on disk. The bar
  sends nothing anywhere and makes no network request.

### Install

At the prompt of a Claude Code terminal session:

```
/plugin install session-bar --marketplace Martin8O/claude-code-tools
```

Answer `y` to add the marketplace, then pick a scope (user scope shows the bar in every project).

From a shell:

```
claude plugin install session-bar --marketplace Martin8O/claude-code-tools
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace**
with `Martin8O/claude-code-tools`, then **Add plugin**.

### Remove

```
claude plugin uninstall session-bar
```

## Support

The tools are free. If one saves you time, you can [buy me a coffee on Ko-fi](https://ko-fi.com/martin8o).

## License

MIT
