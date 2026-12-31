import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

import type * as Repository from './repository'

// 위시리스트 저장소 통합 테스트 — decisions/wishlist.md. 테스트 DB 가 떠 있지 않으면 skip.

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

const MISSING_ID = '019b0000-0000-7000-8000-000000000000'

describe.skipIf(!reachable)('wishlist repository — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let repository: typeof Repository
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let ownerId: string
  let otherId: string

  const createUser = async (name: string) =>
    (await db.user.create({ data: { name, email: `${name}@example.test` } })).id

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    repository = await import('./repository')
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    ownerId = await createUser('owner')
    otherId = await createUser('other')
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  describe('listWishlistsByOwner', () => {
    it('본인 것만 최근 수정순, 같은 시각이면 id 내림차순', async () => {
      const at = (day: number) => new Date(Date.UTC(2026, 0, day))
      const make = (userId: string, title: string, updatedAt: Date) =>
        db.wishlist.create({ data: { userId, title, updatedAt } })
      const tieA = await make(ownerId, 'tie-a', at(2))
      const tieB = await make(ownerId, 'tie-b', at(2))
      await make(ownerId, 'old', at(1))
      await make(ownerId, 'new', at(3))
      await make(otherId, 'other', at(4))

      const tied = [tieA, tieB].sort((a, b) => (a.id < b.id ? 1 : -1)).map((row) => row.title)
      const rows = await repository.listWishlistsByOwner(ownerId)
      expect(rows.map((row) => row.title)).toEqual(['new', ...tied, 'old'])
    })

    it('아이템 수를 세고, 목록에 필요한 필드만 읽는다', async () => {
      const item = { title: '컵', productUrl: 'https://shop.example.com/' }
      await db.wishlist.create({
        data: { userId: ownerId, title: '생일', items: { create: [item, item] } },
      })
      const [row] = await repository.listWishlistsByOwner(ownerId)
      expect(row?._count.items).toBe(2)
      expect(Object.keys(row ?? {}).sort()).toEqual(
        ['_count', 'category', 'id', 'isPublic', 'shareId', 'title', 'updatedAt'].sort(),
      )
    })

    it('없으면 빈 배열', async () => {
      expect(await repository.listWishlistsByOwner(ownerId)).toEqual([])
    })
  })

  describe('findWishlistDetail · findWishlistOwnership', () => {
    it('아이템을 position 순으로 읽는다 — 음수 포함', async () => {
      const item = (title: string, position: number) => ({
        title,
        position,
        productUrl: 'https://shop.example.com/',
      })
      const { id } = await db.wishlist.create({
        data: {
          userId: ownerId,
          title: '생일',
          items: { create: [item('b', 0), item('c', 3), item('a', -2)] },
        },
      })
      const row = await repository.findWishlistDetail(id)
      expect(row?.items.map((entry) => entry.title)).toEqual(['a', 'b', 'c'])
      expect(row?.userId).toBe(ownerId)
      expect(row).not.toHaveProperty('user')
      expect(row?.items[0]).not.toHaveProperty('position')
    })

    it('소유자 확인용 조회는 두 값만', async () => {
      const { id } = await db.wishlist.create({
        data: { userId: ownerId, title: '생일', isPublic: false },
      })
      expect(await repository.findWishlistOwnership(id)).toEqual({
        userId: ownerId,
        isPublic: false,
      })
    })

    it('없는 id 는 null', async () => {
      expect(await repository.findWishlistDetail(MISSING_ID)).toBeNull()
      expect(await repository.findWishlistOwnership(MISSING_ID)).toBeNull()
    })
  })

  describe('createWishlistWithinLimit', () => {
    const FULL_ITEM = {
      title: '머그컵',
      description: '파란색',
      productUrl: 'https://shop.example.com/p/1',
      imageUrl: 'https://img.example.com/1.jpg',
      siteName: '예시 상점',
      price: '999999999999.99',
      currency: 'KRW',
    }

    it('제목만으로 만들면 기본값 — 공개, 카테고리·설명 없음, 접두사 없는 공유 ID', async () => {
      const row = await repository.createWishlistWithinLimit(ownerId, { title: '생일' }, 20)
      expect(row).toMatchObject({
        userId: ownerId,
        title: '생일',
        description: null,
        category: null,
        isPublic: true,
        items: [],
      })
      expect(row?.shareId).toMatch(/^[\w-]{12}$/)
    })

    it('첫 아이템을 같이 만든다 — 가격은 정밀도를 잃지 않는다', async () => {
      const row = await repository.createWishlistWithinLimit(
        ownerId,
        { title: '생일', item: FULL_ITEM },
        20,
      )
      expect(row?.items).toHaveLength(1)
      const saved = row?.items[0]
      expect({ ...saved, price: saved?.price?.toString() }).toMatchObject({
        ...FULL_ITEM,
        isReceived: false,
      })
    })

    it('첫 아이템 저장이 실패하면 위시리스트도 남지 않는다', async () => {
      // Decimal(14,2) 범위를 넘는 가격 — 스키마를 거치지 않은 값으로 DB 실패를 만든다
      const item = { ...FULL_ITEM, price: '1000000000000' }
      await expect(
        repository.createWishlistWithinLimit(ownerId, { title: '생일', item }, 20),
      ).rejects.toThrow()
      expect(await db.wishlist.count()).toBe(0)
    })

    it('상한까지 만들고 그다음은 null — 다른 사용자의 개수는 세지 않는다', async () => {
      await repository.createWishlistWithinLimit(otherId, { title: '남의 것' }, 2)
      const titles = []
      for (const title of ['1', '2', '3']) {
        titles.push((await repository.createWishlistWithinLimit(ownerId, { title }, 2))?.title)
      }
      expect(titles).toEqual(['1', '2', undefined])
      expect(await db.wishlist.count({ where: { userId: ownerId } })).toBe(2)
    })

    it('동시에 요청해도 상한을 넘지 않는다', async () => {
      const max = 3
      const rows = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          repository.createWishlistWithinLimit(ownerId, { title: `${index}` }, max),
        ),
      )
      expect(rows.filter((row) => row !== null)).toHaveLength(max)
      expect(await db.wishlist.count({ where: { userId: ownerId } })).toBe(max)
    })
  })

  describe('updateWishlist · deleteWishlist', () => {
    const PAST = new Date(Date.UTC(2026, 0, 1))
    const createOld = (title: string) =>
      db.wishlist.create({
        data: {
          userId: ownerId,
          title,
          description: '설명',
          category: 'birthday',
          updatedAt: PAST,
          items: { create: { title: '컵', productUrl: 'https://shop.example.com/' } },
        },
      })

    it('보낸 필드만 바꾸고 수정 시각을 올린다 — 다른 위시리스트는 그대로', async () => {
      const target = await createOld('대상')
      const other = await createOld('다른 것')

      const row = await repository.updateWishlist(target.id, { isPublic: false })
      expect(row).toMatchObject({
        title: '대상',
        description: '설명',
        category: 'birthday',
        isPublic: false,
        shareId: target.shareId,
      })
      expect(row?.items).toHaveLength(1)
      expect(row?.updatedAt.getTime()).toBeGreaterThan(PAST.getTime())
      expect(await db.wishlist.findUnique({ where: { id: other.id } })).toEqual(other)
    })

    it('null 은 비운다', async () => {
      const { id } = await createOld('대상')
      const row = await repository.updateWishlist(id, { description: null, category: null })
      expect(row).toMatchObject({ title: '대상', description: null, category: null })
    })

    it('삭제하면 아이템도 지워진다 — 다른 위시리스트는 그대로', async () => {
      const target = await createOld('대상')
      const other = await createOld('다른 것')

      expect(await repository.deleteWishlist(target.id)).toBe(true)
      expect(await db.wishlist.findMany({ select: { id: true } })).toEqual([{ id: other.id }])
      expect(await db.wishlistItem.findMany({ select: { wishlistId: true } })).toEqual([
        { wishlistId: other.id },
      ])
    })

    it('없는 id — 수정은 null, 삭제는 false', async () => {
      expect(await repository.updateWishlist(MISSING_ID, { title: '새 제목' })).toBeNull()
      expect(await repository.deleteWishlist(MISSING_ID)).toBe(false)
    })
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
      (await repository.findWishlistDetail(id))?.items.map((item) => item.title)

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
      expect((await repository.findWishlistDetail(id))?.updatedAt).toEqual(PAST)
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
})
