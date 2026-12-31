import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import { itemDtoSchema } from '@/features/wishlist'
import type { db as Db } from '@/server/db'
import { dataBodySchema } from '@/shared/lib/api-schemas'

import { canConnect } from '../../../../../prisma/lib/tcp-probe.mts'

import type * as Route from './route'

// /api/items/{id} — 세션 조회(getRequester)만 바꿔 끼운다. 권한 표 전체는 서비스 통합 테스트가 맡고, 여기서는 HTTP 모양을 본다.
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

describe.skipIf(!reachable)('/api/items/{id} — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let route: typeof Route
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let userId: string
  let id: string

  const call = (method: keyof typeof Route, target: string, body?: unknown) =>
    route[method](
      new NextRequest(`http://linklet.test/api/items/${target}`, {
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
    const { items } = await db.wishlist.create({
      data: {
        userId,
        title: '생일',
        items: { create: { title: '컵', productUrl: 'https://shop.example.com/' } },
      },
      include: { items: true },
    })
    id = items[0]?.id ?? ''
    getRequester.mockResolvedValue({ kind: 'user', userId, role: 'user' })
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  it('PATCH 받음 표시 — 200, 응답이 명세 스키마와 맞다', async () => {
    const res = await call('PATCH', id, { isReceived: true })
    expect(res.status).toBe(200)
    const { data } = dataBodySchema(itemDtoSchema).parse(await res.json())
    expect(data).toMatchObject({ id, title: '컵', isReceived: true })
  })

  it.each([
    ['바꿀 필드 없음', {}, [{ path: '', code: 'custom' }]],
    [
      'http(s) 아님',
      { productUrl: 'ftp://a.example' },
      [{ path: 'productUrl', code: 'invalid_format' }],
    ],
  ])('PATCH %s — 400', async (_name, body, details) => {
    const res = await call('PATCH', id, body)
    expect(res.status).toBe(400)
    expect((await res.json()).error.details).toEqual(details)
  })

  it('UUID 가 아닌 id 는 없는 id 와 같은 404', async () => {
    const malformed = await call('PATCH', 'not-a-uuid', { isReceived: true })
    const missing = await call('PATCH', '019b0000-0000-7000-8000-000000000000', {
      isReceived: true,
    })
    expect([malformed.status, missing.status]).toEqual([404, 404])
    expect(await malformed.json()).toStrictEqual(await missing.json())
  })

  it('DELETE — 204 본문 없음, 다시 지우면 404', async () => {
    const res = await call('DELETE', id)
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(await db.wishlistItem.count()).toBe(0)
    expect((await call('DELETE', id)).status).toBe(404)
  })
})
