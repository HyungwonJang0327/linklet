import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import type { db as Db } from '@/server/db'
import type { ObjectStorage } from '@/server/r2-storage'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

// 아이템 ↔ 업로드한 이미지 — decisions/image-upload.md I3·I15·I16. 아이템을 만들고 바꾸고 지우는 API 전부를 지나 파일이 언제 지워지는지 본다.
// 바꿔 끼우는 것은 세션 조회와 파일 저장소(R2)뿐이다. 테스트 DB 가 떠 있지 않으면 skip.

const BASE = 'https://images.example/'
const EXTERNAL = 'https://shop.example.com/a.png'

const { getRequester, remove } = vi.hoisted(() => ({
  getRequester: vi.fn<() => Promise<Requester>>(),
  remove: vi.fn<ObjectStorage['remove']>(),
}))

vi.mock('@/features/auth', async () => ({
  ...(await vi.importActual<object>('@/features/auth/server/authorization')),
  getRequester,
}))
vi.mock('@/server/storage', () => ({
  getStorage: () => ({ remove }),
  storageKeyOf: (url: string) => (url.startsWith(BASE) ? url.slice(BASE.length) : null),
}))

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

type Handler<P> = (request: NextRequest, context: { params: Promise<P> }) => Promise<Response>

describe.skipIf(!reachable)('아이템 이미지 연결 — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let wishlists: typeof import('../wishlists/route')
  let wishlist: typeof import('../wishlists/[id]/route')
  let items: typeof import('../wishlists/[id]/items/route')
  let deletions: typeof import('../wishlists/[id]/item-deletions/route')
  let item: typeof import('./[id]/route')
  let userId: string
  let wishlistId: string

  const call = <P>(handler: Handler<P>, method: string, params: P, body?: unknown) =>
    handler(
      new NextRequest('http://linklet.test/api', {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve(params) },
    )

  const itemInput = (imageUrl: string | null) => ({
    title: '컵',
    productUrl: 'https://shop.example.com/',
    imageUrl,
  })

  const createUser = async (name: string) =>
    (await db.user.create({ data: { name, email: `${name}@example.test` } })).id
  const createWishlist = async (owner = userId) =>
    (await db.wishlist.create({ data: { userId: owner, title: 'w' } })).id
  const upload = async (name: string, owner = userId) => {
    const key = `test/items/${name}.png`
    await db.imageUpload.create({
      data: { userId: owner, key, contentType: 'image/png', byteSize: 1 },
    })
    return { key, url: BASE + key }
  }
  const add = (imageUrl: string | null, id = wishlistId) =>
    call(items.POST, 'POST', { id }, itemInput(imageUrl))
  const addedId = async (imageUrl: string | null, id = wishlistId): Promise<string> => {
    const response = await add(imageUrl, id)
    expect(response.status).toBe(201)
    return (await response.json()).data.id
  }
  const patch = (id: string, body: unknown) => call(item.PATCH, 'PATCH', { id }, body)
  const removedKeys = () => remove.mock.calls.map(([key]) => key).sort()
  const recordedKeys = async () =>
    (await db.imageUpload.findMany({ orderBy: { key: 'asc' } })).map(({ key }) => key)

  const expectNotAllowed = async (response: Response, path: string) => {
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ path, code: 'not_allowed' }],
    })
  }

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    wishlists = await import('../wishlists/route')
    wishlist = await import('../wishlists/[id]/route')
    items = await import('../wishlists/[id]/items/route')
    deletions = await import('../wishlists/[id]/item-deletions/route')
    item = await import('./[id]/route')
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    vi.resetAllMocks()
    userId = await createUser('owner')
    wishlistId = await createWishlist()
    getRequester.mockResolvedValue({ kind: 'user', userId, role: 'user' })
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  describe('연결 (I15)', () => {
    it('내가 올린 이미지 — 추가·수정·위시리스트 생성 모두 연결된다', async () => {
      const [a, b, c] = [await upload('a'), await upload('b'), await upload('c')]
      await addedId(a.url)
      expect((await patch(await addedId(null), { imageUrl: b.url })).status).toBe(200)
      const created = await call(
        wishlists.POST,
        'POST',
        {},
        { title: '생일', item: itemInput(c.url) },
      )
      expect(created.status).toBe(201)

      const unused = await db.imageUpload.count({ where: { items: { none: {} } } })
      expect(unused).toBe(0)
      expect(remove).not.toHaveBeenCalled()
    })

    it('외부 주소는 연결 없이 그대로 저장한다', async () => {
      const id = await addedId(EXTERNAL)
      expect(await db.wishlistItem.findUnique({ where: { id } })).toMatchObject({
        imageUrl: EXTERNAL,
        imageUploadId: null,
      })
    })

    it('남이 올린 이미지·없는 키 — 400 not_allowed, 구분하지 않는다', async () => {
      const others = await upload('others', await createUser('other'))
      for (const url of [others.url, `${BASE}test/items/none.png`]) {
        await expectNotAllowed(await add(url), 'imageUrl')
        await expectNotAllowed(await patch(await addedId(null), { imageUrl: url }), 'imageUrl')
        await expectNotAllowed(
          await call(wishlists.POST, 'POST', {}, { title: '생일', item: itemInput(url) }),
          'item.imageUrl',
        )
      }
      expect(await db.wishlist.count()).toBe(1)
    })

    it('지우기로 한 이미지는 다시 연결할 수 없다', async () => {
      const { url } = await upload('a')
      await db.imageUpload.updateMany({ data: { releasedAt: new Date() } })
      await expectNotAllowed(await add(url), 'imageUrl')
    })

    it('본문의 imageUploadId 는 무시한다', async () => {
      await upload('a')
      const { id: imageUploadId } = await db.imageUpload.findFirstOrThrow()
      const id = await addedId(null)
      await patch(id, { title: '새 이름', imageUploadId })
      expect(await db.wishlistItem.findUnique({ where: { id } })).toMatchObject({
        title: '새 이름',
        imageUploadId: null,
      })
    })
  })

  describe('정리 (I16)', () => {
    it.each([
      ['다른 업로드로', 'upload'],
      ['외부 주소로', EXTERNAL],
      ['비우기', null],
    ])('이미지를 바꾸면 이전 파일을 지운다 — %s', async (_name, target) => {
      const [before, after] = [await upload('before'), await upload('after')]
      const id = await addedId(before.url)

      const imageUrl = target === 'upload' ? after.url : target
      expect((await patch(id, { imageUrl })).status).toBe(200)
      expect(removedKeys()).toEqual([before.key])
      expect(await recordedKeys()).toEqual([after.key])
    })

    it('이미지를 보내지 않거나 같은 것을 다시 보내면 지우지 않는다', async () => {
      const { key, url } = await upload('a')
      const id = await addedId(url)
      expect((await patch(id, { isReceived: true })).status).toBe(200)
      expect((await patch(id, { imageUrl: url })).status).toBe(200)

      expect(remove).not.toHaveBeenCalled()
      expect(await db.imageUpload.count({ where: { key, items: { some: { id } } } })).toBe(1)
    })

    it('공개 주소 설정이 바뀐 뒤 옛 주소를 그대로 다시 저장해도 파일을 지우지 않는다', async () => {
      const { key, url } = await upload('a')
      const id = await addedId(url)
      const oldUrl = `https://old-images.example/${key}`
      await db.wishlistItem.update({ where: { id }, data: { imageUrl: oldUrl } })

      expect((await patch(id, { title: '새 이름', imageUrl: oldUrl })).status).toBe(200)
      expect(remove).not.toHaveBeenCalled()
      expect(await db.imageUpload.count({ where: { items: { some: { id } } } })).toBe(1)
    })

    it('아이템 삭제·일괄 삭제·위시리스트 삭제 — 그 아이템들의 파일을 지운다', async () => {
      const [a, b, c, d] = [
        await upload('a'),
        await upload('b'),
        await upload('c'),
        await upload('d'),
      ]
      const ids = [await addedId(a.url), await addedId(b.url), await addedId(c.url)]
      await addedId(d.url)

      expect((await call(item.DELETE, 'DELETE', { id: ids[0] ?? '' })).status).toBe(204)
      expect(removedKeys()).toEqual([a.key])

      const itemIds = ids.slice(1)
      expect((await call(deletions.POST, 'POST', { id: wishlistId }, { itemIds })).status).toBe(204)
      expect(removedKeys()).toEqual([a.key, b.key, c.key])

      expect((await call(wishlist.DELETE, 'DELETE', { id: wishlistId })).status).toBe(204)
      expect(removedKeys()).toEqual([a.key, b.key, c.key, d.key])
      expect(await db.imageUpload.count()).toBe(0)
    })

    it('다른 아이템이 같이 쓰는 파일은 마지막 아이템이 없어질 때 지운다', async () => {
      const { key, url } = await upload('shared')
      const first = await addedId(url)
      const second = await addedId(url, await createWishlist())

      await call(item.DELETE, 'DELETE', { id: first })
      expect(remove).not.toHaveBeenCalled()
      await call(item.DELETE, 'DELETE', { id: second })
      expect(removedKeys()).toEqual([key])
    })

    it('관리자가 지워도 주인의 파일을 지운다', async () => {
      const { key, url } = await upload('a')
      await addedId(url)
      getRequester.mockResolvedValue({
        kind: 'user',
        userId: await createUser('admin'),
        role: 'admin',
      })
      expect((await call(wishlist.DELETE, 'DELETE', { id: wishlistId })).status).toBe(204)
      expect(removedKeys()).toEqual([key])
    })

    it('저장소가 실패해도 삭제는 성공하고, 다음 삭제 때 다시 지운다 (I9)', async () => {
      const { key, url } = await upload('a')
      const [first, second] = [await addedId(url), await addedId(null)]
      remove.mockRejectedValueOnce(new Error('down'))

      expect((await call(item.DELETE, 'DELETE', { id: first })).status).toBe(204)
      expect(await db.imageUpload.findFirst()).toMatchObject({ releasedAt: expect.any(Date) })

      expect((await call(item.DELETE, 'DELETE', { id: second })).status).toBe(204)
      expect(removedKeys()).toEqual([key, key])
      expect(await db.imageUpload.count()).toBe(0)
    })
  })

  it('마지막 아이템 삭제와 새 연결이 겹쳐도, 연결에 성공한 이미지는 지워지지 않는다', async () => {
    const another = await createWishlist()
    for (let round = 0; round < 15; round += 1) {
      const { key, url } = await upload(`race-${round}`)
      const last = await addedId(url)

      const [deleted, linked] = await Promise.all([
        call(item.DELETE, 'DELETE', { id: last }),
        add(url, another),
      ])
      expect(deleted.status).toBe(204)
      expect([201, 400]).toContain(linked.status)
      // 연결됐으면 파일이 남아 있고, 거절됐으면 지워졌다
      expect(removedKeys().includes(key)).toBe(linked.status === 400)
    }
  })
})
