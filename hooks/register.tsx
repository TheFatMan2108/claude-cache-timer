import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer, TurnUsage } from 'claude-code'
import type { CacheSnapshot, CacheTtl } from '../types'

const cache = atom({ plugin: 'cache-timer', key: 'cache' } as const, null)
const tick = atom({ plugin: 'cache-timer', key: 'tick' } as const, 0)
const hidden = atom({ plugin: 'cache-timer', key: 'hidden' } as const, false)

const MINUTE = 60_000
const WARN_MS = 5 * MINUTE
const TICK_MS = 15_000
const TTL_MS: Record<CacheTtl, number> = { '5m': 5 * MINUTE, '1h': 60 * MINUTE }

// Check longer versions before their shared prefixes.
const RATES: readonly (readonly [prefix: string, input: number, read?: number])[] = [
  ['claude-fable-5-2', 8, 0.20],
  ['claude-mythos-5-2', 8, 0.20],
  ['claude-fable-5-1', 10],
  ['claude-mythos-5-1', 10],
  ['claude-opus-5-5', 4, 0.20],
  ['claude-opus-4-8', 5],
  ['claude-opus-4-7', 5],
  ['claude-opus-4-6', 5],
  ['claude-sonnet-5-5', 2, 0.10],
  ['claude-sonnet-4-6', 3],
  ['claude-haiku-5-5', 0.10],
  ['claude-haiku-4-5', 1],
  ['claude-fable-5', 10],
  ['claude-opus-5', 5],
  ['claude-sonnet-5', 2],
]

function cacheTtl(usage: TurnUsage, previous: CacheSnapshot | null): CacheTtl | null {
  if ((usage.ephemeral_1h_input_tokens ?? 0) > 0) return '1h'
  if ((usage.ephemeral_5m_input_tokens ?? 0) > 0 || usage.cache_creation_input_tokens > 0) return '5m'
  return usage.cache_read_input_tokens > 0 ? previous?.ttl ?? '5m' : null
}

function estimate(snapshot: CacheSnapshot) {
  const model = snapshot.model.toLowerCase().replace(/\[.*\]$/, '')
  const rate = RATES.find(([prefix]) => model.startsWith(prefix))
  const input = rate?.[1] ?? 5
  const millions = snapshot.contextTokens / 1_000_000
  const write = millions * input * (snapshot.ttl === '1h' ? 2 : 1.25)
  const read = millions * (rate?.[2] ?? 0.1 * input)
  return { write, read, difference: write - read, label: rate ? 'ước tính' : 'ước tính, giá đoán' }
}

function dollars(cost: number) {
  return cost > 0 && cost < 0.01 ? '<$0.01' : '~$' + cost.toFixed(2)
}

function countdown(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

function compactTokens(tokens: number) {
  return tokens >= 1000 ? Math.round(tokens / 1000) + 'k' : String(tokens)
}

function prettyModel(id: string) {
  const match = /^claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[^\]]+\])?$/i.exec(id)
  if (!match?.[1]) return id
  const [, family, major, minor] = match
  return family.charAt(0).toUpperCase() + family.slice(1).toLowerCase() + ' ' + major + (minor ? '.' + minor : '')
}

function localTime(timestamp: number) {
  const date = new Date(timestamp)
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
}

