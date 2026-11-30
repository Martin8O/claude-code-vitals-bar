// session-bar: a two-line bar above the prompt with the session's vital figures,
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

const viewAtom = atom({ plugin: 'session-bar', key: 'view' } as const, EMPTY)
const tickAtom = atom({ plugin: 'session-bar', key: 'tick' } as const, 0)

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
  const h = Math.floor((m % 1440) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m % 60}m`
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
  const w = 96
  const fill = Math.max(0, Math.min(w, Math.round((percent / 100) * w)))
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="8" viewBox="0 0 ${w} 8">` +
    '<defs><linearGradient id="h" x1="0" y1="0" x2="1" y2="0" gradientUnits="objectBoundingBox">' +
    '<stop offset="0" stop-color="#34d399"/><stop offset="0.6" stop-color="#fbbf24"/><stop offset="0.85" stop-color="#f97316"/><stop offset="1" stop-color="#f87171"/>' +
    '</linearGradient><clipPath id="c"><rect x="0" y="0" width="' +
    fill +
    '" height="8"/></clipPath></defs>' +
    `<rect x="0" y="0" width="${w}" height="8" rx="4" fill="#000000" fill-opacity="0.45" stroke="#ffffff" stroke-opacity="0.08"/>` +
    `<rect x="0" y="0" width="${w}" height="8" rx="4" fill="url(#h)" clip-path="url(#c)"/>` +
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
      let effort = view.effort
      if (!effort) {
        const set = await $.settings.read({ key: 'effortLevel' }).catch(() => undefined)
        if (typeof set === 'string') effort = set
      }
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

    // top line: who and where
    const project = <Text color={C.violet} weight="bold">{v.project || '…'}</Text>
    const modelEffort = (
      <Text>
        <Text color={C.text}>{v.model || '—'}</Text>
        <Text color={C.muted}> · </Text>
        <Text color={C.violetDeep}>{v.effort || '—'}</Text>
      </Text>
    )
    const git =
      v.branch !== null ? (
        <Text>
          <Text color={C.teal}>{`⎇ ${v.branch}`}</Text>
          <Text color={v.dirtyFiles ? C.warn : C.muted}>{v.dirtyFiles ? `  ●${v.dirtyFiles}` : '  ✓'}</Text>
          <Text color={C.muted}>  </Text>
          <Text color={C.ok}>{`+${v.linesAdded}`}</Text>
          <Text color={C.muted}> </Text>
          <Text color={C.bad}>{`−${v.linesRemoved}`}</Text>
        </Text>
      ) : (
        <Text color={C.muted}>no git</Text>
      )
    const elapsed = <Text color={C.text} tabular>{v.startedAt ? `⏱ ${span(now - v.startedAt)}` : '⏱ —'}</Text>
    const cost = <Text color={C.text} tabular>{v.costUsd !== null ? `~$${v.costUsd.toFixed(2)}` : '$ —'}</Text>

    // bottom line: context
    const pct = v.contextPercent ?? (v.contextTokens !== null ? Math.round((v.contextTokens / v.contextWindow) * 100) : null)
    let bar
    if (pct === null) {
      bar = <Text color={C.muted}>context —</Text>
    } else if (e.surface !== 'terminal') {
      const { Svg } = $.ui.resolve(e)
      bar = <Svg source={barSvg(pct)} alt={`Context ${pct} percent full`} width={96} height={8} />
    } else {
      const cells = 16
      const full = Math.round((pct / 100) * cells)
      bar = (
        <Text>
          {Array.from({ length: cells }, (_, i) =>
            i < full ? <Text color={heat(i / (cells - 1))}>█</Text> : <Text color={C.muted}>░</Text>,
          )}
        </Text>
      )
    }
    const left =
      v.perAnswer && v.contextTokens !== null
        ? Math.max(0, Math.floor((v.contextWindow - v.contextTokens) / v.perAnswer))
        : null
    const ctxBar = (
      <Box flexDirection="row" alignItems="center" gap={1}>
        {bar}
        {pct !== null && <Text color={heat(pct / 100)} weight="bold" tabular>{`${pct} %`}</Text>}
      </Box>
    )
    const ctxTokens = (
      <Box flexDirection="row" alignItems="center" gap={1}>
        {v.contextTokens !== null ? (
          <Text color={C.text} tabular>{`${kTokens(v.contextTokens)}/${kTokens(v.contextWindow)}`}</Text>
        ) : (
          <Text color={C.muted}>—</Text>
        )}
        {left !== null && <Text color={C.muted}>{`~${left} ${left === 1 ? 'reply' : 'replies'}`}</Text>}
        {pct !== null && pct >= 80 && <Text color={pct >= 90 ? C.bad : C.warn} weight="bold">⚠ consider /compact</Text>}
      </Box>
    )

    // bottom line: prompt cache
    const seen = v.cacheRead + v.cacheWrite + v.cacheUncached
    const hit = seen > 0 ? Math.round((v.cacheRead / seen) * 100) : null
    let cache
    if (v.cacheAt === null || v.cacheTtl === null) {
      cache = <Text color={C.muted}>cache —</Text>
    } else {
      const ttlMs = v.cacheTtl === '1h' ? 3_600_000 : 300_000
      const leftMs = v.cacheAt + ttlMs - now
      cache =
        leftMs > 0 ? (
          <Text>
            <Text color={C.muted}>cache </Text>
            <Text color={leftMs < 60_000 ? C.warn : C.teal} tabular>{`◷ ${mmss(leftMs)}`}</Text>
            <Text color={C.muted}>{` (${v.cacheTtl})`}</Text>
            {hit !== null && <Text color={C.text}>{`  hit ${hit} %`}</Text>}
          </Text>
        ) : (
          <Text>
            <Text color={C.bad}>cache expired</Text>
            <Text color={C.muted}>{` · next prompt rewrites ~${kTokens(v.lastPrompt)}`}</Text>
            {hit !== null && <Text color={C.muted}>{`  hit ${hit} %`}</Text>}
          </Text>
        )
    }

    // bottom line: plan limits, one group each; a rare third window joins the last column
    const limit = (l: BarLimit) => (
      <Text>
        <Text color={C.muted}>{`${l.label} `}</Text>
        <Text color={heat(l.percent / 100)} tabular>{`${Math.round(l.percent)} %`}</Text>
        {l.resetsAt !== null && <Text color={C.muted}>{` ↻ ${until(l.resetsAt - now)}`}</Text>}
      </Text>
    )
    const [firstLimit, ...moreLimits] = v.limits
    const limitA = firstLimit ? limit(firstLimit) : <Text color={C.muted}>limits —</Text>
    const limitB = moreLimits.length ? (
      <Box flexDirection="row" gap={2}>{moreLimits.map(limit)}</Box>
    ) : (
      <Text color={C.muted}> </Text>
    )

    // Five columns, so the two lines read as a table: each bottom item starts at the
    // column's left edge and its top item sits centred over it. Nothing wraps: what
    // does not fit is cut at the end.
    const column = (top: RenderChildren, bottom: RenderChildren) => (
      <Box flexDirection="column" alignItems="flex-start" flexShrink={1} overflow="hidden">
        <Box alignSelf="center">{top}</Box>
        {bottom}
      </Box>
    )
    return (
      <Box
        flexDirection="row"
        flexWrap="nowrap"
        justifyContent="space-between"
        width="100%"
        columnGap={3}
        paddingX={1}
        backgroundColor={GROUND}
        overflow="hidden"
      >
        {column(project, ctxBar)}
        {column(modelEffort, ctxTokens)}
        {column(git, cache)}
        {column(elapsed, limitA)}
        {column(cost, limitB)}
      </Box>
    )
  })
}
