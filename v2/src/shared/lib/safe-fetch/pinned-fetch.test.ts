import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { pinnedFetch } from './pinned-fetch'

// decisions/link-preview.md 안건 1 S3 — 접속은 넘겨준 주소로만, Host 헤더는 원래 호스트명.
// 로컬 HTTP 서버(127.0.0.1, 임의 포트)에 실제로 붙는다. 호스트명은 해석되지 않는 `.invalid`(RFC 6761)라
// DNS 를 물으면 실패한다 — 응답이 온다는 것 자체가 고정 주소로 붙었다는 증거다.
// pinnedFetch 는 정책을 모른다(주소·포트 검사는 host-check). 그래서 여기서는 루프백에 붙을 수 있다.

const LOOPBACK = [{ address: '127.0.0.1', family: 4 }] as const
const HEADERS = { 'User-Agent': 'pinned-fetch-test' }

let server: Server
let port: number
const seen: Array<{
  url: string | undefined
  host: string | undefined
  userAgent: string | undefined
}> = []

beforeAll(async () => {
  server = createServer((request, response) => {
    seen.push({
      url: request.url,
      host: request.headers.host,
      userAgent: request.headers['user-agent'],
    })
    if (request.url === '/redirect') {
      response.writeHead(302, { location: 'http://127.0.0.1/secret' }).end()
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<p>pinned</p>')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const signal = () => AbortSignal.timeout(5_000)

async function readAll(response: Awaited<ReturnType<typeof pinnedFetch>>): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) return ''
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  return text
}

describe('pinnedFetch', () => {
  it('해석되지 않는 호스트명이어도 고정한 주소로 붙고, Host 헤더는 원래 호스트명이다', async () => {
    const response = await pinnedFetch(new URL(`http://pinned.invalid:${port}/page`), {
      addresses: LOOPBACK,
      signal: signal(),
      headers: HEADERS,
    })
    try {
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
      expect(await readAll(response)).toBe('<p>pinned</p>')
    } finally {
      await response.close()
    }
    expect(seen.at(-1)).toEqual({
      url: '/page',
      host: `pinned.invalid:${port}`,
      userAgent: 'pinned-fetch-test',
    })
  })

  it('리다이렉트를 따라가지 않고 3xx 와 Location 을 그대로 돌려준다', async () => {
    const before = seen.length
    const response = await pinnedFetch(new URL(`http://pinned.invalid:${port}/redirect`), {
      addresses: LOOPBACK,
      signal: signal(),
      headers: HEADERS,
    })
    try {
      expect(response.status).toBe(302)
      expect(response.headers.get('location')).toBe('http://127.0.0.1/secret')
    } finally {
      await response.close()
    }
    // 서버가 받은 요청은 하나뿐이다
    expect(seen.length).toBe(before + 1)
  })

  it('고정할 주소가 없으면 접속하지 않고 reject 한다', async () => {
    await expect(
      pinnedFetch(new URL(`http://pinned.invalid:${port}/`), {
        addresses: [],
        signal: signal(),
        headers: HEADERS,
      }),
    ).rejects.toThrow()
  })

  it('접속할 수 없으면 reject 한다', async () => {
    // 닫힌 포트 — 서버를 하나 열어 포트를 받은 뒤 닫는다
    const closed = createServer()
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
    const closedPort = (closed.address() as AddressInfo).port
    await new Promise<void>((resolve) => closed.close(() => resolve()))

    await expect(
      pinnedFetch(new URL(`http://pinned.invalid:${closedPort}/`), {
        addresses: LOOPBACK,
        signal: signal(),
        headers: HEADERS,
      }),
    ).rejects.toThrow()
  })

  it('이미 끊긴 신호면 reject 한다', async () => {
    await expect(
      pinnedFetch(new URL(`http://pinned.invalid:${port}/`), {
        addresses: LOOPBACK,
        signal: AbortSignal.abort(),
        headers: HEADERS,
      }),
    ).rejects.toThrow()
  })
})
