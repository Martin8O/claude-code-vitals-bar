// The session band's state contract: what it reads while drawing.

export type BandLimit = {
  /** `5h`, `7d`, or the engine's own name for another window. */
  label: string
  /** 0 to 100. */
  percent: number
  /** When the window resets, epoch milliseconds; null when not reported. */
  resetsAt: number | null
}

export type BandView = {
  project: string
  model: string
  effort: string
  branch: string | null
  dirtyFiles: number
  linesAdded: number
  linesRemoved: number
  startedAt: number | null
  costUsd: number | null
  contextTokens: number | null
  contextWindow: number
  contextPercent: number | null
  /** Average context growth per answer, tokens; null until two answers were seen. */
  perAnswer: number | null
  /** When the last main-loop request was sent, epoch milliseconds. */
  cacheAt: number | null
  cacheTtl: '5m' | '1h' | null
  cacheRead: number
  cacheWrite: number
  cacheUncached: number
  /** The last request's whole prompt: what a cold cache writes again. */
  lastPrompt: number
  limits: BandLimit[]
}

declare module 'claude-code' {
  interface PluginState {
    'session-band': {
      view: BandView
      tick: number
    }
  }
}
