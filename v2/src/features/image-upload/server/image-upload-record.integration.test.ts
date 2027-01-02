import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

// 업로드 기록 테이블의 삭제 규칙 — decisions/image-upload.md I8·I11. 테스트 DB 가 떠 있지 않으면 skip.

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

describe.skipIf(!reachable)('image_uploads — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let userId: string
  let uploadId: string

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    userId = (await db.user.create({ data: { name: 'owner', email: 'owner@example.test' } })).id
    const upload = await db.imageUpload.create({
      data: { userId, key: 'test/items/a.png', contentType: 'image/png', byteSize: 10 },
    })
    uploadId = upload.id
    await db.wishlist.create({
      data: {
        userId,
        title: 'w',
        items: {
          create: {
            title: 'item',
            productUrl: 'https://example.com/p/1',
            imageUploadId: uploadId,
          },
        },
      },
    })
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  it('사용자를 지워도 기록은 남는다 — 키를 잃으면 R2 의 파일을 찾을 수 없다 (I11)', async () => {
    await db.user.delete({ where: { id: userId } })

    expect(await db.wishlistItem.count()).toBe(0)
    expect(await db.imageUpload.findUnique({ where: { id: uploadId } })).toMatchObject({
      userId: null,
      key: 'test/items/a.png',
    })
  })

  it('위시리스트를 지워도 기록은 남는다 — 파일을 지운 뒤에 행을 지운다 (I9)', async () => {
    await db.wishlist.deleteMany({ where: { userId } })

    expect(await db.imageUpload.count({ where: { id: uploadId, items: { none: {} } } })).toBe(1)
  })

  it('기록을 지워도 아이템은 남고 연결만 끊긴다', async () => {
    await db.imageUpload.delete({ where: { id: uploadId } })

    expect(await db.wishlistItem.findMany({ select: { imageUploadId: true } })).toEqual([
      { imageUploadId: null },
    ])
  })

  it('같은 키를 두 번 기록할 수 없다', async () => {
    await expect(
      db.imageUpload.create({
        data: { userId, key: 'test/items/a.png', contentType: 'image/png', byteSize: 1 },
      }),
    ).rejects.toMatchObject({ code: 'P2002' })
  })
})
