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

// The bar pads values with figure spaces; read them as plain spaces, runs collapsed.
const plain = (s: string): string => s.replace(/ /g, ' ').replace(/ +/g, ' ')

describe('the vitals bar', () => {
  for (const surface of ['desktop', 'terminal'] as const) {
    test(`shows both lines on ${surface}`, async ($, on) => {
      const now = Date.now()
      seed(on, base(now), now)
      const ui = await $.ui.mount({ ...BAR, surface })
      const text = plain((await ui.findAll({ type: 'Text' })).map(t => t.text).join(''))
      for (const figure of ['MY-PROJECT', 'Opus 5.5', 'xhigh', '⎇ main', '●3', '+120', '−40', '⏱ 1h 12m', '~$4.20',
        '42%', '84k/200k', '~16 left', 'hit 96%', '5h 23% ↻ 2h14m', '7d 41% ↻ 3d4h']) {
        expect(text).toContain(figure)
      }
      expect(text).toMatch(/◷ 3:4\d/)
      expect(text).not.toContain('⚠')
      expect(text).not.toContain('/compact')
      // the desktop app drops a text that is only blank, so no separator may be a plain space
      const blanks = (await ui.findAll({ type: 'Text' })).filter(t => typeof t.text === 'string' && t.text.length > 0 && t.text.trim() === '' && !t.text.includes(' '))
      expect(blanks).toHaveLength(0)
      // a divider between each two sections
      expect(text.split('│')).toHaveLength(9)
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
      const colText = columns.map(c => plain(c.text))
      expect(colText[0]).toContain('MY-PROJECT')
      expect(colText[0]).toContain('42%')
      expect(colText[1]).toContain('Opus 5.5 · xhigh')
      expect(colText[1]).toContain('84k/200k')
      expect(colText[2]).toContain('⎇ main')
      expect(colText[2]).toContain('hit 96%')
      expect(colText[3]).toContain('1h 12m')
      expect(colText[3]).toContain('5h 23%')
      expect(colText[4]).toContain('~$4.20')
      expect(colText[4]).toContain('7d 41%')
      if (surface === 'desktop') expect(await ui.find({ type: 'Svg' })).toBeDefined()
      await ui.unmount()
    })
  }

  test('warns at 80 % in place of the replies-left estimate and reports a cold cache', async ($, on) => {
    const now = Date.now()
    seed(on, { ...base(now), contextTokens: 170_000, contextPercent: 85, cacheAt: now - 6 * 60_000 }, now)
    const ui = await $.ui.mount({ ...BAR, surface: 'desktop' })
    const text = plain((await ui.findAll({ type: 'Text' })).map(t => t.text).join(''))
    expect(text).toContain('85%')
    expect(text).toContain('⚠ /compact')
    expect(text).not.toContain(' left')
    expect(text).toContain('✕ ~84k')
    await ui.unmount()
  })

  test('pads a short value in front with figure spaces', async ($, on) => {
    const now = Date.now()
    seed(on, { ...base(now), contextTokens: 16_000, contextPercent: 8 }, now)
    const ui = await $.ui.mount({ ...BAR, surface: 'desktop' })
    const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('')
    expect(text).toContain('  8%')
    await ui.unmount()
  })

  // Nothing may shift as the figures change: each column shows the same number of characters
  // whatever its values, and keeps the same fixed width.
  for (const surface of ['desktop', 'terminal'] as const) {
    test(`keeps every column the same length whatever the figures on ${surface}`, async ($, on) => {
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
      const measure = async (view: BarView): Promise<{ lengths: number[]; widths: unknown[] }> => {
        shown.view = view
        shown.version++
        const ui = await $.ui.mount({ ...BAR, surface })
        const boxes = await ui.findAll({ type: 'Box' })
        const columns = boxes.filter(b => b.props.flexDirection === 'column' && b.props.alignItems === 'center')
        const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('')
        await ui.unmount()
        // the view really was drawn: its cost shows
        expect(text).toContain(`~$${(view.costUsd ?? 0).toFixed(2)}`)
        return { lengths: columns.map(c => [...c.text].length), widths: columns.map(c => c.props.minWidth) }
      }
      const calm = await measure({
        ...base(now),
        dirtyFiles: 0,
        linesAdded: 0,
        linesRemoved: 0,
        startedAt: now - 3 * 60_000,
        costUsd: 0.01,
        contextTokens: 16_000,
        contextPercent: 8,
        perAnswer: 7_000,
        cacheAt: now - 4 * 60_000,
        limits: [
          { label: '5h', percent: 3, resetsAt: now + 52 * 60_000 },
          { label: '7d', percent: 9, resetsAt: now + 9 * 3_600_000 },
        ],
      })
      for (const busy of [
        base(now),
        {
          ...base(now),
          model: 'Sonnet 5.5',
          effort: 'max',
          dirtyFiles: 123,
          linesAdded: 12_345,
          linesRemoved: 888,
          startedAt: now - (12 * 60 + 59) * 60_000,
          costUsd: 123.45,
          contextTokens: 182_000,
          contextPercent: 91,
          cacheAt: now - 10 * 60_000,
          lastPrompt: 172_000,
          limits: [
            { label: '5h', percent: 100, resetsAt: now + 3 * 60_000 },
            { label: '7d', percent: 95, resetsAt: now + (17 * 60 + 16) * 60_000 },
          ],
        },
      ]) {
        const measured = await measure(busy)
        // model names differ in length by session, not by the minute: leave that column's top out
        expect(measured.lengths.filter((_, i) => i !== 1)).toEqual(calm.lengths.filter((_, i) => i !== 1))
        expect(measured.widths).toEqual(calm.widths)
      }
      expect(calm.widths.every(w => typeof w === 'number')).toBe(true)
    })
  }

  // Nothing is ever hidden: all five columns at any width, and they fit a narrow window.
  for (const surface of ['desktop', 'terminal'] as const) {
    test(`shows every column at any width on ${surface}`, async ($, on) => {
      const now = Date.now()
      seed(on, base(now), now)
      const shown = async (bodyColumns: number) => {
        const ui = await $.ui.mount({ ...BAR, surface, props: { ...BAR.props, bodyColumns } })
        const boxes = await ui.findAll({ type: 'Box' })
        const columns = boxes.filter(b => b.props.flexDirection === 'column' && b.props.alignItems === 'center')
        const text = plain((await ui.findAll({ type: 'Text' })).map(t => t.text).join(''))
        await ui.unmount()
        return { columns, text }
      }
      for (const width of [140, 100, 80]) {
        const band = await shown(width)
        expect(band.columns).toHaveLength(5)
        for (const figure of ['42%', '84k/200k', '⎇ main', 'cache', '1h 12m', '~$4.20', '5h 23%', '7d 41%', '↻ 3d4h']) {
          expect(band.text).toContain(figure)
        }
        // the five columns and the gaps between them fit a narrow window
        const widths = band.columns.map(c => Number(c.props.minWidth))
        expect(widths.reduce((a, b) => a + b, 0) + widths.length - 1).toBeLessThanOrEqual(95)
      }
    })
  }

  test('keeps every colour of the bar readable, none white', async ($, on) => {
    const now = Date.now()
    seed(on, { ...base(now), contextPercent: 95, contextTokens: 190_000 }, now)
    const ui = await $.ui.mount({ ...BAR, surface: 'terminal' })
    const colours = (await ui.findAll({ type: 'Text' }))
      .map(t => t.props.color)
      .filter((c): c is string => typeof c === 'string' && c.startsWith('#'))
      // the dividers are meant to stay quiet, so they are not text to read
      .filter(c => c !== '#3a3a46')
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
