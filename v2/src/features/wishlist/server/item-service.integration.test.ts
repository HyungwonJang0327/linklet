import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

import { MAX_ITEMS_PER_WISHLIST } from '../limits'
import type * as ItemService from './item-service'

// 아이템 서비스 통합 테스트 — 권한 판정·DTO 변환·상한(FEATURES F19·F21·F39). 테스트 DB 가 떠 있지 않으면 skip.

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

describe.skipIf(!reachable)('item service — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let service: typeof ItemService
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let ownerId: string
  let otherId: string

  const createUser = async (name: string) =>
    (await db.user.create({ data: { name, email: `${name}@example.test` } })).id

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    service = await import('./item-service')
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    ownerId = await createUser('owner')
    otherId = await createUser('other')
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  // authorization P3·P5 — 추가는 위시리스트 id 로 판정한다
  describe('아이템 추가 — 권한', () => {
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
        [
          '계정 정보가 붙은 상품 링크',
          { productUrl: 'https://www.coupang.com@evil.example/' },
          'productUrl',
          'not_allowed',
        ],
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

  // W16·W20 — 전부 이 위시리스트의 아이템일 때만 지운다
  describe('removeItems', () => {
    const MISSING_ID = '019b0000-0000-7000-8000-000000000000'
    const user = (userId: string, role: 'user' | 'admin' = 'user'): Requester => ({
      kind: 'user',
      userId,
      role,
    })
    const makeWith = async (userId: string, isPublic = true) => {
      const { id, items } = await db.wishlist.create({
        data: {
          userId,
          title: '생일',
          isPublic,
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
      return { id, itemIds: items.map((item) => item.id) }
    }
    const codeOf = (promise: Promise<unknown>) =>
      promise.then(
        () => 'ok',
        (error: { code?: unknown }) => error.code,
      )

    it.each<[string, () => Requester, string, string]>([
      ['비로그인', () => ({ kind: 'anonymous' }), 'UNAUTHENTICATED', 'UNAUTHENTICATED'],
      ['소유자', () => user(ownerId), 'ok', 'ok'],
      ['타인', () => user(otherId), 'FORBIDDEN', 'NOT_FOUND'],
      ['관리자', () => user(otherId, 'admin'), 'ok', 'ok'],
    ])('%s — 거부되면 남아 있다', async (_name, requester, whenPublic, whenPrivate) => {
      const cases = [
        { target: await makeWith(ownerId, true), expected: whenPublic },
        { target: await makeWith(ownerId, false), expected: whenPrivate },
      ]
      for (const { target, expected } of cases) {
        const { id, itemIds } = target
        expect(await codeOf(service.removeItems(requester(), id, { itemIds }))).toBe(expected)
        const left = await db.wishlistItem.count({ where: { wishlistId: id } })
        expect(left).toBe(expected === 'ok' ? 0 : 2)
      }
    })

    it('없는 id·내 다른 위시리스트·타인 아이템 — 모두 같은 409, 아무것도 안 지우고 개수만 로그', async () => {
      const { logger } = await import('@/server/logger')
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
      const mine = await makeWith(ownerId)
      const [another, others] = [await makeWith(ownerId), await makeWith(otherId)]

      const foreign = [MISSING_ID, another.itemIds[0] ?? '', others.itemIds[0] ?? '']
      for (const id of foreign) {
        warn.mockClear()
        const error: unknown = await service
          .removeItems(user(ownerId), mine.id, { itemIds: [...mine.itemIds, id] })
          .catch((reason: unknown) => reason)
        expect(error).toMatchObject({ code: 'CONFLICT', details: undefined })
        expect(warn.mock.calls).toEqual([
          [
            'wishlist.item_set_conflict',
            {
              route: `/api/wishlists/${mine.id}/item-deletions`,
              userId: ownerId,
              wishlistId: mine.id,
              count: 1,
            },
          ],
        ])
      }
      expect(await db.wishlistItem.count()).toBe(6)
      warn.mockRestore()
    })

    it.each([MISSING_ID, 'not-a-uuid'])('없는 위시리스트(%s) — NOT_FOUND', async (id) => {
      const itemIds = [MISSING_ID]
      expect(await codeOf(service.removeItems(user(ownerId), id, { itemIds }))).toBe('NOT_FOUND')
    })
  })

  // W17 — 지금 아이템 전체와 같은 집합일 때만
  describe('changeItemOrder', () => {
    const MISSING_ID = '019b0000-0000-7000-8000-000000000000'
    const user = (userId: string, role: 'user' | 'admin' = 'user'): Requester => ({
      kind: 'user',
      userId,
      role,
    })
    const makeWith = async (userId: string, isPublic = true) => {
      const { id, items } = await db.wishlist.create({
        data: {
          userId,
          title: '생일',
          isPublic,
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
      return { id, itemIds: items.map((item) => item.id) }
    }
    const orderOf = async (wishlistId: string) =>
      (await db.wishlistItem.findMany({ where: { wishlistId }, orderBy: { position: 'asc' } })).map(
        (item) => item.id,
      )
    const codeOf = (promise: Promise<unknown>) =>
      promise.then(
        () => 'ok',
        (error: { code?: unknown }) => error.code,
      )

    it.each<[string, () => Requester, string, string]>([
      ['비로그인', () => ({ kind: 'anonymous' }), 'UNAUTHENTICATED', 'UNAUTHENTICATED'],
      ['소유자', () => user(ownerId), 'ok', 'ok'],
      ['타인', () => user(otherId), 'FORBIDDEN', 'NOT_FOUND'],
      ['관리자', () => user(otherId, 'admin'), 'FORBIDDEN', 'NOT_FOUND'],
    ])('%s — 거부되면 순서 그대로', async (_name, requester, whenPublic, whenPrivate) => {
      const cases = [
        { target: await makeWith(ownerId, true), expected: whenPublic },
        { target: await makeWith(ownerId, false), expected: whenPrivate },
      ]
      for (const { target, expected } of cases) {
        const reversed = [...target.itemIds].reverse()
        const input = { itemIds: reversed }
        expect(await codeOf(service.changeItemOrder(requester(), target.id, input))).toBe(expected)
        expect(await orderOf(target.id)).toEqual(expected === 'ok' ? reversed : target.itemIds)
      }
    })

    it('누락·타인 아이템 — CONFLICT, 순서 그대로, 경고 로그 없음', async () => {
      const { logger } = await import('@/server/logger')
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
      const mine = await makeWith(ownerId)
      const others = await makeWith(otherId)
      const [a = '', b = ''] = mine.itemIds
      for (const itemIds of [[b], [b, others.itemIds[0] ?? ''], [b, a, others.itemIds[0] ?? '']]) {
        const error: unknown = await service
          .changeItemOrder(user(ownerId), mine.id, { itemIds })
          .catch((reason: unknown) => reason)
        expect(error).toMatchObject({ code: 'CONFLICT', details: undefined })
      }
      expect(await orderOf(mine.id)).toEqual([a, b])
      expect(await orderOf(others.id)).toEqual(others.itemIds)
      expect(warn).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it.each([MISSING_ID, 'not-a-uuid'])('없는 위시리스트(%s) — NOT_FOUND', async (id) => {
      const input = { itemIds: [MISSING_ID] }
      expect(await codeOf(service.changeItemOrder(user(ownerId), id, input))).toBe('NOT_FOUND')
    })
  })
})