function groupedTokens(tokens: number) {
  return String(tokens).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

function ttlLabel(ttl: CacheTtl) {
  return ttl === '1h' ? '1 giờ' : '5 phút'
}

type Lifecycle = {
  timers: Timer[]
  scheduled?: number
  generation: number
  requestPending: boolean
}

function cancelTimers(lifecycle: Lifecycle) {
  lifecycle.generation += 1
  for (const timer of lifecycle.timers) timer.cancel()
  lifecycle.timers = []
  lifecycle.scheduled = undefined
}

function showStatus($: EngineInterface, left: number) {
  $.ui.status(left > 0 ? 'cache ' + countdown(left) : 'cache nguội')
}

function schedule($: EngineInterface, snapshot: CacheSnapshot, now: number, lifecycle: Lifecycle) {
  if (lifecycle.requestPending || lifecycle.scheduled === snapshot.lastAt) return
  cancelTimers(lifecycle)
  lifecycle.scheduled = snapshot.lastAt
  const currentGeneration = lifecycle.generation
  const left = snapshot.expiresAt - now

  async function refresh(alert?: 'warnedFor' | 'expiredFor') {
    const now = await $.clock.now()
    if (lifecycle.generation !== currentGeneration) return
    const remaining = snapshot.expiresAt - now
    showStatus($, remaining)
    await update($, tick, () => now)
    if (lifecycle.generation !== currentGeneration || !alert) return
    if (alert === 'warnedFor' && (remaining <= 0 || remaining > WARN_MS)) return
    if (alert === 'expiredFor' && remaining > 0) return

    const saved = await update($, cache, value => {
      if (!value || value.lastAt !== snapshot.lastAt || value[alert] === value.expiresAt) return value
      return { ...value, [alert]: value.expiresAt }
    })
    if (lifecycle.generation !== currentGeneration || saved?.lastAt !== snapshot.lastAt) return

    const price = estimate(saved)
    const message = alert === 'expiredFor'
      ? 'Cache đã nguội. Lượt tới ghi lại ' + dollars(price.write) + ' (' + price.label + ').'
      : 'Cache sẽ nguội sau 5 phút. Gửi tin nhắn trước ' + localTime(saved.expiresAt)
        + ' để giữ, nếu không lượt tới tốn ' + dollars(price.write) + ' (' + price.label + ').'
    $.ui.toast(message)
    await $.ui.notify(message, { title: 'Prompt cache' }).catch(() => undefined)
  }

  if (left > 0) {
    const interval = $.clock.every(TICK_MS, () => refresh())
    lifecycle.timers.push(interval)
    if (snapshot.warnedFor !== snapshot.expiresAt) {
      lifecycle.timers.push($.clock.after(Math.max(0, left - WARN_MS), () => refresh('warnedFor')))
    }
    lifecycle.timers.push($.clock.after(left, () => {
      interval.cancel()
      return refresh('expiredFor')
    }))
  } else if (snapshot.expiredFor !== snapshot.expiresAt) {
    lifecycle.timers.push($.clock.after(0, () => refresh('expiredFor')))
  } else {
    lifecycle.timers.push($.clock.after(0, () => refresh()))
  }
}

export const register: Register = (on, _options) => {
  const lifecycle: Lifecycle = { timers: [], generation: 0, requestPending: false }

  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) return yield* next(e)
    const at = await $.clock.now()
    cancelTimers(lifecycle)
    lifecycle.requestPending = true
    try {
      const result = yield* next(e)
      const usage = result.usage
      if (usage) {
        await update($, cache, previous => {
          const ttl = cacheTtl(usage, previous)
          if (!ttl) return previous
          return {
            lastAt: at,
            expiresAt: at + TTL_MS[ttl],
            ttl,
            model: usage.model || e.model,
            contextTokens: usage.input_tokens + usage.cache_read_input_tokens
              + usage.cache_creation_input_tokens + usage.output_tokens,
            warnedFor: null,
            expiredFor: null,
          }
        })
      }
      return result
    } finally {
      lifecycle.requestPending = false
      const snapshot = await read($, cache)
      if (snapshot) {
        const now = await $.clock.now()
        showStatus($, snapshot.expiresAt - now)
        schedule($, snapshot, now, lifecycle)
      }
    }
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'cache', description: 'Xem thời hạn và chi phí ước tính của prompt cache' })
    const snapshot = await read($, cache)
    if (snapshot) schedule($, snapshot, await $.clock.now(), lifecycle)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    cancelTimers(lifecycle)
    if (e.reason === 'clear') {
      await update($, cache, () => null)
      $.ui.status(undefined)
    }
    return next(e)
  })

  on('command.run', { command: 'cache' }, async $ => {
    const snapshot = await read($, cache)
    if (!snapshot) return { text: 'Chưa ghi nhận prompt cache trong phiên này.' }
    const left = snapshot.expiresAt - await $.clock.now()
    const price = estimate(snapshot)
    const expires = localTime(snapshot.expiresAt)
    const row = (label: string, value: string) => label.padEnd(10) + value
    const lines = [
      left > 0
        ? 'Cache đang ấm, còn ' + countdown(left) + ', nguội lúc ' + expires
        : 'Cache đã nguội lúc ' + expires,
      row('Loại', ttlLabel(snapshot.ttl)),
      row('Context', groupedTokens(snapshot.contextTokens) + ' token, ' + prettyModel(snapshot.model)),
      row('Để nguội', dollars(price.write) + ' để ghi lại cache'),
      row('Giữ ấm', dollars(price.read) + ' để đọc lại cache'),
    ]
    if (left > 0) lines.push(row('Tiết kiệm', dollars(price.difference) + ' nếu gửi tin trước ' + expires))
    lines.push('Chi phí ước tính theo bảng giá niêm yết, không phải hóa đơn.')
    return { text: lines.join('\n') }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || e.props.view.agentId !== undefined) return next(e)
    const snapshot = await read($, cache)
    if (!snapshot) return next(e)

    await read($, tick)
    const now = await $.clock.now()
    schedule($, snapshot, now, lifecycle)
    const isHidden = await read($, hidden)
    const left = snapshot.expiresAt - now
    const expired = left <= 0
    const cooling = !expired && left <= WARN_MS
    const color = expired ? 'error' : cooling ? 'warning' : 'success'
    const status = expired ? 'Đã nguội' : cooling ? 'Sắp nguội' : 'Ấm'
    const time = countdown(left)
    const wide = e.props.bodyColumns >= 72
    const { Box, Button, Progress, Text } = $.ui.resolve(e)

    const price = estimate(snapshot)
    const tokens = compactTokens(snapshot.contextTokens) + ' token'
    const progress = !expired && (
      <Box flexGrow={1} minWidth={10}>
        <Progress label="Thời gian cache còn lại" value={left} max={TTL_MS[snapshot.ttl]} valueText={'còn ' + time} color={color} />
      </Box>
    )
    const costs = !expired && (
      <Box flexDirection="row" alignItems="center" flexWrap="wrap" gap="sm">
        <Text size="footnote">
          <Text dimColor>Để nguội </Text><Text color="text" weight="medium">{dollars(price.write)}</Text>
        </Text>
        <Text size="footnote">
          <Text dimColor>Giữ ấm </Text><Text color="text" weight="medium">{dollars(price.read)}</Text>
        </Text>
        <Text dimColor size="caption">{price.label}</Text>
      </Box>
    )
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" alignItems="center" gap="sm">
          <Text color={color} weight="semibold">{'● ' + (isHidden && !expired ? time : status)}</Text>
          {!isHidden && !expired && <Text size="heading" weight="semibold" tabular color="text">{time}</Text>}
          {!isHidden && expired && (
            <Text dimColor size="footnote">{'Lượt tới ghi lại ' + tokens + ', ' + dollars(price.write)}</Text>
          )}
          {!isHidden && wide && progress}
          {!isHidden && wide && costs}
          <Button key="cache-toggle" label={isHidden ? 'Hiện' : 'Thu gọn'} onPress={() => update($, hidden, value => !value)} />
        </Box>
        {!isHidden && !wide && progress}
        {!isHidden && !wide && costs}
        {!isHidden && cooling && (
          <Text color="warning" size="footnote">
            {'Gửi tin nhắn trước ' + localTime(snapshot.expiresAt) + ' để giữ cache, tiết kiệm ' + dollars(price.difference)}
          </Text>
        )}
        {!isHidden && wide && !expired && !cooling && (
          <Text dimColor size="footnote">
            {'Cache ' + ttlLabel(snapshot.ttl) + ', ' + tokens + ', ' + prettyModel(snapshot.model)}
          </Text>
        )}
      </Box>
    )
  })
}
