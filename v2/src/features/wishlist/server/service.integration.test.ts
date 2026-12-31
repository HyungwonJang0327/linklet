import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

import type * as Service from './service'

// 위시리스트 서비스 통합 테스트 — 권한 판정·DTO 변환(FEATURES F13). 테스트 DB 가 떠 있지 않으면 skip.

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
})
