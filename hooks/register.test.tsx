import type { TurnStepInput, TurnUsage } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { CacheSnapshot } from '../types'

const MINUTE = 60_000
const OPUS: TurnUsage = {
  model: 'claude-opus-5-5[1m]',
  input_tokens: 5_000,
  output_tokens: 5_000,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 190_000,
}
const STEP: TurnStepInput = { turnId: 'main', index: 0, model: OPUS.model, messageCount: 2 }
const EXPIRES = new Date(60 * MINUTE)
const DEADLINE = String(EXPIRES.getHours()).padStart(2, '0') + ':' + String(EXPIRES.getMinutes()).padStart(2, '0')
const COLD_TOAST = 'Cache đã nguội. Lượt tới ghi lại ~$1.60 (ước tính).'
const BAND = {
  plugin: 'cache-timer',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 5,
    bodyColumns: 140,
    scroll: { offset: 0, bodyRows: 5 },
    view: {},
  },
} as const

test('forwards streamed chunks, prices Opus 5.5, and times the 1h TTL from request start', async ($, on) => {
  const clock = mock.clock(on, { now: 0 })
  on('command.register', () => ({ value: { command: 'cache' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.step', async function* (_, e) {
    await clock.advance(MINUTE)
    yield { kind: 'text', index: 0, text: 'ok' } as const
    return {
      turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn',
      usage: { ...OPUS, ephemeral_1h_input_tokens: 180_000, ephemeral_5m_input_tokens: 10_000 },
    }
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const step = $.turn.step(STEP)
  expect((await step.next()).value).toEqual({ kind: 'text', index: 0, text: 'ok' })
  expect((await step.next()).done).toBe(true)
  const report = await $.command.run({
    command: 'cache', args: '', origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 140 },
  })
  expect(report.text).toBe([
    'Cache đang ấm, còn 59:00, nguội lúc ' + DEADLINE,
    'Loại      1 giờ',
    'Context   200.000 token, Opus 5.5',
    'Để nguội  ~$1.60 để ghi lại cache',
    'Giữ ấm    ~$0.04 để đọc lại cache',
    'Tiết kiệm ~$1.56 nếu gửi tin trước ' + DEADLINE,
    'Chi phí ước tính theo bảng giá niêm yết, không phải hóa đơn.',
  ].join('\n'))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: '● Ấm' }))?.text).toBe('● Ấm')
    expect((await ui.find({ type: 'Text', text: '59:00' }))?.text).toBe('59:00')
    expect((await ui.find({ type: 'Text', text: 'Cache 1 giờ, 200k token, Opus 5.5' }))?.text).toContain('Opus 5.5')
    await ui.press({ key: 'cache-toggle' })
    expect((await ui.find({ type: 'Text', text: '● 59:00' }))?.text).toBe('● 59:00')
    expect(await ui.find({ type: 'Text', text: '● Ấm' })).toBeUndefined()
    await ui.press({ key: 'cache-toggle' })
    expect((await ui.find({ type: 'Text', text: '● Ấm' }))?.text).toBe('● Ấm')
    await ui.unmount()
  }
})

