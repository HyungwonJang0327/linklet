import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import { itemDtoSchema } from '@/features/wishlist'
import type { db as Db } from '@/server/db'
import { dataBodySchema } from '@/shared/lib/api-schemas'

import { canConnect } from '../../../../../../prisma/lib/tcp-probe.mts'

import type * as Route from './route'

// POST /api/wishlists/{id}/items — 세션 조회(getRequester)만 바꿔 끼운다. 권한 표·상한은 서비스 통합 테스트가 맡고, 여기서는 HTTP 모양을 본다.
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

describe.skipIf(!reachable)(
  'POST /api/wishlists/{id}/items — 통합 (로컬 테스트 DB, 미기동이면 skip)',
  () => {
    let db: typeof Db
    let route: typeof Route
    let resetTestDatabase: (client: typeof Db) => Promise<void>
    let userId: string
    let id: string

    const post = (target: string, body: unknown) =>
      route.POST(
        new NextRequest(`http://linklet.test/api/wishlists/${target}/items`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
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

    it('201 + Location, 응답이 명세 스키마와 맞다', async () => {
      const res = await post(id, { title: ' 컵 ', productUrl: 'https://shop.example.com/상' })
      expect(res.status).toBe(201)
      const { data } = dataBodySchema(itemDtoSchema).parse(await res.json())
      expect(res.headers.get('location')).toBe(`/api/items/${data.id}`)
      expect(data).toMatchObject({
        title: '컵',
        productUrl: 'https://shop.example.com/%EC%83%81',
        price: null,
      })
    })

    it.each([
      [
        'http(s) 가 아닌 상품 링크',
        { productUrl: 'javascript:alert(1)' },
        'productUrl',
        'invalid_format',
      ],
      [
        '계정 정보가 붙은 상품 링크',
        { productUrl: 'https://www.coupang.com@evil.example/' },
        'productUrl',
        'not_allowed',
      ],
      ['내부 주소 이미지', { imageUrl: 'http://localhost/a.png' }, 'imageUrl', 'not_allowed'],
      ['가격 없이 통화만', { currency: 'KRW' }, 'currency', 'custom'],
    ])('%s — 400, 추가되지 않는다', async (_name, over, path, code) => {
      const res = await post(id, { title: '컵', productUrl: 'https://shop.example.com/', ...over })
      expect(res.status).toBe(400)
      expect((await res.json()).error.details).toEqual([{ path, code }])
      expect(await db.wishlistItem.count()).toBe(0)
    })

    it('쓰기 한도를 넘으면 429 + Retry-After(W24)', async () => {
      await db.requestRateLimit.create({
        data: { key: `wishlist-write:${userId}`, windowStart: new Date(), count: 120 },
      })
      const res = await post(id, { title: '컵', productUrl: 'https://shop.example.com/' })
      expect(res.status).toBe(429)
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
      expect((await res.json()).error.code).toBe('RATE_LIMITED')
      expect(await db.wishlistItem.count()).toBe(0)
    })

    it('UUID 가 아닌 위시리스트 id — 404', async () => {
      const res = await post('not-a-uuid', { title: '컵', productUrl: 'https://shop.example.com/' })
      expect(res.status).toBe(404)
    })
  },
)
