// vitals-bar: a two-line bar above the prompt with the session's vital figures,
// laid out as five aligned columns.
//
// Everything here is read from what the engine already holds (usage figures,
// each response's token counts, git on disk) and drawn locally: the mod sends
// nothing to the model and makes no network request.

import type { EngineInterface, Register, RenderChildren, SessionUsage, SessionRateLimit } from 'claude-code'
import { atom, read, update } from 'claude-code'
import type { BarLimit, BarView } from '../types'

// The bar draws on its own dark ground, so it reads the same under a light or a
// dark theme. Very dark grey rather than black: pure black under light text glares.
const GROUND = '#141416'

// The bar's colours: violet and teal accents, soft white text, clear status hues.
const C = {
  violet: '#c4b5fd',
  violetDeep: '#a78bfa',
  teal: '#5eead4',
  muted: '#8f8bb0',
  text: '#e8e6f5',
  ok: '#34d399',
  warn: '#fbbf24',
  bad: '#f87171',
  // the dividers between sections: quiet, only there to group
  rule: '#3a3a46',
} as const

const EMPTY: BarView = {
  project: '',
  model: '',
  effort: '',
  branch: null,
  dirtyFiles: 0,
  linesAdded: 0,
  linesRemoved: 0,
  startedAt: null,
  costUsd: null,
  contextTokens: null,
  contextWindow: 200_000,
  contextPercent: null,
  perAnswer: null,
  cacheAt: null,
  cacheTtl: null,
  cacheRead: 0,
  cacheWrite: 0,
  cacheUncached: 0,
  lastPrompt: 0,
  limits: [],
}

const viewAtom = atom({ plugin: 'vitals-bar', key: 'view' } as const, EMPTY)
const tickAtom = atom({ plugin: 'vitals-bar', key: 'tick' } as const, 0)

// ---- module state (starts over on a reload; the atoms keep the last view) ----

let view: BarView = { ...EMPTY }
let root = ''
let lastTurnTokens: number | null = null
const growth: number[] = []
let gitBusy = false
let gitAt = 0
let ticker: { cancel: () => void } | null = null
let ticks = 0

const publish = ($: EngineInterface, patch: Partial<BarView>): Promise<unknown> => {
  view = { ...view, ...patch }
  const next = view
  return update($, viewAtom, () => next).catch(() => undefined)
}

// ---- formatting ----

const kTokens = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`

const span = (ms: number): string => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  const d = Math.floor(m / 1440)
  const hours = Math.floor((m % 1440) / 60)
  if (d > 0) return `${d}d ${hours}h`
  if (hours > 0) return `${hours}h ${m % 60}m`
  return `${m}m`
}

// a time left, rounded up: 2h 13m 59s left reads 2h 14m
const until = (ms: number): string => span(ms + 59_999)

const mmss = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const prettyModel = (id: string): string => {
  const m = /claude-([a-z]+)-(\d+)(?:-(\d+))?/i.exec(id)
  if (!m || !m[1]) return id
  const name = m[1].charAt(0).toUpperCase() + m[1].slice(1)
  return m[3] ? `${name} ${m[2]}.${m[3]}` : `${name} ${m[2]}`
}

const limitLabel = (kind: string): string =>
  kind === 'five_hour' ? '5h' : kind === 'seven_day' ? '7d' : kind.replace(/_/g, ' ')

const toLimits = (list: readonly SessionRateLimit[]): BarLimit[] =>
  list.map(l => ({
    label: limitLabel(l.kind),
    percent: l.percentUsed,
    resetsAt: l.resetsAt ? Date.parse(l.resetsAt) || null : null,
  }))

// green -> yellow -> red along 0..1
const heat = (t: number): string => {
  const x = Math.min(1, Math.max(0, t))
  const lerp = (a: number, b: number, k: number) => Math.round(a + (b - a) * k)
  const [r, g, b] =
    x < 0.5
      ? [lerp(0x34, 0xfb, x * 2), lerp(0xd3, 0xbf, x * 2), lerp(0x99, 0x24, x * 2)]
      : [lerp(0xfb, 0xf8, (x - 0.5) * 2), lerp(0xbf, 0x71, (x - 0.5) * 2), lerp(0x24, 0x71, (x - 0.5) * 2)]
  return `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`
}

const barSvg = (percent: number): string => {
  const w = 72
  const fill = Math.max(0, Math.min(w, Math.round((percent / 100) * w)))
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="8" viewBox="0 0 ${w} 8">` +
    '<defs><linearGradient id="heat" x1="0" y1="0" x2="1" y2="0" gradientUnits="objectBoundingBox">' +
    '<stop offset="0" stop-color="#34d399"/><stop offset="0.6" stop-color="#fbbf24"/><stop offset="0.85" stop-color="#f97316"/><stop offset="1" stop-color="#f87171"/>' +
    '</linearGradient><clipPath id="c"><rect x="0" y="0" width="' +
    fill +
    '" height="8"/></clipPath></defs>' +
    `<rect x="0" y="0" width="${w}" height="8" rx="4" fill="#000000" fill-opacity="0.45" stroke="#ffffff" stroke-opacity="0.08"/>` +
    `<rect x="0" y="0" width="${w}" height="8" rx="4" fill="url(#heat)" clip-path="url(#c)"/>` +
    '</svg>'
  )
}

