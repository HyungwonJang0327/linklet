import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../../../../prisma/lib/tcp-probe.mts'

import type * as Route from './route'

// PUT /api/wishlists/{id}/items/order — 세션 조회(getRequester)만 바꿔 끼운다. 권한 표는 서비스 통합 테스트가 맡고, 여기서는 HTTP 모양을 본다.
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
  'PUT /api/wishlists/{id}/items/order — 통합 (로컬 테스트 DB, 미기동이면 skip)',
  () => {
    let db: typeof Db
    let route: typeof Route
    let resetTestDatabase: (client: typeof Db) => Promise<void>
    let userId: string
    let id: string
    let itemIds: string[]

    const put = (target: string, body: unknown) =>
      route.PUT(
        new NextRequest(`http://linklet.test/api/wishlists/${target}/items/order`, {
          method: 'PUT',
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
      const wishlist = await db.wishlist.create({
        data: {
          userId,
          title: '생일',
          items: {
            create: [0, 1].map((position) => ({
              title: '컵',
              productUrl: 'https://shop.example.com/',
              position,
            })),
          },
        },
        include: { items: { orderBy: { position: 'asc' } } },
      })
      id = wishlist.id
      itemIds = wishlist.items.map((item) => item.id)
      getRequester.mockResolvedValue({ kind: 'user', userId, role: 'user' })
    })

    afterAll(async () => {
      await db.$disconnect()
    })

    const orderOf = async (wishlistId: string) =>
      (await db.wishlistItem.findMany({ where: { wishlistId }, orderBy: { position: 'asc' } })).map(
        (item) => item.id,
      )

    it('204 본문 없음, 다시 보내도 같은 결과(PUT)', async () => {
      const reversed = [...itemIds].reverse()
      for (let round = 0; round < 2; round++) {
        const res = await put(id, { itemIds: reversed })
        expect(res.status).toBe(204)
        expect(await res.text()).toBe('')
        expect(await orderOf(id)).toEqual(reversed)
      }
    })

    it('누락·타인 아이템 — 같은 본문의 409, 순서 그대로', async () => {
      const stranger = await db.user.create({ data: { name: 'x', email: 'x@example.test' } })
      const { items } = await db.wishlist.create({
        data: {
          userId: stranger.id,
          title: '남의 것',
          items: { create: { title: '컵', productUrl: 'https://shop.example.com/' } },
        },
        include: { items: true },
      })
      const missing = await put(id, { itemIds: [itemIds[1]] })
      const others = await put(id, { itemIds: [itemIds[1], items[0]?.id] })
      expect([missing.status, others.status]).toEqual([409, 409])
      const body = await missing.json()
      expect(body.error.code).toBe('CONFLICT')
      expect(body.error).not.toHaveProperty('details')
      expect(await others.json()).toStrictEqual(body)
      expect(await orderOf(id)).toEqual(itemIds)
    })

    it('중복 — 400', async () => {
      const res = await put(id, { itemIds: [itemIds[0], itemIds[0]] })
      expect(res.status).toBe(400)
      expect((await res.json()).error.details).toEqual([{ path: 'itemIds', code: 'custom' }])
    })

    it('UUID 가 아닌 위시리스트 id — 404', async () => {
      expect((await put('not-a-uuid', { itemIds })).status).toBe(404)
    })
  },
)
