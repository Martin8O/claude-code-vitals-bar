import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { BarView } from '../types'

// Seeds the bar's state from beneath every plugin, as an earlier session left it.
const seed = (on: On, view: BarView, tick: number): void => {
  on('state.get', ($, e, next) =>
    e.plugin === 'vitals-bar' && e.key === 'view'
      ? { value: { value: view, version: 1 } }
      : e.plugin === 'vitals-bar' && e.key === 'tick'
        ? { value: { value: tick, version: 1 } }
        : next(e),
  )
}

const base = (now: number): BarView => ({
  project: 'MY-PROJECT',
  model: 'Opus 5.5',
  effort: 'xhigh',
  branch: 'main',
  dirtyFiles: 3,
  linesAdded: 120,
  linesRemoved: 40,
  startedAt: now - 72 * 60_000,
  costUsd: 4.2,
  contextTokens: 84_000,
  contextWindow: 200_000,
  contextPercent: 42,
  perAnswer: 7_000,
  cacheAt: now - 79_000,
  cacheTtl: '5m',
  cacheRead: 960,
  cacheWrite: 30,
  cacheUncached: 10,
  lastPrompt: 84_000,
  limits: [
    { label: '5h', percent: 23, resetsAt: now + 134 * 60_000 },
    { label: '7d', percent: 41, resetsAt: now + (3 * 24 + 4) * 3_600_000 },
  ],
})

const BAR = {
  plugin: 'vitals-bar',
  component: 'AbovePrompt' as const,
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 6,
    bodyColumns: 140,
    scroll: { offset: 0, bodyRows: 6 },
    view: {},
  },
}

