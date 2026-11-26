export type CacheTtl = '5m' | '1h'

export type CacheSnapshot = {
  lastAt: number
  expiresAt: number
  ttl: CacheTtl
  model: string
  contextTokens: number
  warnedFor: number | null
  expiredFor: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'cache-timer': { cache: CacheSnapshot | null; tick: number; hidden: boolean }
  }
}
