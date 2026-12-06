export type Cycle = {
  /** Warnings already given since the last compaction: 0, 1, 2. */
  delivered: number[]
  /** When the first warning of this cycle went out (ms), or null. */
  firstWarnAt: number | null
  /** The notes path, fixed the first time it is worked out so a folder change can't lose it. */
  notes?: string
}

declare module 'claude-code' {
  interface PluginState {
    'ez-compact': { cycle: Cycle }
  }
}
