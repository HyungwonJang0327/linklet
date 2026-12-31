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
})
