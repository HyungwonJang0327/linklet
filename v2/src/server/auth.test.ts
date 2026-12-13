import { afterEach, describe, expect, it, vi } from 'vitest'

import { auth, AUTH_IP_ADDRESS, AUTH_RATE_LIMIT } from './auth'
import { ClientIpUnresolvedError, CLIENT_IP_UNRESOLVED_WARNING } from './auth-logger'
import { logger } from './logger'

// 실제 `auth` 인스턴스에 설정이 연결돼 있는지 — decisions/link-preview.md R5·R8.
// 통합 테스트(auth-rate-limit·auth-ip-production)는 상수로 인스턴스를 따로 만들어 동작을 보고, 여기서는 auth.ts 의 연결만 본다
// (리뷰 2026-12-13 M1 — auth.ts 에서 세 줄을 지워도 다른 테스트는 통과했다). DB 에는 붙지 않는다.

afterEach(() => {
  vi.restoreAllMocks()
})

describe('server/auth — 설정 연결', () => {
  it('요청 빈도 제한은 DB 저장(R5)', () => {
    expect(auth.options.rateLimit).toBe(AUTH_RATE_LIMIT)
  })

  it('클라이언트 IP 는 x-forwarded-for 만(R8)', () => {
    expect(auth.options.advanced?.ipAddress).toBe(AUTH_IP_ADDRESS)
  })

  it('SDK 가 남기는 IP 경고는 Sentry 로 간다 — SDK logger 를 거쳐 createAuthLog 까지(R8)', async () => {
    const unexpected = vi.spyOn(logger, 'unexpected').mockImplementation(() => {})
    const { logger: sdkLogger } = await auth.$context

    sdkLogger.warn(
      `${CLIENT_IP_UNRESOLVED_WARNING} and is falling back to a single shared per-path bucket.`,
    )

    expect(unexpected).toHaveBeenCalledTimes(1)
    expect(unexpected.mock.calls[0]?.[0]).toBeInstanceOf(ClientIpUnresolvedError)
  })

  // level 'warn' 은 SDK 기본값과 같아(@better-auth/core env/logger) 지워도 동작이 같다 — 아래는 결과 동작만 본다
  it('다른 SDK 경고는 auth.sdk 한 줄, info 는 level warn 에서 걸러진다', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    const info = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { logger: sdkLogger } = await auth.$context

    sdkLogger.warn('Some other warning')
    sdkLogger.info('Some info')

    expect(warn).toHaveBeenCalledWith('auth.sdk', { message: 'Some other warning' })
    expect(info).not.toHaveBeenCalled()
  })
})