describe('the vitals bar', () => {
  for (const surface of ['desktop', 'terminal'] as const) {
    test(`shows both lines on ${surface}`, async ($, on) => {
      const now = Date.now()
      seed(on, base(now), now)
      const ui = await $.ui.mount({ ...BAR, surface })
      const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('')
      expect(text).toContain('MY-PROJECT')
      expect(text).toContain('Opus 5.5')
      expect(text).toContain('xhigh')
      expect(text).toContain('⎇ main')
      expect(text).toContain('●3')
      expect(text).toContain('+120')
      expect(text).toContain('−40')
      expect(text).toContain('1h 12m')
      expect(text).toContain('~$4.20')
      expect(text).toContain('42 %')
      expect(text).toContain('84k/200k')
      expect(text).toContain('~16 replies')
      expect(text).not.toContain('⚠')
      expect(text).toMatch(/◷ 3:4\d/)
      expect(text).toContain('hit 96 %')
      expect(text).toContain('5h 23 %')
      expect(text).toContain('↻ 2h 14m')
      expect(text).toContain('7d 41 %')
      expect(text).not.toContain('/compact')
      // one bar across the whole width, made of five columns of two items each
      const boxes = await ui.findAll({ type: 'Box' })
      const spread = boxes.filter(b => b.props.justifyContent === 'space-between' && b.props.width === '100%')
      expect(spread).toHaveLength(1)
      // its own dark ground keeps it readable under a light theme too
      expect(spread[0]?.props.backgroundColor).toBe('#141416')
      const columns = boxes.filter(b => b.props.flexDirection === 'column' && b.props.alignItems === 'center')
      expect(columns).toHaveLength(5)
      for (const c of columns) expect(c.children).toHaveLength(2)
      // each column pairs the expected items
      const colText = columns.map(c => c.text)
      expect(colText[0]).toContain('MY-PROJECT')
      expect(colText[0]).toContain('42 %')
      expect(colText[1]).toContain('Opus 5.5 · xhigh')
      expect(colText[1]).toContain('84k/200k')
      expect(colText[2]).toContain('⎇ main')
      expect(colText[2]).toContain('hit 96 %')
      expect(colText[3]).toContain('1h 12m')
      expect(colText[3]).toContain('5h 23 %')
      expect(colText[4]).toContain('~$4.20')
      expect(colText[4]).toContain('7d 41 %')
      if (surface === 'desktop') expect(await ui.find({ type: 'Svg' })).toBeDefined()
      await ui.unmount()
    })
  }

  test('warns at 80 % in place of the replies estimate and reports a cold cache', async ($, on) => {
    const now = Date.now()
    seed(on, { ...base(now), contextTokens: 170_000, contextPercent: 85, cacheAt: now - 6 * 60_000 }, now)
    const ui = await $.ui.mount({ ...BAR, surface: 'desktop' })
    const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('')
    expect(text).toContain('85 %')
    expect(text).toContain('⚠ /compact')
    expect(text).not.toContain('replies')
    expect(text).toContain('✕ ~84k')
    await ui.unmount()
  })

  test('pads a one-digit context percent in front, so the line keeps its width', async ($, on) => {
    const now = Date.now()
    seed(on, { ...base(now), contextTokens: 16_000, contextPercent: 8 }, now)
    const ui = await $.ui.mount({ ...BAR, surface: 'desktop' })
    const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('')
    expect(text).toContain(' 8 %')
    await ui.unmount()
  })

  test('says reply, not replies, when one is left', async ($, on) => {
    const now = Date.now()
    seed(on, { ...base(now), contextTokens: 150_000, contextPercent: 75, perAnswer: 30_000 }, now)
    const ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
    const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('')
    expect(text).toContain('~1 reply')
    expect(text).not.toContain('~1 replies')
    await ui.unmount()
  })

  // Nothing may shift as the figures change: every slot keeps its width whatever it shows.
  for (const surface of ['desktop', 'terminal'] as const) {
    test(`keeps every slot in place whatever the figures on ${surface}`, async ($, on) => {
      const now = Date.now()
      // one hook answers with whichever view the test sets, its version bumped each time
      const shown = { view: base(now), version: 1 }
      on('state.get', (_engine, e, next) =>
        e.plugin === 'vitals-bar' && e.key === 'view'
          ? { value: { value: shown.view, version: shown.version } }
          : e.plugin === 'vitals-bar' && e.key === 'tick'
            ? { value: { value: now, version: 1 } }
            : next(e),
      )
      const widths = async (view: BarView): Promise<unknown[]> => {
        shown.view = view
        shown.version++
        const ui = await $.ui.mount({ ...BAR, surface })
        const found = (await ui.findAll({ type: 'Box' })).map(b => b.props.minWidth ?? b.props.width)
        const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('')
        await ui.unmount()
        // the view really was drawn: its cost shows
        expect(text).toContain(`~$${(view.costUsd ?? 0).toFixed(2)}`)
        return found
      }
      const calm = await widths(base(now))
      const busy = await widths({
        ...base(now),
        model: 'Sonnet 5.5',
        effort: 'max',
        dirtyFiles: 12,
        linesAdded: 9_999,
        linesRemoved: 888,
        startedAt: now - 5 * 60_000,
        costUsd: 123.45,
        contextTokens: 182_000,
        contextPercent: 91,
        cacheAt: now - 10 * 60_000,
        limits: [
          { label: '5h', percent: 100, resetsAt: now + 3 * 60_000 },
          { label: '7d', percent: 3, resetsAt: now + 6 * 24 * 3_600_000 },
        ],
      })
      expect(busy).toEqual(calm)
      // and every column has a fixed width in cells
      expect(calm.filter(w => typeof w === 'number').length).toBeGreaterThan(15)
    })
  }

  // A narrower band shows fewer columns, decided by its width alone.
  for (const surface of ['desktop', 'terminal'] as const) {
    test(`fits a narrower band on ${surface}`, async ($, on) => {
      const now = Date.now()
      seed(on, base(now), now)
      const shown = async (bodyColumns: number) => {
        const ui = await $.ui.mount({ ...BAR, surface, props: { ...BAR.props, bodyColumns } })
        const boxes = await ui.findAll({ type: 'Box' })
        const columns = boxes.filter(b => b.props.flexDirection === 'column' && b.props.alignItems === 'center')
        const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('')
        await ui.unmount()
        return { count: columns.length, text }
      }
      const wide = await shown(140)
      expect(wide.count).toBe(5)
      // both plan limits stay at every width
      for (const band of [wide, await shown(100), await shown(80)]) {
        expect(band.text).toContain('5h 23 %')
        expect(band.text).toContain('7d 41 %')
        expect(band.text).toContain('↻ 3d 4h')
      }
      // four columns: the limits stack, time and cost sit above the cache, git steps aside
      const mid = await shown(100)
      expect(mid.count).toBe(4)
      expect(mid.text).not.toContain('⎇')
      expect(mid.text).toContain('1h 12m')
      expect(mid.text).toContain('~$4.20')
      expect(mid.text).toContain('cache')
      // three columns: the cache column steps aside too
      const narrow = await shown(80)
      expect(narrow.count).toBe(3)
      expect(narrow.text).not.toContain('cache')
      expect(narrow.text).toContain('42 %')
    })
  }

  test('keeps every colour of the bar readable, none white', async ($, on) => {
    const now = Date.now()
    seed(on, { ...base(now), contextPercent: 95, contextTokens: 190_000 }, now)
    const ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
    const colours = (await ui.findAll({ type: 'Text' }))
      .map(t => t.props.color)
      .filter((c): c is string => typeof c === 'string' && c.startsWith('#'))
    expect(colours.length).toBeGreaterThan(10)
    const lum = (hex: string): number =>
      [1, 3, 5]
        .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((sum, c, i) => sum + c * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0)
    const ground = lum('#141416')
    for (const c of colours) {
      // never pure white
      expect(c.toLowerCase()).not.toBe('#ffffff')
      // and nothing so dark it disappears into the ground
      expect((lum(c) + 0.05) / (ground + 0.05)).toBeGreaterThan(3)
    }
    await ui.unmount()
  })
})
