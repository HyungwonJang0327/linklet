import { betterAuth } from 'better-auth'
import { prismaAdapter } from 'better-auth/adapters/prisma'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { canConnect } from '../../prisma/lib/tcp-probe.mts'

import type { AUTH_IP_ADDRESS as AuthIpAddress, AUTH_RATE_LIMIT as AuthRateLimit } from './auth'
import type { db as Db } from './db'

// FEATURES F12 통합 — Better Auth 요청 빈도 제한이 실제 테스트 DB 의 `rate_limits` 테이블로 동작하는지(decisions/link-preview.md R5).
// 운영 인스턴스(server/auth)는 NODE_ENV=production 에서만 제한을 켜므로, 같은 설정(AUTH_RATE_LIMIT)·같은 어댑터에
// `enabled: true` 만 더한 인스턴스를 여기서 만든다. Google 왕복은 없다 — `/sign-in/social` 은 인가 URL 만 만들어 돌려준다.
// 테스트 DB 가 떠 있지 않으면 skip. 클라이언트 ID·시크릿은 가짜 값이다.

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

const BASE_URL = 'http://linklet.test'
const CLIENT_IP = '203.0.113.9'
/** Better Auth 기본 규칙: `/sign-in*` 은 10 초에 3 회 */
const SIGN_IN_MAX = 3

describe.skipIf(!reachable)(
  'Better Auth 요청 빈도 제한 — 통합 (로컬 테스트 DB, 미기동이면 skip)',
  () => {
    let db: typeof Db
    let resetTestDatabase: (client: typeof Db) => Promise<void>
    let handler: (request: Request) => Promise<Response>

    beforeAll(async () => {
      ;({ db } = await import('./db'))
      ;({ resetTestDatabase } = await import('./test-db'))
      const { AUTH_IP_ADDRESS, AUTH_RATE_LIMIT } = (await import('./auth')) as {
        AUTH_IP_ADDRESS: typeof AuthIpAddress
        AUTH_RATE_LIMIT: typeof AuthRateLimit
      }
      const instance = betterAuth({
        baseURL: BASE_URL,
        secret: 'test-only-secret-not-used-anywhere-else',
        database: prismaAdapter(db, { provider: 'postgresql' }),
        socialProviders: {
          google: { clientId: 'test-client-id', clientSecret: 'test-client-secret' },
        },
        advanced: { database: { generateId: false }, ipAddress: AUTH_IP_ADDRESS },
        telemetry: { enabled: false },
        logger: { disabled: true },
        rateLimit: { ...AUTH_RATE_LIMIT, enabled: true },
      })
      handler = instance.handler
    })

    beforeEach(async () => {
      await resetTestDatabase(db)
    })

    afterAll(async () => {
      await db.$disconnect()
    })

    function signIn(
      ip: string = CLIENT_IP,
      headers: Record<string, string> = { 'x-forwarded-for': ip },
    ): Promise<Response> {
      return handler(
        new Request(`${BASE_URL}/api/auth/sign-in/social`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({ provider: 'google', callbackURL: '/' }),
        }),
      )
    }

    /** 카운터 행 키의 IP 부분 (`{ip}|{path}`) */
    async function countedIps(): Promise<string[]> {
      const rows = await db.rateLimit.findMany()
      return rows.map((row) => row.key.split('|')[0] ?? '')
    }

    it('창 안에서 허용 횟수까지는 통과하고 rate_limits 에 한 행으로 센다', async () => {
      for (let attempt = 1; attempt <= SIGN_IN_MAX; attempt++) {
        const res = await signIn()
        expect(res.status, `attempt ${attempt}`).toBe(200)
      }

      const rows = await db.rateLimit.findMany()
      expect(rows).toHaveLength(1)
      const row = rows[0]
      expect(row?.count).toBe(SIGN_IN_MAX)
      expect(row?.key).toContain('/sign-in/social')
      // lastRequest 는 ms 시각(BigInt 컬럼) — 방금 시각이어야 한다
      expect(typeof row?.lastRequest).toBe('bigint')
      expect(Math.abs(Date.now() - Number(row?.lastRequest))).toBeLessThan(10_000)
      // id 는 SDK 가 보내지 않고 Prisma 기본값(UUID v7)으로 만들어진다
      expect(row?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/)
    })

    it('허용 횟수를 넘으면 429 — Better Auth 응답 모양({ message } + X-Retry-After), 카운터는 더 늘지 않는다', async () => {
      for (let attempt = 1; attempt <= SIGN_IN_MAX; attempt++) await signIn()

      const res = await signIn()
      expect(res.status).toBe(429)
      const retryAfter = Number(res.headers.get('x-retry-after'))
      expect(retryAfter).toBeGreaterThanOrEqual(1)
      expect(retryAfter).toBeLessThanOrEqual(10)
      // 우리 `{ error: { code } }` 모양이 아니다 — 클라이언트는 HTTP 429 만 보고 RATE_LIMITED 로 바꾼다(R6)
      const body: unknown = await res.json()
      expect(body).toEqual({ message: expect.any(String) })

      const row = await db.rateLimit.findFirstOrThrow()
      expect(row.count).toBe(SIGN_IN_MAX)
    })

    it('다른 IP 는 따로 센다', async () => {
      for (let attempt = 1; attempt <= SIGN_IN_MAX; attempt++) await signIn()
      expect((await signIn()).status).toBe(429)

      expect((await signIn('198.51.100.20')).status).toBe(200)
      expect(await db.rateLimit.count()).toBe(2)
    })

    // R8 — 헤더 판정. 이 프로세스는 NODE_ENV=test 라 IP 를 모르면 Better Auth 가 127.0.0.1 로 대신한다
    // (운영의 공유 버킷 `no-trusted-ip` 는 auth-ip-production.integration.test.ts)
    it('x-forwarded-for 의 주소 1개를 IP 로 쓴다', async () => {
      await signIn()
      expect(await countedIps()).toEqual([CLIENT_IP])
    })

    it('x-forwarded-for 에 주소가 여러 개면 어느 것도 믿지 않는다 — 앞쪽은 위조할 수 있다', async () => {
      await signIn(CLIENT_IP, { 'x-forwarded-for': `${CLIENT_IP}, 198.51.100.20` })
      expect(await countedIps()).toEqual(['127.0.0.1'])
    })

    it('다른 헤더(x-real-ip·x-vercel-forwarded-for)는 읽지 않는다', async () => {
      await signIn(CLIENT_IP, { 'x-real-ip': CLIENT_IP, 'x-vercel-forwarded-for': CLIENT_IP })
      expect(await countedIps()).toEqual(['127.0.0.1'])
    })

    it('창이 지난 카운터는 다시 1 부터 센다', async () => {
      for (let attempt = 1; attempt <= SIGN_IN_MAX; attempt++) await signIn()
      // 창(10 초)이 지난 것처럼 마지막 요청 시각을 과거로 옮긴다
      await db.rateLimit.updateMany({ data: { lastRequest: BigInt(Date.now() - 11_000) } })

      expect((await signIn()).status).toBe(200)
      const row = await db.rateLimit.findFirstOrThrow()
      expect(row.count).toBe(1)
    })
  },
)
