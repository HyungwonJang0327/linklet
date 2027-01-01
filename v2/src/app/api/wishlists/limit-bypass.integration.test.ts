import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import { MAX_ITEMS_PER_WISHLIST, MAX_WISHLISTS_PER_USER } from '@/features/wishlist'
import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

import type * as ItemRoute from '../items/[id]/route'
import type * as DeletionsRoute from './[id]/item-deletions/route'
import type * as ItemsRoute from './[id]/items/route'
import type * as WishlistRoute from './[id]/route'
import type * as WishlistsRoute from './route'

// 남용 방지 상한 우회 시도 — FEATURES F39, decisions/wishlist.md W8~W10. 실제 상한(20·100)으로 HTTP 요청을 겹쳐 보낸다.
// 기존 앱은 생성 때 링크를 여러 개 보내 아이템 한도를 넘길 수 있었다(AUDIT M2). 테스트 DB 가 떠 있지 않으면 skip.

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

const ITEM = { title: '컵', productUrl: 'https://shop.example.com/' }
const PARALLEL = 8

describe.skipIf(!reachable)('상한 우회 시도 — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let routes: {
    wishlists: typeof WishlistsRoute
    wishlist: typeof WishlistRoute
    items: typeof ItemsRoute
    item: typeof ItemRoute
    deletions: typeof DeletionsRoute
  }
  let userId: string

  const request = (path: string, method: string, body?: unknown) =>
    new NextRequest(`http://linklet.test${path}`, {
      method,
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
  const at = (id: string) => ({ params: Promise.resolve({ id }) })

  const createWishlist = (body: unknown) =>
    routes.wishlists.POST(request('/api/wishlists', 'POST', body), {
      params: Promise.resolve({}),
    })
  const removeWishlist = (id: string) =>
    routes.wishlist.DELETE(request(`/api/wishlists/${id}`, 'DELETE'), at(id))
  const addItem = (id: string) =>
    routes.items.POST(request(`/api/wishlists/${id}/items`, 'POST', ITEM), at(id))
  const removeItem = (id: string) =>
    routes.item.DELETE(request(`/api/items/${id}`, 'DELETE'), at(id))
  const removeItems = (id: string, itemIds: string[]) =>
    routes.deletions.POST(
      request(`/api/wishlists/${id}/item-deletions`, 'POST', { itemIds }),
      at(id),
    )

  const times = <T>(count: number, run: (index: number) => T) =>
    Array.from({ length: count }, (_, index) => run(index))
  const statusesOf = async (responses: Promise<Response>[]) =>
    (await Promise.all(responses)).map((response) => response.status).sort()

  const fillWishlists = async (count: number) => {
    await db.wishlist.createMany({ data: times(count, () => ({ userId, title: '생일' })) })
    return (await db.wishlist.findMany({ select: { id: true } })).map((row) => row.id)
  }
  const fillItems = async (count: number) => {
    const { id, items } = await db.wishlist.create({
      data: {
        userId,
        title: '생일',
        items: { create: times(count, (position) => ({ ...ITEM, position })) },
      },
      include: { items: true },
    })
    return { id, itemIds: items.map((item) => item.id) }
  }

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    routes = {
      wishlists: await import('./route'),
      wishlist: await import('./[id]/route'),
      items: await import('./[id]/items/route'),
      item: await import('../items/[id]/route'),
      deletions: await import('./[id]/item-deletions/route'),
    }
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    userId = (await db.user.create({ data: { name: 'owner', email: 'owner@example.test' } })).id
    getRequester.mockResolvedValue({ kind: 'user', userId, role: 'user' })
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  it('위시리스트 상한-1 에서 동시에 생성 — 하나만 성공, 나머지 422', async () => {
    await fillWishlists(MAX_WISHLISTS_PER_USER - 1)
    const statuses = await statusesOf(
      times(PARALLEL, (index) =>
        createWishlist(index % 2 === 0 ? { title: 'x' } : { title: 'x', item: ITEM }),
      ),
    )
    expect(statuses).toEqual([201, ...times(PARALLEL - 1, () => 422)])
    expect(await db.wishlist.count()).toBe(MAX_WISHLISTS_PER_USER)
  })

  it('아이템 상한-1 에서 동시에 추가 — 하나만 성공, 나머지 422', async () => {
    const { id } = await fillItems(MAX_ITEMS_PER_WISHLIST - 1)
    const statuses = await statusesOf(times(PARALLEL, () => addItem(id)))
    expect(statuses).toEqual([201, ...times(PARALLEL - 1, () => 422)])
    expect(await db.wishlistItem.count()).toBe(MAX_ITEMS_PER_WISHLIST)
  })

  it('생성 때 아이템을 여러 개 보내도 첫 아이템 하나만 — 배열은 400, 모르는 키는 무시(M2)', async () => {
    const many = times(MAX_ITEMS_PER_WISHLIST + 1, () => ITEM)
    expect((await createWishlist({ title: 'x', item: many })).status).toBe(400)
    expect(await db.wishlist.count()).toBe(0)

    const ignored = { items: many, productLinks: many.map((item) => item.productUrl) }
    expect((await createWishlist({ title: 'x', item: ITEM, ...ignored })).status).toBe(201)
    expect(await db.wishlistItem.count()).toBe(1)
  })

  it('가득 찬 위시리스트에서 삭제와 추가가 겹쳐도 상한을 넘지 않는다', async () => {
    for (const remove of ['one', 'bulk'] as const) {
      const { id, itemIds } = await fillItems(MAX_ITEMS_PER_WISHLIST)
      const [first = '', second = ''] = itemIds
      const removing = remove === 'one' ? removeItem(first) : removeItems(id, [first, second])
      const freed = remove === 'one' ? 1 : 2
      const [removed, ...added] = await Promise.all([
        removing,
        ...times(PARALLEL, () => addItem(id)),
      ])
      expect(removed?.status).toBe(204)
      const succeeded = added.filter((response) => response.status === 201).length
      expect(succeeded).toBeLessThanOrEqual(freed)
      expect(added.every((response) => [201, 422].includes(response.status))).toBe(true)
      expect(await db.wishlistItem.count({ where: { wishlistId: id } })).toBe(
        MAX_ITEMS_PER_WISHLIST - freed + succeeded,
      )
    }
  })

  it('가득 찬 계정에서 위시리스트 삭제와 생성이 겹쳐도 상한을 넘지 않는다', async () => {
    const [first = ''] = await fillWishlists(MAX_WISHLISTS_PER_USER)
    const [removed, ...created] = await Promise.all([
      removeWishlist(first),
      ...times(PARALLEL, () => createWishlist({ title: 'x' })),
    ])
    expect(removed?.status).toBe(204)
    const succeeded = created.filter((response) => response.status === 201).length
    expect(succeeded).toBeLessThanOrEqual(1)
    expect(created.every((response) => [201, 422].includes(response.status))).toBe(true)
    expect(await db.wishlist.count()).toBe(MAX_WISHLISTS_PER_USER - 1 + succeeded)
  })
})
