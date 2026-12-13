import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { canConnect } from '../../prisma/lib/tcp-probe.mts'

import type { AUTH_IP_ADDRESS as AuthIpAddress, AUTH_RATE_LIMIT as AuthRateLimit } from './auth'
import { CLIENT_IP_UNRESOLVED_WARNING } from './auth-logger'
import type { db as Db } from './db'

// decisions/link-preview.md R8 — 운영(NODE_ENV=production)에서 Better Auth 가 클라이언트 IP 를 못 구하면 어떻게 되는지 고정한다
// (security-reviewer 2026-12-12 M-2). 개발·테스트에서는 SDK 가 127.0.0.1 로 대신해 이 경로가 보이지 않는다.
// SDK 는 NODE_ENV 를 모듈을 처음 읽을 때 한 번 본다(@better-auth/core env-impl) — DB 모듈을 test 로 먼저 읽고,
// NODE_ENV 를 바꾼 뒤 better-auth(와 그것을 읽는 ./auth)를 처음 import 한다. 이 파일은 따로 격리돼 돈다(Vitest 파일 단위 모듈 격리).
// 여기서 고정하는 SDK 경고 문구는 auth-logger 가 Sentry 로 올리는 조건이다.

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

const BASE_URL = 'http://linklet.test'
const SHARED_KEY = 'no-trusted-ip'

describe.skipIf(!reachable)(
  'Better Auth 클라이언트 IP — 운영 모드 통합 (로컬 테스트 DB, 미기동이면 skip)',
  () => {
    let db: typeof Db
    let resetTestDatabase: (client: typeof Db) => Promise<void>
    let handler: (request: Request) => Promise<Response>
    const warnings: string[] = []

    beforeAll(async () => {
      ;({ db } = await import('./db'))
      ;({ resetTestDatabase } = await import('./test-db'))

      // 여기부터 better-auth 를 처음 읽는다 — ./auth 도 better-auth 를 import 하므로 바꾼 뒤에 읽는다.
      // env·db·logger 모듈은 위에서 test 값으로 이미 읽혀 그대로다. TEST 도 SDK 의 테스트 판정 조건이라 비운다
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('TEST', '')
      const { AUTH_IP_ADDRESS, AUTH_RATE_LIMIT } = (await import('./auth')) as {
        AUTH_IP_ADDRESS: typeof AuthIpAddress
        AUTH_RATE_LIMIT: typeof AuthRateLimit
      }
      const { betterAuth } = await import('better-auth')
      const { prismaAdapter } = await import('better-auth/adapters/prisma')
      const instance = betterAuth({
        baseURL: BASE_URL,
        secret: 'test-only-secret-not-used-anywhere-else',
        database: prismaAdapter(db, { provider: 'postgresql' }),
        socialProviders: {
          google: { clientId: 'test-client-id', clientSecret: 'test-client-secret' },
        },
        advanced: { database: { generateId: false }, ipAddress: AUTH_IP_ADDRESS },
        telemetry: { enabled: false },
        logger: {
          level: 'warn',
          log: (_level, message) => {
            warnings.push(message)
          },
        },
        rateLimit: { ...AUTH_RATE_LIMIT, enabled: true },
      })
      handler = instance.handler
    })

    beforeEach(async () => {
      await resetTestDatabase(db)
    })

    afterAll(async () => {
      vi.unstubAllEnvs()
      await db.$disconnect()
    })

    function signIn(headers: Record<string, string>): Promise<Response> {
      return handler(
        new Request(`${BASE_URL}/api/auth/sign-in/social`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({ provider: 'google', callbackURL: '/' }),
        }),
      )
    }

    it('IP 를 못 구하면 서로 다른 요청이 한 버킷을 같이 쓴다 — 헤더 없음·주소 여러 개', async () => {
      await signIn({})
      await signIn({ 'x-forwarded-for': '203.0.113.9, 198.51.100.20' })

      const rows = await db.rateLimit.findMany()
      expect(rows).toHaveLength(1)
      expect(rows[0]?.key).toBe(`${SHARED_KEY}|/sign-in/social`)
      expect(rows[0]?.count).toBe(2)
    })

    it('그때 SDK 가 경고를 남긴다 — auth-logger 가 Sentry 로 올리는 문구', () => {
      // 앞 테스트에서 이미 한 번 남았다(SDK 는 프로세스당 1 회만 경고)
      expect(
        warnings.filter((message) => message.startsWith(CLIENT_IP_UNRESOLVED_WARNING)),
      ).toHaveLength(1)
    })

    it('주소 1개면 그 IP 로 따로 센다', async () => {
      await signIn({ 'x-forwarded-for': '203.0.113.9' })
      expect((await db.rateLimit.findFirstOrThrow()).key).toBe('203.0.113.9|/sign-in/social')
    })
  },
)
