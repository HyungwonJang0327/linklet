import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import { wishlistDetailDtoSchema } from '@/features/wishlist'
import type { db as Db } from '@/server/db'
import { dataBodySchema } from '@/shared/lib/api-schemas'

import { canConnect } from '../../../../../prisma/lib/tcp-probe.mts'

import type * as Route from './route'

// /api/wishlists/{id} — 세션 조회(getRequester)만 바꿔 끼운다. 권한 표 전체는 서비스 통합 테스트가 맡고, 여기서는 HTTP 모양을 본다.
// 테스트 DB 가 떠 있지 않으면 skip.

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

describe.skipIf(!reachable)('/api/wishlists/{id} — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let route: typeof Route
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let userId: string
  let id: string

  const call = (method: keyof typeof Route, target: string, body?: unknown) =>
    route[method](
      new NextRequest(`http://linklet.test/api/wishlists/${target}`, {
        method,
        ...(body !== undefined && {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      }),
      { params: Promise.resolve({ id: target }) },
    )

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    route = await import('./route')
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    userId = (await db.user.create({ data: { name: 'owner', email: 'owner@example.test' } })).id
    id = (await db.wishlist.create({ data: { userId, title: '생일' } })).id
    getRequester.mockResolvedValue({ kind: 'user', userId, role: 'user' })
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  it('GET — 200, 응답이 명세 스키마와 맞고 사용자 정보가 없다', async () => {
    const res = await call('GET', id)
    expect(res.status).toBe(200)
    const text = await res.text()
    const { data } = dataBodySchema(wishlistDetailDtoSchema).parse(JSON.parse(text))
    expect(data).toMatchObject({ id, title: '생일', items: [] })
    expect(text).not.toContain(userId)
    expect(text).not.toContain('owner@example.test')
  })

  it('GET — UUID 가 아닌 id 는 없는 id 와 같은 404', async () => {
    const malformed = await call('GET', 'not-a-uuid')
    const missing = await call('GET', '019b0000-0000-7000-8000-000000000000')
    expect([malformed.status, missing.status]).toEqual([404, 404])
    expect(await malformed.json()).toStrictEqual(await missing.json())
  })

  it('PATCH — 200, 보낸 필드만 바뀐다', async () => {
    const res = await call('PATCH', id, { category: 'birthday', isPublic: false })
    expect(res.status).toBe(200)
    const { data } = dataBodySchema(wishlistDetailDtoSchema).parse(await res.json())
    expect(data).toMatchObject({ id, title: '생일', category: 'birthday', isPublic: false })
  })

  it.each([
    ['바꿀 필드 없음', {}, [{ path: '', code: 'custom' }]],
    ['빈 제목', { title: ' ' }, [{ path: 'title', code: 'too_small' }]],
  ])('PATCH %s — 400, 그대로', async (_name, body, details) => {
    const res = await call('PATCH', id, body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatchObject({ code: 'VALIDATION_FAILED', details })
    expect(await db.wishlist.findUnique({ where: { id } })).toMatchObject({ title: '생일' })
  })

  it('DELETE — 204 본문 없음, 다시 지우면 404', async () => {
    const res = await call('DELETE', id)
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(await db.wishlist.count()).toBe(0)
    expect((await call('DELETE', id)).status).toBe(404)
  })
})