// ---- data gathering ----

const fromUsage = ($: EngineInterface, u: Pick<SessionUsage, 'context' | 'rateLimits' | 'cost'> & { startedAt?: number }) =>
  publish($, {
    contextTokens: u.context.tokens ?? view.contextTokens,
    contextWindow: u.context.window || view.contextWindow,
    contextPercent: u.context.percent ?? view.contextPercent,
    limits: u.rateLimits.length ? toLimits(u.rateLimits) : view.limits,
    costUsd: u.cost ? u.cost.usd : view.costUsd,
    ...(u.startedAt !== undefined ? { startedAt: u.startedAt } : {}),
  })

const projectName = (dir: string): string => (dir.split(/[\\/]/).filter(Boolean).at(-1) ?? 'session').toUpperCase()

const refreshGit = async ($: EngineInterface, force = false): Promise<void> => {
  const now = await $.clock.now()
  if (gitBusy || (!force && now - gitAt < 8000)) return
  gitBusy = true
  gitAt = now
  try {
    // The desktop app may start a session in a spare folder and move it into the
    // project afterwards: read where it stands now, every time.
    const here = await $.session.root()
    if (here && here !== root) {
      root = here
      await publish($, { project: projectName(here) })
    }
    if (!root) return
    const st = await $.process.run(['git', '-C', root, 'status', '--porcelain=v1', '-b'], { timeoutMs: 15_000 })
    if (st.exitCode !== 0) {
      await publish($, { branch: null, dirtyFiles: 0, linesAdded: 0, linesRemoved: 0 })
      return
    }
    const lines = st.stdout.split('\n').filter(l => l.length > 0)
    const head = lines[0]?.startsWith('## ') ? lines.shift()!.slice(3) : ''
    const branch =
      head.startsWith('No commits yet on ') ? head.slice('No commits yet on '.length)
      : head.startsWith('HEAD (no branch)') ? 'HEAD'
      : head.split('...')[0]?.split(' ')[0] ?? ''
    let added = 0
    let removed = 0
    const diff = await $.process.run(['git', '-C', root, 'diff', 'HEAD', '--numstat'], { timeoutMs: 15_000 })
    if (diff.exitCode === 0) {
      for (const row of diff.stdout.split('\n')) {
        const [a, r] = row.split('\t')
        if (a && a !== '-') added += Number(a) || 0
        if (r && r !== '-') removed += Number(r) || 0
      }
    }
    await publish($, { branch: branch || null, dirtyFiles: lines.length, linesAdded: added, linesRemoved: removed })
  } catch {
    // git missing or too slow: the bar just shows no branch
  } finally {
    gitBusy = false
  }
}

