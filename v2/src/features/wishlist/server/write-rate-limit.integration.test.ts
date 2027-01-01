import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { Requester } from '@/features/auth'
import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

import type * as Guards from './guards'
import type * as Server from './index'

// 쓰기 빈도 제한 통합 테스트 — decisions/wishlist.md W24. 테스트 DB 가 떠 있지 않으면 skip.

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

describe.skipIf(!reachable)('쓰기 빈도 제한 — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let server: typeof Server
  let guards: typeof Guards
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let owner: Requester & { kind: 'user' }
  let wishlistId: string
  let itemId: string

  const user = (userId: string) => ({ kind: 'user', userId, role: 'user' }) as const
  /** 이번 창에 이미 `count` 회 쓴 상태로 만든다 */
  const setUsed = (count: number) => {
    const key = guards.writeRateLimitKeyOf(owner.userId)
    return db.requestRateLimit.upsert({
      where: { key },
      create: { key, windowStart: new Date(), count },
      update: { windowStart: new Date(), count },
    })
  }
  const ITEM = {
    title: '컵',
    description: null,
    productUrl: 'https://shop.example.com/',
    imageUrl: null,
    siteName: null,
    price: null,
    currency: null,
  }

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    guards = await import('./guards')
    server = await import('./index')
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    const { id } = await db.user.create({ data: { name: 'owner', email: 'owner@example.test' } })
    owner = user(id)
    const wishlist = await db.wishlist.create({
      data: { userId: id, title: '생일', items: { create: { ...ITEM } } },
      include: { items: true },
    })
    wishlistId = wishlist.id
    itemId = wishlist.items[0]?.id ?? ''
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  const WRITES: Record<string, (requester: Requester) => Promise<unknown>> = {
    createWishlist: (who) => server.createWishlist(who, { title: 'x' }),
    updateMyWishlist: (who) => server.updateMyWishlist(who, wishlistId, { title: 'x' }),
    removeWishlist: (who) => server.removeWishlist(who, wishlistId),
    addItem: (who) => server.addItem(who, wishlistId, ITEM),
    editItem: (who) => server.editItem(who, itemId, { title: 'x' }),
    removeItem: (who) => server.removeItem(who, itemId),
    removeItems: (who) => server.removeItems(who, wishlistId, { itemIds: [itemId] }),
    changeItemOrder: (who) => server.changeItemOrder(who, wishlistId, { itemIds: [itemId] }),
  }
  const READS = ['listMyWishlists', 'getMyWishlist']

  it('서비스의 모든 함수가 쓰기 표나 읽기 목록에 있다 — 새 쓰기가 제한을 빠뜨리지 않게', () => {
    expect([...Object.keys(WRITES), ...READS].sort()).toEqual(Object.keys(server).sort())
  })

  it.each(Object.keys(WRITES))('%s — 한도를 다 쓰면 429 + 남은 초, 데이터 그대로', async (name) => {
    await setUsed(guards.WISHLIST_WRITE_RATE_LIMIT.max)
    const before = await db.wishlist.findMany({ include: { items: true } })
    const error: unknown = await WRITES[name]?.(owner).catch((reason: unknown) => reason)
    expect(error).toMatchObject({ code: 'RATE_LIMITED' })
    const { retryAfterSeconds } = error as { retryAfterSeconds: number }
    expect(retryAfterSeconds).toBeGreaterThan(0)
    expect(retryAfterSeconds).toBeLessThanOrEqual(guards.WISHLIST_WRITE_RATE_LIMIT.windowSeconds)
    expect(await db.wishlist.findMany({ include: { items: true } })).toEqual(before)
  })

  it.each(Object.keys(WRITES))('%s — 마지막 한 번은 통과하고 1회로 센다', async (name) => {
    await setUsed(guards.WISHLIST_WRITE_RATE_LIMIT.max - 1)
    await WRITES[name]?.(owner)
    const key = guards.writeRateLimitKeyOf(owner.userId)
    const row = await db.requestRateLimit.findUniqueOrThrow({ where: { key } })
    expect(row.count).toBe(guards.WISHLIST_WRITE_RATE_LIMIT.max)
  })

  it('읽기와 다른 사용자는 막지 않고, 비로그인은 세지 않는다', async () => {
    await setUsed(guards.WISHLIST_WRITE_RATE_LIMIT.max)
    expect(await server.listMyWishlists(owner)).toHaveLength(1)
    expect((await server.getMyWishlist(owner, wishlistId)).id).toBe(wishlistId)

    const other = await db.user.create({ data: { name: 'other', email: 'other@example.test' } })
    await expect(server.createWishlist(user(other.id), { title: 'x' })).resolves.toBeDefined()

    const counted = await db.requestRateLimit.count()
    await expect(
      server.createWishlist({ kind: 'anonymous' }, { title: 'x' }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    expect(await db.requestRateLimit.count()).toBe(counted)
  })
})
