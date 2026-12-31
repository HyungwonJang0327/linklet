import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import { wishlistSummaryDtoSchema } from '@/features/wishlist'
import type { db as Db } from '@/server/db'
import { listBodySchema } from '@/shared/lib/api-schemas'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

import type { GET as Get } from './route'

// GET /api/wishlists — 세션 조회(getRequester)만 바꿔 끼우고 권한 판정·서비스·DB·응답 헬퍼는 실제 코드가 돈다.
// 실제 세션 쿠키로 도는 경로는 e2e/wishlists-api.spec.ts. 테스트 DB 가 떠 있지 않으면 skip.

const { getRequester } = vi.hoisted(() => ({ getRequester: vi.fn<() => Promise<Requester>>() }))

vi.mock('@/features/auth', async () => ({
  ...(await vi.importActual<object>('@/features/auth/server/authorization')),
  getRequester,
}))

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

describe.skipIf(!reachable)('GET /api/wishlists — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let GET: typeof Get
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let userId: string

  const get = () =>
    GET(new NextRequest('http://linklet.test/api/wishlists'), { params: Promise.resolve({}) })

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    ;({ GET } = await import('./route'))
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    userId = (await db.user.create({ data: { name: 'owner', email: 'owner@example.test' } })).id
    getRequester.mockResolvedValue({ kind: 'user', userId, role: 'user' })
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  it('비로그인 — 401', async () => {
    getRequester.mockResolvedValue({ kind: 'anonymous' })
    const res = await get()
    expect(res.status).toBe(401)
    expect(await res.json()).toStrictEqual({
      error: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
    })
  })

  it('0개 — 빈 배열, nextCursor null', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toStrictEqual({ data: [], nextCursor: null })
  })

  it('목록 — 응답이 명세 스키마와 맞고 사용자 정보가 없다', async () => {
    await db.wishlist.createMany({
      data: [
        { userId, title: '먼저', updatedAt: new Date(Date.UTC(2026, 0, 1)) },
        { userId, title: '나중', category: 'someday', updatedAt: new Date(Date.UTC(2026, 0, 2)) },
      ],
    })
    const text = await (await get()).text()
    const body = listBodySchema(wishlistSummaryDtoSchema).parse(JSON.parse(text))
    expect(body.data.map((row) => row.title)).toEqual(['나중', '먼저'])
    expect(text).not.toContain(userId)
    expect(text).not.toContain('owner@example.test')
  })
})
