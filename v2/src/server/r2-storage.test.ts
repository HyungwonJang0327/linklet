import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createR2Storage } from './r2-storage'

// 로컬 HTTP 서버를 R2 대신 세워 SDK 가 실제로 보내는 요청을 본다 — 진짜 R2 에는 붙지 않는다.

type Received = { method?: string; url?: string; headers: IncomingHttpHeaders; body: Buffer }

const KEY = 'development/items/a.png'
const errorXml = (code: string) => `<?xml version="1.0"?><Error><Code>${code}</Code></Error>`

describe('createR2Storage (F20)', () => {
  let server: Server
  let received: Received[]
  let reply: { status: number; body?: string }

  beforeEach(async () => {
    received = []
    reply = { status: 200 }
    server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const { method, url, headers } = request
        received.push({ method, url, headers, body: Buffer.concat(chunks) })
        response.writeHead(reply.status, { 'Content-Type': 'application/xml' }).end(reply.body)
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  })

  afterEach(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })

  const storage = (publicBaseUrl = 'https://images.example') =>
    createR2Storage({
      accountId: 'unused',
      accessKeyId: 'test-access-key',
      secretAccessKey: 'test-only',
      bucket: 'test-bucket',
      publicBaseUrl,
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    })

  it('put — 버킷/키 경로에 내용·형식·캐시 헤더를 보낸다', async () => {
    await storage().put(KEY, Uint8Array.from([1, 2, 3]), 'image/png')

    expect(received).toHaveLength(1)
    const [request] = received
    expect(request?.method).toBe('PUT')
    expect(request?.url?.split('?')[0]).toBe(`/test-bucket/${KEY}`)
    expect([...(request?.body ?? [])]).toEqual([1, 2, 3])
    expect(request?.headers).toMatchObject({
      'content-type': 'image/png',
      'cache-control': 'public, max-age=31536000, immutable',
    })
  })

  it('put — R2 지원 표에 없는 체크섬 헤더를 붙이지 않는다', async () => {
    await storage().put(KEY, Uint8Array.from([1]), 'image/png')

    const names = Object.keys(received[0]?.headers ?? {})
    expect(names.filter((name) => name.includes('checksum'))).toEqual([])
  })

  it('put — 거절되면 던진다', async () => {
    reply = { status: 403, body: errorXml('AccessDenied') }
    await expect(storage().put(KEY, Uint8Array.from([1]), 'image/png')).rejects.toThrow()
  })

  it('remove — 버킷/키 경로를 지운다', async () => {
    reply = { status: 204 }
    await storage().remove(KEY)

    expect(received.map(({ method, url }) => [method, url?.split('?')[0]])).toEqual([
      ['DELETE', `/test-bucket/${KEY}`],
    ])
  })

  it('remove — 이미 없는 파일은 성공으로 본다', async () => {
    reply = { status: 404, body: errorXml('NoSuchKey') }
    await expect(storage().remove(KEY)).resolves.toBeUndefined()
  })

  it.each([
    [404, 'NoSuchBucket'],
    [403, 'AccessDenied'],
  ])('remove — %i %s 는 던진다', async (status, code) => {
    reply = { status, body: errorXml(code) }
    await expect(storage().remove(KEY)).rejects.toThrow()
  })

  it.each(['https://images.example', 'https://images.example/'])(
    'publicUrl — 앞부분(%s)과 키 사이의 슬래시는 하나다',
    (base) => {
      expect(storage(base).publicUrl(KEY)).toBe(`https://images.example/${KEY}`)
    },
  )

  it.each([
    ['그대로', `https://images.example/${KEY}`, KEY],
    ['쿼리·해시', `https://images.example/${KEY}?v=1#x`, KEY],
    ['http', `http://images.example/${KEY}`, KEY],
    ['다른 호스트', `https://shop.example/${KEY}`, null],
    ['이름이 이어지는 호스트', `https://images.example.evil.example/${KEY}`, null],
    ['끝에 점이 붙은 호스트', `https://images.example./${KEY}`, KEY],
    ['스킴과 다른 포트', `http://images.example:443/${KEY}`, KEY],
  ])('keyOf — %s', (_name, url, key) => {
    expect(storage().keyOf(url)).toBe(key)
  })

  it('keyOf — 공개 주소에 경로가 있으면 그 아래만', () => {
    const nested = storage('https://cdn.example/images')
    expect(nested.keyOf(nested.publicUrl(KEY))).toBe(KEY)
    expect(nested.keyOf(`https://cdn.example/imagesx/${KEY}`)).toBeNull()
  })
})
