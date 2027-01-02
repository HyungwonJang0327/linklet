import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import { MAX_IMAGE_BYTES, MAX_IMAGE_BYTES_PER_USER } from '@/features/image-upload'
import type { db as Db } from '@/server/db'
import type { ObjectStorage } from '@/server/r2-storage'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

import type * as Route from './route'

// POST /api/uploads — 요청에서 DB 기록까지. 바꿔 끼우는 것은 세션 조회와 파일 저장소(R2)뿐이다. 테스트 DB 가 떠 있지 않으면 skip.

const { getRequester, storage, unexpected } = vi.hoisted(() => ({
  getRequester: vi.fn<() => Promise<Requester>>(),
  storage: {
    put: vi.fn<ObjectStorage['put']>(),
    remove: vi.fn<ObjectStorage['remove']>(),
    publicUrl: (key: string) => `https://images.example/${key}`,
  },
  unexpected: vi.fn(),
}))

vi.mock('@/features/auth', async () => ({
  ...(await vi.importActual<object>('@/features/auth/server/authorization')),
  getRequester,
}))
vi.mock('@/server/storage', () => ({
  getStorage: () => storage,
  STORAGE_ENVIRONMENT: 'preview',
}))
vi.mock('@/server/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), unexpected },
}))

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** PNG 조각 하나 — 길이 · 종류 · 데이터 · CRC(검사하지 않으므로 0) */
function pngChunk(type: string, data: Uint8Array): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  return Buffer.concat([length, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)])
}

/** 화소 데이터를 뺀 크기 — 시그니처 8 + IHDR 25 + IDAT 12 + IEND 12 */
const PNG_OVERHEAD = 57

/** 구조가 맞는 `size` 바이트 PNG. `extra` 조각은 크기에 더해진다 */
function pngOf(size = 100, ...extra: Buffer[]): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(
    Buffer.concat([
      Buffer.from(PNG_SIGNATURE),
      pngChunk('IHDR', new Uint8Array(13)),
      ...extra,
      pngChunk('IDAT', new Uint8Array(size - PNG_OVERHEAD)),
      pngChunk('IEND', new Uint8Array()),
    ]),
  )
}

