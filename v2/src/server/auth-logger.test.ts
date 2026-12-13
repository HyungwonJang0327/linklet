import { describe, expect, it, vi } from 'vitest'

import { ClientIpUnresolvedError, CLIENT_IP_UNRESOLVED_WARNING, createAuthLog } from './auth-logger'
import { createLogger } from './logger'

// decisions/link-preview.md R8 — 클라이언트 IP 를 못 구했다는 SDK 경고만 Sentry(unexpected)로, 나머지는 그대로 로그 한 줄

function setup() {
  const sink = { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const capture = vi.fn()
  const log = createAuthLog(createLogger({ nodeEnv: 'test', silent: false, sink, capture }))
  return { sink, capture, log }
}

const SDK_IP_WARNING = `${CLIENT_IP_UNRESOLVED_WARNING} and is falling back to a single shared per-path bucket. Ensure your runtime forwards a trusted client IP header, then set \`advanced.ipAddress.ipAddressHeaders\` or \`advanced.ipAddress.trustedProxies\` so the address can be resolved.`

describe('createAuthLog — 클라이언트 IP 경고', () => {
  it('Sentry 로 보낸다 — 고정 이벤트 하나', () => {
    const { capture, log } = setup()
    log('warn', SDK_IP_WARNING)

    expect(capture).toHaveBeenCalledTimes(1)
    const [error] = capture.mock.calls[0] ?? []
    expect(error).toBeInstanceOf(ClientIpUnresolvedError)
    expect((error as Error).name).toBe('ClientIpUnresolvedError')
  })

  it('콘솔에는 warn 이 아니라 unexpected_error 한 줄이 남는다', () => {
    const { sink, log } = setup()
    log('warn', SDK_IP_WARNING)

    expect(sink.warn).not.toHaveBeenCalled()
    expect(sink.error).toHaveBeenCalledTimes(1)
    const line: unknown = JSON.parse(String(sink.error.mock.calls[0]?.[0]))
    expect(line).toMatchObject({
      level: 'error',
      event: 'unexpected_error',
      errorName: 'ClientIpUnresolvedError',
    })
  })

  it('같은 문구라도 warn 이 아니면 올리지 않는다', () => {
    const { capture, log } = setup()
    log('info', SDK_IP_WARNING)
    expect(capture).not.toHaveBeenCalled()
  })
})

describe('createAuthLog — 그 밖의 SDK 로그', () => {
  it.each([
    ['error', 'error'],
    ['warn', 'warn'],
    ['info', 'log'],
    ['debug', 'log'],
  ] as const)('%s → 콘솔 %s 한 줄(event auth.sdk), Sentry 없음', (level, sinkMethod) => {
    const { sink, capture, log } = setup()
    log(level, 'Some SDK message')

    expect(capture).not.toHaveBeenCalled()
    expect(sink[sinkMethod]).toHaveBeenCalledTimes(1)
    const line: unknown = JSON.parse(String(sink[sinkMethod].mock.calls[0]?.[0]))
    expect(line).toMatchObject({ event: 'auth.sdk', message: 'Some SDK message' })
  })
})