const startTicker = ($: EngineInterface): void => {
  ticker?.cancel()
  ticker = $.clock.every(1000, () => {
    ticks++
    const warm = view.cacheAt !== null
    // A warm cache counts down by the second; otherwise a slow refresh suffices.
    if (!warm && ticks % 15 !== 0) return
    void $.clock.now().then(t => update($, tickAtom, () => t)).catch(() => undefined)
    if (ticks % 20 === 0) void refreshGit($).catch(() => undefined)
  })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    try {
      root = await $.session.root()
      const model = await $.session.model()
      // the effort arrives with the first request (turn.step); until then the bar shows a dash
      const effort = view.effort
      const u = await $.session.usage()
      await publish($, { project: projectName(root), model: prettyModel(model), effort })
      await fromUsage($, u)
      lastTurnTokens = u.context.tokens ?? null
      await update($, tickAtom, () => Date.now())
    } catch {
      // keep whatever the bar already had
    }
    startTicker($)
    void refreshGit($, true).catch(() => undefined)
    return started
  })

  on('session.measure', async ($, e, next) => {
    const r = await next(e)
    await fromUsage($, e)
    return r
  })

  // Each main-loop request: when it went out (the cache lifetime counts from
  // there), its effort, and what the cache read and wrote.
  on('turn.step', async function* ($, e, next) {
    const sentAt = e.agentId === undefined ? await $.clock.now() : 0
    const result = yield* next(e)
    if (e.agentId === undefined && result.usage) {
      try {
        const u = result.usage
        const prompt = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
        const wrote1h = (u.ephemeral_1h_input_tokens ?? 0) > 0
        const wrote5m = (u.ephemeral_5m_input_tokens ?? 0) > 0 || (u.cache_creation_input_tokens > 0 && !wrote1h)
        const ttl: '5m' | '1h' | null = wrote5m ? '5m' : wrote1h ? '1h' : view.cacheTtl ?? (u.cache_read_input_tokens > 0 ? '5m' : null)
        const touched = u.cache_read_input_tokens > 0 || u.cache_creation_input_tokens > 0
        await publish($, {
          model: prettyModel(u.model),
          effort: e.effort !== undefined ? String(e.effort) : view.effort,
          cacheAt: touched ? sentAt : view.cacheAt,
          cacheTtl: ttl,
          cacheRead: view.cacheRead + u.cache_read_input_tokens,
          cacheWrite: view.cacheWrite + u.cache_creation_input_tokens,
          cacheUncached: view.cacheUncached + u.input_tokens,
          lastPrompt: prompt,
        })
        await update($, tickAtom, () => Date.now())
      } catch {
        // a bookkeeping slip never touches the response
      }
    }
    return result
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) {
      try {
        const u = await $.session.usage()
        const tokens = u.context.tokens ?? null
        if (tokens !== null && lastTurnTokens !== null && tokens > lastTurnTokens) {
          growth.push(tokens - lastTurnTokens)
          if (growth.length > 6) growth.shift()
        }
        if (tokens !== null) lastTurnTokens = tokens
        const perAnswer = growth.length ? Math.round(growth.reduce((a, b) => a + b, 0) / growth.length) : null
        await publish($, { perAnswer })
        await fromUsage($, u)
      } catch {
        // figures stay as they were
      }
      void refreshGit($, true).catch(() => undefined)
    }
    return r
  })

  // Files change under tool calls: look at git again soon after (throttled).
  on('tool.call', ($, e, next) => {
    const r = next(e)
    r.then(() => refreshGit($)).catch(() => undefined)
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const v = await read($, viewAtom)
    const tick = await read($, tickAtom)
    const now = Math.max(tick, Date.now())
    const { Box, Text } = $.ui.resolve(e)

    // Nothing may shift as the figures change; only the context bar's fill moves. So every
    // value has a fixed number of characters: shorter ones are padded in front with figure
    // spaces (the width of a digit), like numbers in a table, and a mark keeps to its value.
    // Every mark (⚠ ◷ ✕ ● ⎇ ⏱ ↻) sits in a box one character wide, since it is often drawn
    // from another font, and every column has a fixed width. Each line therefore keeps the
    // same width whatever it shows, in the terminal and in the desktop app alike.
    const FS = ' '
    const padL = (s: string, n: number): string => (s.length >= n ? s : FS.repeat(n - s.length) + s)
    const padR = (s: string, n: number): string => (s.length >= n ? s : s + FS.repeat(n - s.length))
    const t = (color: string, text: string, bold = false) =>
      bold ? (
        <Text color={color} weight="bold" mono tabular>{text}</Text>
      ) : (
        <Text color={color} mono tabular>{text}</Text>
      )
    const row = (...children: RenderChildren[]) => (
      <Box flexDirection="row" flexShrink={0}>
        {children}
      </Box>
    )
    const icon = (color: string, glyph: string, bold = false) => (
      <Box width={1} flexShrink={0} flexDirection="row" justifyContent="center">
        {t(color, glyph, bold)}
      </Box>
    )
    // a mark and its value kept together, padded in front to n characters in all
    const unit = (n: number, color: string, glyph: string, text: string, bold = false) =>
      row(t(color, FS.repeat(Math.max(0, n - 1 - text.length))), icon(color, glyph, bold), t(color, text, bold))
    const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
    const lines = (n: number): string => (n < 1000 ? `${n}` : `${Math.round(n / 1000)}k`)
    const W = { context: 14, tokens: 20, git: 22, limitA: 16, limitB: 16 } as const

    // top line: who and where
    const project = t(C.violet, cut(v.project || '…', W.context), true)
    const modelEffort = row(
      t(C.text, cut(v.model || '—', 10)),
      t(C.muted, ' · '),
      t(C.violetDeep, padR(cut(v.effort || '—', 6), 6)),
    )
    const git =
      v.branch !== null
        ? row(
            icon(C.teal, '⎇'),
            t(C.teal, padR(` ${cut(v.branch, 6)}`, 7)),
            t(C.muted, FS),
            v.dirtyFiles ? unit(3, C.warn, '●', `${Math.min(v.dirtyFiles, 99)}`) : unit(3, C.muted, '✓', ''),
            t(C.muted, FS),
            t(C.ok, padL(`+${lines(v.linesAdded)}`, 4)),
            t(C.muted, FS),
            t(C.bad, padL(`−${lines(v.linesRemoved)}`, 4)),
          )
        : t(C.muted, padR('no git', W.git))
    const elapsed = v.startedAt ? unit(9, C.text, '⏱', ` ${span(now - v.startedAt)}`) : unit(9, C.text, '⏱', ' —')
    const cost = t(C.text, padL(v.costUsd !== null ? `~$${v.costUsd.toFixed(2)}` : '$ —', 9))

    // bottom line: context
    const pct = v.contextPercent ?? (v.contextTokens !== null ? Math.round((v.contextTokens / v.contextWindow) * 100) : null)
    const cells = 9
    let bar
    if (pct === null) {
      bar = t(C.muted, padR('context —', cells))
    } else if (e.surface !== 'terminal') {
      const { Svg } = $.ui.resolve(e)
      bar = <Svg source={barSvg(pct)} alt={`Context ${pct} percent full`} width={72} height={8} />
    } else {
      const full = Math.round((pct / 100) * cells)
      bar = (
        <Text mono>
          {Array.from({ length: cells }, (_, i) =>
            i < full ? <Text color={heat(i / (cells - 1))}>█</Text> : <Text color={C.muted}>░</Text>,
          )}
        </Text>
      )
    }
    const ctxBar = row(
      <Box width={cells} flexShrink={0}>
        {bar}
      </Box>,
      t(C.muted, FS),
      t(pct !== null ? heat(pct / 100) : C.muted, padL(pct !== null ? `${pct}%` : '', 4), true),
    )
    const left =
      v.perAnswer && v.contextTokens !== null
        ? Math.max(0, Math.floor((v.contextWindow - v.contextTokens) / v.perAnswer))
        : null
    // From 80 % the warning takes the place of the replies-left estimate, so nothing moves.
    const hintText = left !== null ? `~${Math.min(left, 99)}${left > 99 ? '+' : ''} left` : '— left'
    const hint =
      pct !== null && pct >= 80
        ? row(icon(pct >= 90 ? C.bad : C.warn, '⚠', true), t(pct >= 90 ? C.bad : C.warn, ' /compact', true))
        : t(C.muted, padR(hintText, 10))
    const ctxTokens = row(
      t(C.text, padL(v.contextTokens !== null ? `${kTokens(v.contextTokens)}/${kTokens(v.contextWindow)}` : '—', 9)),
      t(C.muted, FS),
      hint,
    )

    // bottom line: prompt cache
    const seen = v.cacheRead + v.cacheWrite + v.cacheUncached
    const hit = seen > 0 ? Math.round((v.cacheRead / seen) * 100) : null
    let state
    if (v.cacheAt === null || v.cacheTtl === null) {
      state = t(C.muted, padL('—', 7))
    } else {
      const ttlMs = v.cacheTtl === '1h' ? 3_600_000 : 300_000
      const leftMs = v.cacheAt + ttlMs - now
      state =
        leftMs > 0
          ? unit(7, leftMs < 60_000 ? C.warn : C.teal, '◷', ` ${mmss(leftMs)}`)
          : unit(7, C.bad, '✕', ` ~${kTokens(v.lastPrompt)}`)
    }
    const cache = row(
      t(C.muted, 'cache '),
      state,
      t(C.muted, ' hit '),
      t(C.text, padL(hit !== null ? `${hit}%` : '—', 4)),
    )

    // bottom line: plan limits, the first two windows (5h and 7d)
    const limit = (l: BarLimit) =>
      row(
        t(C.muted, `${l.label} `),
        t(heat(l.percent / 100), padL(`${Math.round(l.percent)}%`, 4)),
        t(C.muted, FS),
        unit(8, C.muted, '↻', l.resetsAt !== null ? ` ${until(l.resetsAt - now).replace(' ', '')}` : ' —'),
      )
    const [firstLimit, secondLimit] = v.limits
    const limitA = firstLimit ? limit(firstLimit) : t(C.muted, padR('limits —', W.limitA))
    const limitB = secondLimit ? limit(secondLimit) : t(C.muted, padR('', W.limitB))

    // Five columns with a quiet divider between them, both lines centred in each. Every
    // column takes an equal share of the room left over, so its text sits in the middle of
    // the space between its dividers; that share depends on the band's width alone, so the
    // two lines read as a table that never shifts. Always all five, nothing
    // hidden: about 92 characters in all, so the bar fits a narrow desktop window as well
    // as a terminal.
    const column = (width: number, top: RenderChildren, bottom: RenderChildren) => (
      <Box minWidth={width} flexGrow={1} flexShrink={0} flexDirection="column" alignItems="center">
        {top}
        {bottom}
      </Box>
    )
    const divider = (
      <Box width={1} flexShrink={0} flexDirection="column">
        {t(C.rule, '│')}
        {t(C.rule, '│')}
      </Box>
    )
    return (
      <Box
        flexDirection="row"
        flexWrap="nowrap"
        justifyContent="space-between"
        width="100%"
        backgroundColor={GROUND}
        overflow="hidden"
      >
        {column(W.context, project, ctxBar)}
        {divider}
        {column(W.tokens, modelEffort, ctxTokens)}
        {divider}
        {column(W.git, git, cache)}
        {divider}
        {column(W.limitA, elapsed, limitA)}
        {divider}
        {column(W.limitB, cost, limitB)}
      </Box>
    )
  })
}