describe.skipIf(!reachable)('POST /api/uploads — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let POST: typeof Route.POST
  let userId: string

  const post = (body: BodyInit | null, contentType: string | null = 'image/png') => {
    const headers = new Headers(contentType === null ? {} : { 'content-type': contentType })
    const request = new NextRequest('http://linklet.test/api/uploads', {
      method: 'POST',
      headers,
      body,
      duplex: 'half',
    })
    if (contentType === null) request.headers.delete('content-type')
    return POST(request, { params: Promise.resolve({}) })
  }

  const errorOf = async (response: Response) => (await response.json()).error

  const addRecord = (byteSize: number, dates: { releasedAt?: Date; createdAt?: Date } = {}) =>
    db.imageUpload.create({
      data: { userId, key: crypto.randomUUID(), contentType: 'image/png', byteSize, ...dates },
    })

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    ;({ POST } = await import('./route'))
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    vi.resetAllMocks()
    userId = (await db.user.create({ data: { name: 'owner', email: 'owner@example.test' } })).id
    getRequester.mockResolvedValue({ kind: 'user', userId, role: 'user' })
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  it('정상 — 201, 저장소에 올린 키와 기록이 같고 응답은 그 공개 주소', async () => {
    const response = await post(pngOf(100))

    expect(response.status).toBe(201)
    const [record] = await db.imageUpload.findMany()
    expect(record).toMatchObject({
      userId,
      contentType: 'image/png',
      byteSize: 100,
      releasedAt: null,
    })
    // 환경 폴더 + 짐작할 수 없는 UUID v4 + 판정한 형식의 확장자(I7)
    expect(record?.key).toMatch(/^preview\/items\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f-]{18,}\.png$/)
    const url = `https://images.example/${record?.key}`
    expect(await response.json()).toStrictEqual({ data: { url } })
    expect(response.headers.get('location')).toBe(url)

    expect(storage.put).toHaveBeenCalledOnce()
    const [key, bytes, contentType] = storage.put.mock.calls[0] ?? []
    expect([key, bytes?.byteLength, contentType]).toEqual([record?.key, 100, 'image/png'])
  })

  it('촬영 위치 등 부가 정보를 지운 파일을 올리고, 지운 뒤의 크기를 기록한다 (I18)', async () => {
    const exif = pngChunk('eXIf', Buffer.from('GPS 37.5,127.0'))
    expect((await post(pngOf(100, exif))).status).toBe(201)

    const uploaded = Buffer.from(storage.put.mock.calls[0]?.[1] ?? [])
    expect(uploaded.equals(Buffer.from(pngOf(100)))).toBe(true)
    expect((await db.imageUpload.findFirst())?.byteSize).toBe(100)
  })

  it('기록을 먼저 만들고 올린다 — 올리는 중에 끊겨도 파일을 찾을 수 있다 (I9)', async () => {
    let recordsDuringPut = 0
    storage.put.mockImplementation(async () => {
      recordsDuringPut = await db.imageUpload.count()
    })
    await post(pngOf())
    expect(recordsDuringPut).toBe(1)
  })

  it('비로그인 — 401, 본문을 읽지 않고 세지도 않는다', async () => {
    getRequester.mockResolvedValue({ kind: 'anonymous' })
    const pull = vi.fn()
    const response = await post(new ReadableStream({ pull }, { highWaterMark: 0 }))

    expect(response.status).toBe(401)
    expect(pull).not.toHaveBeenCalled()
    expect(await db.requestRateLimit.count()).toBe(0)
  })

  it('다른 사이트에서 보낸 요청 — 403, 이미지 본문도 출처를 검사한다 (error-handling E7)', async () => {
    const request = new NextRequest('http://linklet.test/api/uploads', {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'sec-fetch-site': 'cross-site' },
      body: pngOf(),
    })
    expect((await POST(request, { params: Promise.resolve({}) })).status).toBe(403)
    expect(storage.put).not.toHaveBeenCalled()
  })

  it('60초에 20회까지 — 21번째는 429 + Retry-After, 거절된 파일도 센다', async () => {
    for (let i = 0; i < 20; i += 1) expect((await post('x')).status).toBe(400)

    const response = await post(pngOf())
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(storage.put).not.toHaveBeenCalled()
  })

  describe('받지 않는 파일 — 400, 올리지도 기록하지도 않는다', () => {
    it.each([
      ['SVG', '<svg/>', 'image/svg+xml', 'invalid_content_type'],
      ['multipart', 'x', 'multipart/form-data; boundary=x', 'invalid_content_type'],
      ['Content-Type 없음', pngOf(), null, 'invalid_content_type'],
      ['객체의 기본 속성 이름', pngOf(), 'constructor', 'invalid_content_type'],
      ['PNG 라고 한 SVG', '<svg/>', 'image/png', 'invalid_image'],
      ['JPEG 라고 한 PNG', pngOf(), 'image/jpeg', 'invalid_image'],
      ['중간에 잘린 PNG', pngOf().subarray(0, 60), 'image/png', 'invalid_image'],
      ['빈 본문', null, 'image/png', 'invalid_image'],
      ['4MB + 1바이트', pngOf(MAX_IMAGE_BYTES + 1), 'image/png', 'too_big'],
    ])('%s', async (_name, body, contentType, code) => {
      const response = await post(body, contentType)

      expect(response.status).toBe(400)
      expect(await errorOf(response)).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: [{ path: '', code }],
      })
      expect(storage.put).not.toHaveBeenCalled()
      expect(await db.imageUpload.count()).toBe(0)
    })

    it('받는 중에 끊긴 본문 — 500 이 아니라 400', async () => {
      const broken = new ReadableStream({
        pull(controller) {
          controller.error(new Error('aborted'))
        },
      })
      const response = await post(broken)
      expect(response.status).toBe(400)
      expect((await errorOf(response)).details).toEqual([{ path: '', code: 'unreadable_body' }])
    })
  })

  it('정확히 4MB 는 받고, Content-Type 의 대소문자·매개변수는 가리지 않는다', async () => {
    expect((await post(pngOf(MAX_IMAGE_BYTES), 'Image/PNG; charset=binary')).status).toBe(201)
  })

  describe('사용자 합계 200MB (I3·I10)', () => {
    it('딱 맞으면 받고, 1바이트라도 넘으면 422 — 올리지 않는다', async () => {
      await addRecord(MAX_IMAGE_BYTES_PER_USER - 100)

      expect((await post(pngOf(101))).status).toBe(422)
      expect(storage.put).not.toHaveBeenCalled()
      expect((await post(pngOf(100))).status).toBe(201)
    })

    it('지우기로 한 파일은 먼저 지워 자리를 만들고, 지우지 못했으면 계속 센다', async () => {
      await addRecord(MAX_IMAGE_BYTES_PER_USER, { releasedAt: new Date() })
      storage.remove.mockRejectedValueOnce(new Error('down'))
      expect((await post(pngOf())).status).toBe(422)
      expect((await post(pngOf())).status).toBe(201)
    })

    it('다른 사용자의 파일은 세지 않는다', async () => {
      await addRecord(MAX_IMAGE_BYTES_PER_USER)
      const other = await db.user.create({ data: { name: 'other', email: 'other@example.test' } })
      getRequester.mockResolvedValue({ kind: 'user', userId: other.id, role: 'user' })
      expect((await post(pngOf())).status).toBe(201)
    })

    it('동시에 올려도 합계를 넘지 못한다', async () => {
      await addRecord(MAX_IMAGE_BYTES_PER_USER - 200)
      const statuses = (await Promise.all(Array.from({ length: 8 }, () => post(pngOf(100))))).map(
        (response) => response.status,
      )
      expect(statuses.filter((status) => status === 201)).toHaveLength(2)
      expect(statuses.filter((status) => status === 422)).toHaveLength(6)
    })
  })

  describe('저장하지 않은 파일 정리 (I3)', () => {
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000)

    it('하루가 지났고 아이템이 쓰지 않는 것만 지운다', async () => {
      const unsaved = await addRecord(1, { createdAt: hoursAgo(25) })
      const recent = await addRecord(1, { createdAt: hoursAgo(23) })
      const used = await addRecord(1, { createdAt: hoursAgo(25) })
      await db.wishlist.create({
        data: {
          userId,
          title: 'w',
          items: {
            create: { title: 'i', productUrl: 'https://example.com/', imageUploadId: used.id },
          },
        },
      })

      expect((await post(pngOf())).status).toBe(201)

      expect(storage.remove).toHaveBeenCalledExactlyOnceWith(unsaved.key)
      const keys = (await db.imageUpload.findMany()).map(({ key }) => key)
      expect(keys).toEqual(expect.arrayContaining([recent.key, used.key]))
      expect(keys).toHaveLength(3)
    })

    it('다른 사용자의 파일은 건드리지 않는다', async () => {
      await addRecord(1, { createdAt: hoursAgo(25) })
      const other = await db.user.create({ data: { name: 'other', email: 'other@example.test' } })
      getRequester.mockResolvedValue({ kind: 'user', userId: other.id, role: 'user' })

      expect((await post(pngOf())).status).toBe(201)
      expect(storage.remove).not.toHaveBeenCalled()
    })

    it('정리할 파일이 많을 때 동시에 올려도 전부 성공한다', async () => {
      for (let round = 0; round < 8; round += 1) {
        await db.requestRateLimit.deleteMany()
        await db.imageUpload.deleteMany()
        await db.imageUpload.createMany({
          data: Array.from({ length: 100 }, () => ({
            userId,
            key: crypto.randomUUID(),
            contentType: 'image/png',
            byteSize: 1,
            createdAt: hoursAgo(25),
          })),
        })
        const responses = await Promise.all(Array.from({ length: 4 }, () => post(pngOf())))
        expect(responses.map(({ status }) => status)).toEqual([201, 201, 201, 201])
      }
      expect(unexpected).not.toHaveBeenCalled()
    }, 60_000)

    it('정리에 실패해도 업로드는 된다', async () => {
      await addRecord(1, { createdAt: hoursAgo(25) })
      storage.remove.mockRejectedValue(new Error('down'))

      expect((await post(pngOf())).status).toBe(201)
      expect(unexpected).toHaveBeenCalledOnce()
      expect(await db.imageUpload.count({ where: { releasedAt: { not: null } } })).toBe(1)
    })
  })

  describe('저장소 실패', () => {
    it('올리기 실패 — 502, 원인은 로그에만. 파일과 기록을 지운다', async () => {
      storage.put.mockRejectedValue(new Error('bucket detail'))
      const response = await post(pngOf())

      expect(response.status).toBe(502)
      expect(JSON.stringify(await response.json())).not.toContain('bucket detail')
      expect(unexpected).toHaveBeenCalledOnce()
      expect(storage.remove).toHaveBeenCalledExactlyOnceWith(storage.put.mock.calls[0]?.[0])
      expect(await db.imageUpload.count()).toBe(0)
    })

    it('지우기까지 실패 — 502, 지우기로 표시한 기록이 남아 나중에 정리할 수 있다 (I9)', async () => {
      storage.put.mockRejectedValue(new Error('down'))
      storage.remove.mockRejectedValue(new Error('down'))

      expect((await post(pngOf())).status).toBe(502)
      expect(await db.imageUpload.findMany()).toMatchObject([{ releasedAt: expect.any(Date) }])
    })
  })
})
