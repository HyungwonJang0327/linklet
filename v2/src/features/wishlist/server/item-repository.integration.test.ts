import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

import type * as ItemRepository from './item-repository'
import type * as WishlistRepository from './repository'

// 아이템 저장소 통합 테스트 — decisions/wishlist.md. 테스트 DB 가 떠 있지 않으면 skip.

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

const MISSING_ID = '019b0000-0000-7000-8000-000000000000'

describe.skipIf(!reachable)('item repository — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let repository: typeof ItemRepository
  let findWishlistDetail: typeof WishlistRepository.findWishlistDetail
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let ownerId: string

  const createUser = async (name: string) =>
    (await db.user.create({ data: { name, email: `${name}@example.test` } })).id

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    repository = await import('./item-repository')
    ;({ findWishlistDetail } = await import('./repository'))
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    ownerId = await createUser('owner')
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  describe('createItemWithinLimit', () => {
    const PAST = new Date(Date.UTC(2026, 0, 1))
    const input = (title: string) => ({
      title,
      description: null,
      productUrl: 'https://shop.example.com/p/1',
      imageUrl: null,
      siteName: null,
      price: null,
      currency: null,
    })
    const createWishlist = async (title = '생일') =>
      (await db.wishlist.create({ data: { userId: ownerId, title, updatedAt: PAST } })).id
    const titlesOf = async (id: string) =>
      (await findWishlistDetail(id))?.items.map((item) => item.title)

    it('새 아이템은 맨 앞 — 다른 위시리스트의 순서는 보지 않는다', async () => {
      const id = await createWishlist()
      const other = await createWishlist('다른 것')
      await db.wishlistItem.create({
        data: { wishlistId: other, title: 'x', productUrl: 'https://a.example/', position: -50 },
      })
      for (const title of ['첫째', '둘째', '셋째']) {
        expect(await repository.createItemWithinLimit(id, input(title), 100)).toMatchObject({
          ok: true,
          item: { title, isReceived: false },
        })
      }
      expect(await titlesOf(id)).toEqual(['셋째', '둘째', '첫째'])
      const positions = await db.wishlistItem.findMany({
        where: { wishlistId: id },
        select: { position: true },
        orderBy: { position: 'asc' },
      })
      expect(positions.map((row) => row.position)).toEqual([-2, -1, 0])
    })

    it('위시리스트 수정 시각을 올린다 — 다른 위시리스트는 그대로', async () => {
      const id = await createWishlist()
      const other = await createWishlist('다른 것')
      await repository.createItemWithinLimit(id, input('컵'), 100)
      const at = async (target: string) =>
        (await db.wishlist.findUniqueOrThrow({ where: { id: target } })).updatedAt.getTime()
      expect(await at(id)).toBeGreaterThan(PAST.getTime())
      expect(await at(other)).toBe(PAST.getTime())
    })

    it('상한이면 limit — 아이템도 수정 시각도 그대로', async () => {
      const id = await createWishlist()
      await db.wishlistItem.create({
        data: { wishlistId: id, title: '기존', productUrl: 'https://a.example/' },
      })
      expect(await repository.createItemWithinLimit(id, input('초과'), 1)).toEqual({
        ok: false,
        reason: 'limit',
      })
      expect(await titlesOf(id)).toEqual(['기존'])
      expect((await findWishlistDetail(id))?.updatedAt).toEqual(PAST)
    })

    it('없는 위시리스트는 not_found', async () => {
      expect(await repository.createItemWithinLimit(MISSING_ID, input('컵'), 100)).toEqual({
        ok: false,
        reason: 'not_found',
      })
    })

    it('동시에 추가해도 상한을 넘거나 같은 자리를 쓰지 않는다', async () => {
      const id = await createWishlist()
      const max = 3
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          repository.createItemWithinLimit(id, input(`${index}`), max),
        ),
      )
      expect(results.filter((result) => result.ok)).toHaveLength(max)
      const rows = await db.wishlistItem.findMany({ where: { wishlistId: id } })
      expect(rows.map((row) => row.position).sort((a, b) => a - b)).toEqual([-2, -1, 0])
    })
  })

  describe('findItemOwnership · updateItem · deleteItem', () => {
    const PAST = new Date(Date.UTC(2026, 0, 1))
    const setup = async (price: { price?: string; currency?: string } = {}) => {
      const wishlist = await db.wishlist.create({
        data: {
          userId: ownerId,
          title: '생일',
          isPublic: false,
          updatedAt: PAST,
          items: {
            create: [
              { title: '컵', productUrl: 'https://a.example/', position: 0, ...price },
              { title: '접시', productUrl: 'https://b.example/', position: 1 },
            ],
          },
        },
        include: { items: { orderBy: { position: 'asc' } } },
      })
      const [cup, plate] = wishlist.items
      if (cup === undefined || plate === undefined) throw new Error('setup failed')
      return { wishlistId: wishlist.id, cup, plate }
    }
    const touched = async (id: string) =>
      (await db.wishlist.findUniqueOrThrow({ where: { id } })).updatedAt > PAST
    const priceOf = async (id: string) => {
      const row = await db.wishlistItem.findUniqueOrThrow({ where: { id } })
      return [row.price?.toString() ?? null, row.currency]
    }

    it('소유자 확인은 위시리스트 기준, 없는 id 는 null', async () => {
      const { wishlistId, cup } = await setup()
      expect(await repository.findItemOwnership(cup.id)).toEqual({
        wishlistId,
        userId: ownerId,
        isPublic: false,
      })
      expect(await repository.findItemOwnership(MISSING_ID)).toBeNull()
    })

    it('보낸 필드만 바꾸고 위시리스트 수정 시각을 올린다 — 다른 아이템은 그대로', async () => {
      const { wishlistId, cup, plate } = await setup({ price: '100', currency: 'KRW' })
      const result = await repository.updateItem(cup.id, wishlistId, { isReceived: true })
      expect(result).toMatchObject({
        ok: true,
        item: { id: cup.id, title: '컵', currency: 'KRW', isReceived: true },
      })
      expect(await touched(wishlistId)).toBe(true)
      expect(await db.wishlistItem.findUnique({ where: { id: plate.id } })).toEqual(plate)
    })

    it.each([
      ['가격만 바꾸면 통화 유지', { price: '200' }, ['200', 'KRW']],
      ['통화만 바꾸기', { currency: 'USD' }, ['100', 'USD']],
      ['통화만 비우기', { currency: null }, ['100', null]],
      ['가격을 비우면 통화도', { price: null }, [null, null]],
    ])('가격·통화 — %s', async (_name, input, expected) => {
      const { wishlistId, cup } = await setup({ price: '100', currency: 'KRW' })
      expect(await repository.updateItem(cup.id, wishlistId, input)).toMatchObject({ ok: true })
      expect(await priceOf(cup.id)).toEqual(expected)
    })

    it('가격이 없는 아이템에 통화만 보내면 거절하고 그대로 둔다', async () => {
      const { wishlistId, cup } = await setup()
      expect(
        await repository.updateItem(cup.id, wishlistId, { title: '새 이름', currency: 'KRW' }),
      ).toEqual({ ok: false, reason: 'currency_without_price' })
      expect(await db.wishlistItem.findUnique({ where: { id: cup.id } })).toEqual(cup)
      expect(await touched(wishlistId)).toBe(false)
    })

    it('가격 비우기와 통화 바꾸기가 겹쳐도 통화만 남지 않는다', async () => {
      for (let round = 0; round < 5; round++) {
        const { wishlistId, cup } = await setup({ price: '100', currency: 'KRW' })
        await Promise.all([
          repository.updateItem(cup.id, wishlistId, { price: null }),
          repository.updateItem(cup.id, wishlistId, { currency: 'USD' }),
        ])
        expect(await priceOf(cup.id)).toEqual([null, null])
      }
    })

    it('하나만 지우고 위시리스트 수정 시각을 올린다', async () => {
      const { wishlistId, cup, plate } = await setup()
      expect(await repository.deleteItem(cup.id, wishlistId)).toBe(true)
      expect(await db.wishlistItem.findMany()).toEqual([plate])
      expect(await touched(wishlistId)).toBe(true)
    })

    it('아이템이 그 위시리스트의 것이 아니면 수정·삭제하지 않는다', async () => {
      const { cup } = await setup()
      const another = await setup()
      expect(await repository.updateItem(cup.id, another.wishlistId, { title: 'x' })).toEqual({
        ok: false,
        reason: 'not_found',
      })
      expect(await repository.deleteItem(cup.id, another.wishlistId)).toBe(false)
      expect(await db.wishlistItem.findUnique({ where: { id: cup.id } })).toEqual(cup)
      expect(await touched(another.wishlistId)).toBe(false)
    })

    it('없는 아이템 — 수정은 not_found, 삭제는 false, 수정 시각 그대로', async () => {
      const { wishlistId } = await setup()
      expect(await repository.updateItem(MISSING_ID, wishlistId, { title: 'x' })).toEqual({
        ok: false,
        reason: 'not_found',
      })
      expect(await repository.deleteItem(MISSING_ID, wishlistId)).toBe(false)
      expect(await repository.deleteItem(MISSING_ID, MISSING_ID)).toBe(false)
      expect(await touched(wishlistId)).toBe(false)
    })
  })

  describe('deleteItems', () => {
    const PAST = new Date(Date.UTC(2026, 0, 1))
    const createWithItems = async (count: number) => {
      const { id, items } = await db.wishlist.create({
        data: {
          userId: ownerId,
          title: '생일',
          updatedAt: PAST,
          items: {
            create: Array.from({ length: count }, (_, position) => ({
              title: `아이템 ${position}`,
              productUrl: 'https://shop.example.com/',
              position,
            })),
          },
        },
        include: { items: { orderBy: { position: 'asc' } } },
      })
      return { id, itemIds: items.map((item) => item.id) }
    }
    const touched = async (id: string) =>
      (await db.wishlist.findUniqueOrThrow({ where: { id } })).updatedAt > PAST

    it('고른 것만 지우고 위시리스트 수정 시각을 올린다', async () => {
      const { id, itemIds } = await createWithItems(3)
      expect(await repository.deleteItems(id, itemIds.slice(0, 2))).toEqual({ ok: true })
      const left = await db.wishlistItem.findMany()
      expect(left.map((item) => item.id)).toEqual(itemIds.slice(2))
      expect(await touched(id)).toBe(true)
    })

    it('없는 id·다른 위시리스트 아이템이 섞이면 개수만 알리고 아무것도 지우지 않는다', async () => {
      const mine = await createWithItems(2)
      const another = await createWithItems(1)
      expect(
        await repository.deleteItems(mine.id, [...mine.itemIds, ...another.itemIds, MISSING_ID]),
      ).toEqual({ ok: false, reason: 'mismatch', mismatchCount: 2 })
      expect(await db.wishlistItem.count()).toBe(3)
      expect(await touched(mine.id)).toBe(false)
    })

    it('겹치는 두 요청이 동시에 오면 하나만 성공하고 나머지는 전부 거부된다', async () => {
      for (let round = 0; round < 5; round++) {
        const { id, itemIds } = await createWithItems(3)
        const results = await Promise.all([
          repository.deleteItems(id, itemIds.slice(0, 2)),
          repository.deleteItems(id, itemIds.slice(1)),
        ])
        expect(results.filter((result) => result.ok)).toHaveLength(1)
        expect(results).toContainEqual({ ok: false, reason: 'mismatch', mismatchCount: 1 })
        expect(await db.wishlistItem.count({ where: { wishlistId: id } })).toBe(1)
      }
    })

    it('없는 위시리스트 — not_found', async () => {
      expect(await repository.deleteItems(MISSING_ID, [MISSING_ID])).toEqual({
        ok: false,
        reason: 'not_found',
      })
    })
  })

  describe('reorderItems', () => {
    const PAST = new Date(Date.UTC(2026, 0, 1))
    const createWithItems = async (count: number) => {
      const { id, items } = await db.wishlist.create({
        data: {
          userId: ownerId,
          title: '생일',
          updatedAt: PAST,
          items: {
            create: Array.from({ length: count }, (_, position) => ({
              title: `아이템 ${position}`,
              productUrl: 'https://shop.example.com/',
              position,
              updatedAt: PAST,
            })),
          },
        },
        include: { items: { orderBy: { position: 'asc' } } },
      })
      return { id, itemIds: items.map((item) => item.id) }
    }
    const orderOf = async (id: string) =>
      (await findWishlistDetail(id))?.items.map((item) => item.id)
    const touched = async (id: string) =>
      (await db.wishlist.findUniqueOrThrow({ where: { id } })).updatedAt > PAST

    it('보낸 순서가 상세 순서가 되고 위시리스트 수정 시각만 올린다 — 다른 위시리스트는 그대로', async () => {
      const { id, itemIds } = await createWithItems(4)
      const another = await createWithItems(2)
      const [a = '', b = '', c = '', d = ''] = itemIds
      expect(await repository.reorderItems(id, [c, a, d, b])).toEqual({ ok: true })
      expect(await orderOf(id)).toEqual([c, a, d, b])
      expect(await touched(id)).toBe(true)
      const rows = await db.wishlistItem.findMany({
        where: { wishlistId: id },
        orderBy: { position: 'asc' },
      })
      expect(rows.map((row) => row.position)).toEqual([0, 1, 2, 3])
      expect(rows.every((row) => row.updatedAt.getTime() === PAST.getTime())).toBe(true)
      expect(await orderOf(another.id)).toEqual(another.itemIds)
      expect(await touched(another.id)).toBe(false)
    })

    it('누락·없는 id·다른 위시리스트 아이템 — mismatch, 순서와 수정 시각 그대로', async () => {
      const { id, itemIds } = await createWithItems(3)
      const another = await createWithItems(1)
      const [a = '', b = '', c = ''] = itemIds
      const foreign = another.itemIds[0] ?? ''
      for (const ids of [
        [c, b],
        [c, b, MISSING_ID],
        [c, b, foreign],
        [c, b, a, foreign],
      ]) {
        expect(await repository.reorderItems(id, ids)).toEqual({ ok: false, reason: 'mismatch' })
      }
      expect(await orderOf(id)).toEqual(itemIds)
      expect(await touched(id)).toBe(false)
      expect(await orderOf(another.id)).toEqual([foreign])
    })

    it('동시에 추가해도 새 아이템이 맨 앞이거나, 순서 변경이 거부된다', async () => {
      for (let round = 0; round < 5; round++) {
        const { id, itemIds } = await createWithItems(3)
        // 앞쪽 아이템을 지운 뒤처럼 자리가 0보다 크면, 잠그지 않을 때 새 아이템(9)이 다시 매긴 0~2 뒤로 밀린다
        await db.wishlistItem.updateMany({
          where: { wishlistId: id },
          data: { position: { increment: 10 } },
        })
        const reversed = [...itemIds].reverse()
        const [reordered, added] = await Promise.all([
          repository.reorderItems(id, reversed),
          repository.createItemWithinLimit(
            id,
            {
              title: '새것',
              description: null,
              productUrl: 'https://shop.example.com/',
              imageUrl: null,
              siteName: null,
              price: null,
              currency: null,
            },
            100,
          ),
        ])
        if (!added.ok) throw new Error('add failed')
        expect(await orderOf(id)).toEqual([added.item.id, ...(reordered.ok ? reversed : itemIds)])
      }
    })

    it('순서 변경 두 개가 겹치면 둘 중 하나의 순서가 온전히 남는다', async () => {
      const { id, itemIds } = await createWithItems(10)
      const reversed = [...itemIds].reverse()
      const rotated = [...itemIds.slice(5), ...itemIds.slice(0, 5)]
      await Promise.all([
        repository.reorderItems(id, reversed),
        repository.reorderItems(id, rotated),
      ])
      expect([reversed, rotated]).toContainEqual(await orderOf(id))
    })

    it('없는 위시리스트 — not_found', async () => {
      expect(await repository.reorderItems(MISSING_ID, [MISSING_ID])).toEqual({
        ok: false,
        reason: 'not_found',
      })
    })
  })
})
