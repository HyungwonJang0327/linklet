import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../../../prisma/lib/tcp-probe.mts'

import type * as Route from './route'

// POST /api/wishlists/{id}/item-deletions — 세션 조회(getRequester)만 바꿔 끼운다. 권한 표·로그는 서비스 통합 테스트가 맡고, 여기서는 HTTP 모양을 본다.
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
  'POST /api/wishlists/{id}/item-deletions — 통합 (로컬 테스트 DB, 미기동이면 skip)',
  () => {
    let db: typeof Db
    let route: typeof Route
    let resetTestDatabase: (client: typeof Db) => Promise<void>
    let userId: string
    let id: string
    let itemIds: string[]

    const post = (target: string, body: unknown) =>
      route.POST(
        new NextRequest(`http://linklet.test/api/wishlists/${target}/item-deletions`, {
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
        include: { items: true },
      })
      id = wishlist.id
      itemIds = wishlist.items.map((item) => item.id)
      getRequester.mockResolvedValue({ kind: 'user', userId, role: 'user' })
    })

    afterAll(async () => {
      await db.$disconnect()
    })

    it('204 본문 없음, 같은 요청을 다시 보내면 409', async () => {
      const res = await post(id, { itemIds })
      expect(res.status).toBe(204)
      expect(await res.text()).toBe('')
      expect(await db.wishlistItem.count()).toBe(0)
      expect((await post(id, { itemIds })).status).toBe(409)
    })

    it('이 위시리스트에 없는 id 가 섞이면 409 — 이유가 달라도 본문이 같고 아무것도 지우지 않는다', async () => {
      const stranger = await db.user.create({ data: { name: 'x', email: 'x@example.test' } })
      const { items } = await db.wishlist.create({
        data: {
          userId: stranger.id,
          title: '남의 것',
          items: { create: { title: '컵', productUrl: 'https://shop.example.com/' } },
        },
        include: { items: true },
      })
      const missing = await post(id, {
        itemIds: [...itemIds, '019b0000-0000-7000-8000-000000000000'],
      })
      const others = await post(id, { itemIds: [...itemIds, items[0]?.id] })
      expect([missing.status, others.status]).toEqual([409, 409])
      const body = await missing.json()
      expect(body.error.code).toBe('CONFLICT')
      expect(body.error).not.toHaveProperty('details')
      expect(await others.json()).toStrictEqual(body)
      expect(await db.wishlistItem.count()).toBe(3)
    })

    it.each([
      ['빈 배열', [], 'too_small'],
      ['배열 아님', 'x', 'invalid_type'],
    ])('%s — 400', async (_name, value, code) => {
      const res = await post(id, { itemIds: value })
      expect(res.status).toBe(400)
      expect((await res.json()).error.details).toEqual([{ path: 'itemIds', code }])
    })

    it('UUID 가 아닌 위시리스트 id — 404', async () => {
      expect((await post('not-a-uuid', { itemIds })).status).toBe(404)
    })
  },
)
