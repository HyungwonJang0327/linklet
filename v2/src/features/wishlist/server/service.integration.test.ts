import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { Requester } from '@/features/auth'
import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

import { MAX_ITEMS_PER_WISHLIST, MAX_WISHLISTS_PER_USER } from '../limits'
import type * as Service from './service'

// 위시리스트 서비스 통합 테스트 — 권한 판정·DTO 변환·상한(FEATURES F13~F17·F19·F21·F39). 테스트 DB 가 떠 있지 않으면 skip.

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

describe.skipIf(!reachable)('wishlist service — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let service: typeof Service
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let ownerId: string
  let otherId: string

  const createUser = async (name: string) =>
    (await db.user.create({ data: { name, email: `${name}@example.test` } })).id

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    service = await import('./service')
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    ownerId = await createUser('owner')
    otherId = await createUser('other')
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  describe('listMyWishlists', () => {
    it('비로그인 → UNAUTHENTICATED', async () => {
      await expect(service.listMyWishlists({ kind: 'anonymous' })).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
      })
    })

    it('DTO 모양 그대로 — 그 밖의 키 없음', async () => {
      const row = await db.wishlist.create({
        data: {
          userId: ownerId,
          title: '생일',
          category: 'birthday',
          isPublic: false,
          items: { create: { title: '컵', productUrl: 'https://shop.example.com/' } },
        },
      })
      expect(
        await service.listMyWishlists({ kind: 'user', userId: ownerId, role: 'user' }),
      ).toStrictEqual([
        {
          id: row.id,
          title: '생일',
          category: 'birthday',
          isPublic: false,
          shareId: row.shareId,
          itemCount: 1,
          updatedAt: row.updatedAt.toISOString(),
        },
      ])
    })

    it.each(['user', 'admin'] as const)('남의 것은 안 보인다 — %s', async (role) => {
      await db.wishlist.create({ data: { userId: otherId, title: '남의 것' } })
      expect(await service.listMyWishlists({ kind: 'user', userId: ownerId, role })).toEqual([])
    })
  })

  describe('createWishlist', () => {
    const ITEM = {
      title: '머그컵',
      description: null,
      productUrl: 'https://shop.example.com/p/1',
      imageUrl: 'https://img.example.com/1.jpg',
      siteName: '예시 상점',
      price: '1299.50',
      currency: 'USD',
    }
    const owner = () => ({ kind: 'user', userId: ownerId, role: 'user' }) as const

    it('비로그인 → UNAUTHENTICATED, 아무것도 만들지 않는다', async () => {
      await expect(
        service.createWishlist({ kind: 'anonymous' }, { title: '생일' }),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
      expect(await db.wishlist.count()).toBe(0)
    })

    it('첫 아이템과 함께 만들고 상세 DTO 를 돌려준다 — 그 밖의 키 없음', async () => {
      const dto = await service.createWishlist(owner(), { title: '생일', item: ITEM })
      const row = await db.wishlist.findFirstOrThrow({ include: { items: true } })
      const [item] = row.items
      expect(row.userId).toBe(ownerId)
      expect(dto).toStrictEqual({
        id: row.id,
        title: '생일',
        description: null,
        category: null,
        isPublic: true,
        shareId: row.shareId,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        items: [
          {
            ...ITEM,
            id: item?.id,
            // Decimal 은 뒤의 0 을 남기지 않는다
            price: '1299.5',
            isReceived: false,
            createdAt: item?.createdAt.toISOString(),
            updatedAt: item?.updatedAt.toISOString(),
          },
        ],
      })
    })

    it.each([
      'http://127.0.0.1/a.png',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/a.png',
      'http://localhost/a.png',
      'https://user:pass@img.example.com/a.png',
      'https://img.example.com:8443/a.png',
    ])('첫 아이템 이미지가 막힌 주소면 거부하고 만들지 않는다 — %s', async (imageUrl) => {
      await expect(
        service.createWishlist(owner(), { title: '생일', item: { ...ITEM, imageUrl } }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        details: [{ path: 'item.imageUrl', code: 'not_allowed' }],
      })
      expect(await db.wishlist.count()).toBe(0)
    })

    it('이미지가 없는 첫 아이템은 통과', async () => {
      const dto = await service.createWishlist(owner(), {
        title: '생일',
        item: { ...ITEM, imageUrl: null, price: null, currency: null },
      })
      expect(dto.items[0]).toMatchObject({ imageUrl: null, price: null, currency: null })
    })

    it(`${MAX_WISHLISTS_PER_USER}번째는 성공, 그다음은 LIMIT_REACHED(details 없음)`, async () => {
      await db.wishlist.createMany({
        data: Array.from({ length: MAX_WISHLISTS_PER_USER - 1 }, (_, index) => ({
          userId: ownerId,
          title: `${index}`,
        })),
      })
      await expect(service.createWishlist(owner(), { title: '마지막' })).resolves.toBeDefined()
      await expect(service.createWishlist(owner(), { title: '초과' })).rejects.toMatchObject({
        code: 'LIMIT_REACHED',
        details: undefined,
      })
      expect(await db.wishlist.count()).toBe(MAX_WISHLISTS_PER_USER)
    })
  })

  // authorization P3·P5 — 하나의 위시리스트를 다루는 동작의 권한 표
  describe('위시리스트 하나 — 권한', () => {
    const MISSING_ID = '019b0000-0000-7000-8000-000000000000'
    type Who = 'anonymous' | 'owner' | 'other' | 'admin'
    const as = (who: Who): Requester => {
      if (who === 'anonymous') return { kind: 'anonymous' }
      if (who === 'owner') return { kind: 'user', userId: ownerId, role: 'user' }
      return { kind: 'user', userId: otherId, role: who === 'admin' ? 'admin' : 'user' }
    }
    const make = (isPublic: boolean) =>
      db.wishlist.create({ data: { userId: ownerId, title: '생일', isPublic } })
    /** 성공이면 'ok', AppError 면 code */
    const outcome = (promise: Promise<unknown>) =>
      promise.then(
        () => 'ok',
        (error: { code?: unknown }) => error.code,
      )

    describe('getMyWishlist', () => {
      it.each<[Who, string, string]>([
        ['anonymous', 'UNAUTHENTICATED', 'UNAUTHENTICATED'],
        ['owner', 'ok', 'ok'],
        ['other', 'FORBIDDEN', 'NOT_FOUND'],
        ['admin', 'FORBIDDEN', 'NOT_FOUND'],
      ])('%s — 공개 %s · 비공개 %s', async (who, whenPublic, whenPrivate) => {
        const [open, closed] = [await make(true), await make(false)]
        expect(await outcome(service.getMyWishlist(as(who), open.id))).toBe(whenPublic)
        expect(await outcome(service.getMyWishlist(as(who), closed.id))).toBe(whenPrivate)
      })

      it.each([MISSING_ID, 'not-a-uuid', ''])('없는 id(%j) — NOT_FOUND', async (id) => {
        expect(await outcome(service.getMyWishlist(as('owner'), id))).toBe('NOT_FOUND')
        expect(await outcome(service.getMyWishlist(as('anonymous'), id))).toBe('UNAUTHENTICATED')
      })
    })

    describe('updateMyWishlist', () => {
      it.each<[Who, string, string]>([
        ['anonymous', 'UNAUTHENTICATED', 'UNAUTHENTICATED'],
        ['owner', 'ok', 'ok'],
        ['other', 'FORBIDDEN', 'NOT_FOUND'],
        ['admin', 'FORBIDDEN', 'NOT_FOUND'],
      ])('%s — 공개 %s · 비공개 %s, 거부되면 그대로', async (who, whenPublic, whenPrivate) => {
        const cases = [
          { row: await make(true), expected: whenPublic },
          { row: await make(false), expected: whenPrivate },
        ]
        for (const { row, expected } of cases) {
          const input = { title: '바꾼 제목' }
          expect(await outcome(service.updateMyWishlist(as(who), row.id, input))).toBe(expected)
          const after = await db.wishlist.findUniqueOrThrow({ where: { id: row.id } })
          expect(after.title).toBe(expected === 'ok' ? '바꾼 제목' : '생일')
        }
      })

      it('비공개로 바꾸면 저장되고 바뀐 상세를 돌려준다', async () => {
        const { id, shareId } = await make(true)
        const dto = await service.updateMyWishlist(as('owner'), id, { isPublic: false })
        expect(dto).toMatchObject({ id, title: '생일', isPublic: false, shareId })
        expect(await db.wishlist.findUnique({ where: { id } })).toMatchObject({ isPublic: false })
      })

      it.each([MISSING_ID, 'not-a-uuid'])('없는 id(%s) — NOT_FOUND', async (id) => {
        expect(await outcome(service.updateMyWishlist(as('owner'), id, { title: 'x' }))).toBe(
          'NOT_FOUND',
        )
      })
    })

    describe('removeWishlist', () => {
      it.each<[Who, string, string]>([
        ['anonymous', 'UNAUTHENTICATED', 'UNAUTHENTICATED'],
        ['owner', 'ok', 'ok'],
        ['other', 'FORBIDDEN', 'NOT_FOUND'],
        ['admin', 'ok', 'ok'],
      ])('%s — 공개 %s · 비공개 %s, 거부되면 남아 있다', async (who, whenPublic, whenPrivate) => {
        const cases = [
          { row: await make(true), expected: whenPublic },
          { row: await make(false), expected: whenPrivate },
        ]
        for (const { row, expected } of cases) {
          expect(await outcome(service.removeWishlist(as(who), row.id))).toBe(expected)
          const left = await db.wishlist.count({ where: { id: row.id } })
          expect(left).toBe(expected === 'ok' ? 0 : 1)
        }
      })

      it('이미 지운 것·없는 id — NOT_FOUND', async () => {
        const { id } = await make(true)
        await service.removeWishlist(as('owner'), id)
        for (const target of [id, MISSING_ID, 'not-a-uuid']) {
          expect(await outcome(service.removeWishlist(as('owner'), target))).toBe('NOT_FOUND')
        }
      })
    })

    describe('addItem', () => {
      const ITEM = {
        title: '머그컵',
        description: null,
        productUrl: 'https://shop.example.com/p/1',
        imageUrl: null,
        siteName: null,
        price: '59000',
        currency: null,
      }

      it.each<[Who, string, string]>([
        ['anonymous', 'UNAUTHENTICATED', 'UNAUTHENTICATED'],
        ['owner', 'ok', 'ok'],
        ['other', 'FORBIDDEN', 'NOT_FOUND'],
        ['admin', 'FORBIDDEN', 'NOT_FOUND'],
      ])(
        '%s — 공개 %s · 비공개 %s, 거부되면 추가되지 않는다',
        async (who, whenPublic, whenPrivate) => {
          const cases = [
            { row: await make(true), expected: whenPublic },
            { row: await make(false), expected: whenPrivate },
          ]
          for (const { row, expected } of cases) {
            expect(await outcome(service.addItem(as(who), row.id, ITEM))).toBe(expected)
            const count = await db.wishlistItem.count({ where: { wishlistId: row.id } })
            expect(count).toBe(expected === 'ok' ? 1 : 0)
          }
        },
      )

      it('아이템 DTO 를 돌려준다 — 그 밖의 키 없음', async () => {
        const { id } = await make(true)
        const dto = await service.addItem(as('owner'), id, ITEM)
        const row = await db.wishlistItem.findFirstOrThrow({ where: { wishlistId: id } })
        expect(dto).toStrictEqual({
          ...ITEM,
          id: row.id,
          isReceived: false,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        })
      })

      it('이미지가 막힌 주소면 거부하고 추가하지 않는다', async () => {
        const { id } = await make(true)
        await expect(
          service.addItem(as('owner'), id, { ...ITEM, imageUrl: 'http://127.0.0.1/a.png' }),
        ).rejects.toMatchObject({
          code: 'VALIDATION_FAILED',
          details: [{ path: 'imageUrl', code: 'not_allowed' }],
        })
        expect(await db.wishlistItem.count()).toBe(0)
      })

      it(`${MAX_ITEMS_PER_WISHLIST}번째는 성공, 그다음은 LIMIT_REACHED`, async () => {
        const { id } = await make(true)
        await db.wishlistItem.createMany({
          data: Array.from({ length: MAX_ITEMS_PER_WISHLIST - 1 }, (_, position) => ({
            wishlistId: id,
            title: `${position}`,
            productUrl: 'https://shop.example.com/',
            position,
          })),
        })
        expect(await outcome(service.addItem(as('owner'), id, ITEM))).toBe('ok')
        expect(await outcome(service.addItem(as('owner'), id, ITEM))).toBe('LIMIT_REACHED')
        expect(await db.wishlistItem.count()).toBe(MAX_ITEMS_PER_WISHLIST)
      })

      it.each([MISSING_ID, 'not-a-uuid'])('없는 위시리스트(%s) — NOT_FOUND', async (id) => {
        expect(await outcome(service.addItem(as('owner'), id, ITEM))).toBe('NOT_FOUND')
      })
    })
  })

  // AUDIT M1 — 아이템의 권한은 위시리스트 소유자·공개 여부로 판정한다
  describe('아이템 하나 — 권한', () => {
    const MISSING_ID = '019b0000-0000-7000-8000-000000000000'
    type Who = 'anonymous' | 'owner' | 'other' | 'admin'
    const as = (who: Who): Requester => {
      if (who === 'anonymous') return { kind: 'anonymous' }
      if (who === 'owner') return { kind: 'user', userId: ownerId, role: 'user' }
      return { kind: 'user', userId: otherId, role: who === 'admin' ? 'admin' : 'user' }
    }
    const makeItem = async (isPublic: boolean) => {
      const { items } = await db.wishlist.create({
        data: {
          userId: ownerId,
          title: '생일',
          isPublic,
          items: { create: { title: '컵', productUrl: 'https://shop.example.com/' } },
        },
        include: { items: true },
      })
      const [item] = items
      if (item === undefined) throw new Error('setup failed')
      return item
    }
    const outcome = (promise: Promise<unknown>) =>
      promise.then(
        () => 'ok',
        (error: { code?: unknown }) => error.code,
      )

    describe('editItem', () => {
      it.each<[Who, string, string]>([
        ['anonymous', 'UNAUTHENTICATED', 'UNAUTHENTICATED'],
        ['owner', 'ok', 'ok'],
        ['other', 'FORBIDDEN', 'NOT_FOUND'],
        ['admin', 'FORBIDDEN', 'NOT_FOUND'],
      ])('%s — 공개 %s · 비공개 %s, 거부되면 그대로', async (who, whenPublic, whenPrivate) => {
        const cases = [
          { item: await makeItem(true), expected: whenPublic },
          { item: await makeItem(false), expected: whenPrivate },
        ]
        for (const { item, expected } of cases) {
          expect(await outcome(service.editItem(as(who), item.id, { isReceived: true }))).toBe(
            expected,
          )
          const after = await db.wishlistItem.findUniqueOrThrow({ where: { id: item.id } })
          expect(after.isReceived).toBe(expected === 'ok')
        }
      })

      it('바뀐 아이템 DTO 를 돌려준다', async () => {
        const { id } = await makeItem(true)
        const dto = await service.editItem(as('owner'), id, { title: '접시', price: '1299.50' })
        expect(dto).toMatchObject({ id, title: '접시', price: '1299.5', isReceived: false })
        expect(dto).not.toHaveProperty('wishlistId')
      })

      it.each([
        ['막힌 이미지 주소', { imageUrl: 'http://127.0.0.1/a.png' }, 'imageUrl', 'not_allowed'],
        ['가격 없는 아이템에 통화만', { currency: 'KRW' }, 'currency', 'custom'],
      ])('%s — VALIDATION_FAILED, 그대로', async (_name, input, path, code) => {
        const item = await makeItem(true)
        await expect(service.editItem(as('owner'), item.id, input)).rejects.toMatchObject({
          code: 'VALIDATION_FAILED',
          details: [{ path, code }],
        })
        expect(await db.wishlistItem.findUnique({ where: { id: item.id } })).toEqual(item)
      })

      it.each([MISSING_ID, 'not-a-uuid'])('없는 id(%s) — NOT_FOUND', async (id) => {
        expect(await outcome(service.editItem(as('owner'), id, { title: 'x' }))).toBe('NOT_FOUND')
      })
    })

    describe('removeItem', () => {
      it.each<[Who, string, string]>([
        ['anonymous', 'UNAUTHENTICATED', 'UNAUTHENTICATED'],
        ['owner', 'ok', 'ok'],
        ['other', 'FORBIDDEN', 'NOT_FOUND'],
        ['admin', 'ok', 'ok'],
      ])('%s — 공개 %s · 비공개 %s, 거부되면 남아 있다', async (who, whenPublic, whenPrivate) => {
        const cases = [
          { item: await makeItem(true), expected: whenPublic },
          { item: await makeItem(false), expected: whenPrivate },
        ]
        for (const { item, expected } of cases) {
          expect(await outcome(service.removeItem(as(who), item.id))).toBe(expected)
          const left = await db.wishlistItem.count({ where: { id: item.id } })
          expect(left).toBe(expected === 'ok' ? 0 : 1)
        }
        expect(await db.wishlist.count()).toBe(2)
      })

      it('이미 지운 것·없는 id — NOT_FOUND', async () => {
        const { id } = await makeItem(true)
        await service.removeItem(as('owner'), id)
        for (const target of [id, MISSING_ID, 'not-a-uuid']) {
          expect(await outcome(service.removeItem(as('owner'), target))).toBe('NOT_FOUND')
        }
      })
    })
  })
})
