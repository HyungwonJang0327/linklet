import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

import type { db as Db } from '@/server/db'

import type { getSession as GetSession } from './session'

// FEATURES F08·F09 — 서버 세션 조회(session.ts)가 세션을 연장하지 않는지(disableRefresh, security-reviewer 2026-11-28 Info 8).
// Better Auth 는 생성 1일(updateAge) 뒤 getSession 이 expiresAt 을 늘리는데, Server Component 에서는 쿠키를 다시 내릴 수 없다 —
// 서버 읽기는 부수효과 없이, 연장은 /api/auth/get-session Route Handler 가 맡는다. 테스트 DB 미기동이면 skip. 값(토큰)은 출력하지 않는다.

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

/** better-call 서명 쿠키 — `${token}.${base64(HMAC-SHA256(secret, token))}` 를 URI 인코딩 (e2e/helpers/session.ts 와 같은 계산) */
function sessionCookieHeader(token: string, secret: string): Headers {
  const signature = createHmac('sha256', secret).update(token).digest('base64')
  const value = encodeURIComponent(`${token}.${signature}`)
  return new Headers({ cookie: `better-auth.session_token=${value}` })
}

describe.skipIf(!reachable)(
  'features/auth getSession — 통합 (로컬 테스트 DB, 미기동이면 skip)',
  () => {
    let getSession: typeof GetSession
    let db: typeof Db
    let secret: string
    let createDueSession: () => Promise<{ token: string; expiresAt: Date }>
    let resetTestDatabase: (client: typeof Db) => Promise<void>

    beforeAll(async () => {
      ;({ getSession } = await import('./session'))
      ;({ db } = await import('@/server/db'))
      ;({ resetTestDatabase } = await import('@/server/test-db'))
      const { auth } = await import('@/server/auth')
      const { env } = await import('@/shared/config/env')
      secret = env.BETTER_AUTH_SECRET

      // 연장 조건(expiresAt - expiresIn + updateAge <= now)을 만족하도록 만료를 당긴 세션 — 기본 getSession 이라면 갱신된다
      createDueSession = async () => {
        const ctx = await auth.$context
        const user = await ctx.adapter.create<{ id: string }>({
          model: 'user',
          data: {
            name: 'Test User',
            email: `user-${Date.now()}@example.test`,
            emailVerified: true,
          },
        })
        const session = await ctx.internalAdapter.createSession(user.id)
        const dueExpiresAt = new Date(
          Date.now() + (ctx.sessionConfig.expiresIn - ctx.sessionConfig.updateAge) * 1000 - 60_000,
        )
        await db.session.update({ where: { id: session.id }, data: { expiresAt: dueExpiresAt } })
        return { token: session.token, expiresAt: dueExpiresAt }
      }
    })

    beforeEach(async () => {
      await resetTestDatabase(db)
    })

    afterAll(async () => {
      await db.$disconnect()
    })

    it('서명 쿠키로 세션을 돌려주지만 expiresAt 은 그대로다 (연장 없음)', async () => {
      const { token, expiresAt } = await createDueSession()

      const session = await getSession(sessionCookieHeader(token, secret))
      expect(session?.session.token).toBe(token)

      const row = await db.session.findFirstOrThrow({ where: { token } })
      expect(row.expiresAt.getTime()).toBe(expiresAt.getTime())
    })

    it('대조 — 기본 auth.api.getSession 은 같은 세션을 연장한다 (테스트가 연장 조건을 실제로 만든다는 증명)', async () => {
      const { token, expiresAt } = await createDueSession()
      const { auth } = await import('@/server/auth')

      await auth.api.getSession({ headers: sessionCookieHeader(token, secret) })

      const row = await db.session.findFirstOrThrow({ where: { token } })
      expect(row.expiresAt.getTime()).toBeGreaterThan(expiresAt.getTime())
    })

    it('위조 서명 쿠키는 null', async () => {
      const { token } = await createDueSession()
      expect(
        await getSession(sessionCookieHeader(token, 'wrong-secret-wrong-secret-wrong-secret')),
      ).toBeNull()
    })
  },
)