test('warns once at five minutes and shows expiry once in the band, status, and toast', async ($, on) => {
  const clock = mock.clock(on, { now: 0 })
  const toasts: string[] = []
  const notifications: string[] = []
  const statuses: (string | undefined)[] = []
  on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
  on('ui.notify', (_, e) => { notifications.push(e.text); return { value: { isSent: false, reason: 'no-surface' } } })
  on('ui.status', (_, e) => { statuses.push(e.text); return { value: undefined } })
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn',
      usage: { ...OPUS, ephemeral_1h_input_tokens: 190_000 },
    }
  })
  await $.turn.step(STEP).next()
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await clock.advance(55 * MINUTE - 1)
  expect(toasts).toEqual([])
  await clock.advance(1)
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toBe('Cache sẽ nguội sau 5 phút. Gửi tin nhắn trước ' + DEADLINE
    + ' để giữ, nếu không lượt tới tốn ~$1.60 (ước tính).')
  expect((await ui.find({ type: 'Text', text: '● Sắp nguội' }))?.text).toBe('● Sắp nguội')
  expect((await ui.find({ type: 'Text', text: '5:00' }))?.text).toBe('5:00')
  expect((await ui.find({ type: 'Text', text: /Gửi tin nhắn trước/ }))?.text)
    .toBe('Gửi tin nhắn trước ' + DEADLINE + ' để giữ cache, tiết kiệm ~$1.56')
  expect(statuses.at(-1)).toBe('cache 5:00')
  await clock.advance(5 * MINUTE)
  expect(toasts).toHaveLength(2)
  expect(toasts[1]).toBe(COLD_TOAST)
  expect(notifications).toEqual(toasts)
  expect(statuses.at(-1)).toBe('cache nguội')
  expect((await ui.find({ type: 'Text', text: '● Đã nguội' }))?.text).toBe('● Đã nguội')
  expect((await ui.find({ type: 'Text', text: /Lượt tới ghi lại/ }))?.text).toBe('Lượt tới ghi lại 200k token, ~$1.60')
  const report = await $.command.run({
    command: 'cache', args: '', origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 140 },
  })
  expect(report.text?.split('\n')[0]).toBe('Cache đã nguội lúc ' + DEADLINE)
  expect(report.text?.includes('Tiết kiệm')).toBe(false)
  await clock.advance(MINUTE)
  expect(toasts).toHaveLength(2)
  await ui.unmount()
})

test('uses 5m for a short write, refreshes on read, and ignores subagents and uncached requests', async ($, on) => {
  const clock = mock.clock(on, { now: 0 })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.notify', () => ({ value: { isSent: false, reason: 'no-surface' } }))
  on('turn.step', async function* (_, e) {
    const usages: TurnUsage[] = [
      { ...OPUS, ephemeral_5m_input_tokens: 190_000 },
      { ...OPUS, cache_creation_input_tokens: 0, cache_read_input_tokens: 190_000 },
      { ...OPUS, cache_creation_input_tokens: 0 },
      { ...OPUS, ephemeral_1h_input_tokens: 190_000 },
    ]
    return {
      turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn',
      usage: usages[e.index] ?? null,
    }
  })

  await $.turn.step(STEP).next()
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, bodyColumns: 60, isWorking: true } })
  expect((await ui.find({ type: 'Text', text: '5:00' }))?.text).toBe('5:00')
  expect((await ui.find({ type: 'Text', text: /Để nguội/ }))?.text).toContain('~$1.00')
  await clock.advance(2 * MINUTE)
  await $.turn.step({ ...STEP, index: 1 }).next()
  await clock.advance(MINUTE)
  await $.turn.step({ ...STEP, index: 2 }).next()
  await $.turn.step({ ...STEP, index: 3, agentId: 'subagent' }).next()
  expect((await ui.find({ type: 'Text', text: '4:00' }))?.text).toBe('4:00')
  await clock.advance(4 * MINUTE)
  expect((await ui.find({ type: 'Text', text: /Lượt tới ghi lại/ }))?.text).toContain('~$1.00')
  await ui.unmount()
})

test('restarts timers from retained state without repeating a warning after reload', async ($, on) => {
  const clock = mock.clock(on, { now: 56 * MINUTE })
  const toasts: string[] = []
  let saved: CacheSnapshot | null = {
    lastAt: 0, expiresAt: 60 * MINUTE, ttl: '1h', model: OPUS.model,
    contextTokens: 200_000, warnedFor: 60 * MINUTE, expiredFor: null,
  }
  let version = 1
  on('state.get', { plugin: 'cache-timer', key: 'cache' }, () => ({ value: { value: saved, version } }))
  on('state.set', { plugin: 'cache-timer', key: 'cache' }, (_, e) => {
    if (e.ifVersion !== version) return { value: { isSet: false, version } }
    saved = e.value
    version += 1
    return { value: { isSet: true, version } }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.notify', () => ({ value: { isSent: false, reason: 'no-surface' } }))
  on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: '4:00' }))?.text).toBe('4:00')
  await clock.advance(MINUTE)
  expect((await ui.find({ type: 'Text', text: '3:00' }))?.text).toBe('3:00')
  expect(toasts).toEqual([])
  await clock.advance(3 * MINUTE)
  expect(toasts).toEqual([COLD_TOAST])
  expect(saved?.expiredFor).toBe(60 * MINUTE)
  await ui.unmount()
})
