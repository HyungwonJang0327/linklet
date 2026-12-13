import { describe, expect, it, vi } from 'vitest'

import type { HostLookup } from './host-check'
import { MAX_REDIRECTS, safeFetchHtml } from './index'
import type { PinnedFetch, PinnedResponse } from './pinned-fetch'
import { MAX_BODY_BYTES } from './read-html'

// decisions/link-preview.md 안건 1 S4~S10. fetch·lookup 을 주입해 네트워크 없이 돈다.

const PUBLIC = { address: '93.184.216.34', family: 4 }
const HTML = '<html><head><title>상품</title></head></html>'
const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8' }

const publicLookup = () => vi.fn<HostLookup>(async () => [PUBLIC])

type FakeResponse = PinnedResponse & { close: ReturnType<typeof vi.fn<() => Promise<void>>> }

function streamOf(body: string | Uint8Array) {
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

function respond(
  status: number,
  headers: Record<string, string> = {},
  body: string | Uint8Array | null = null,
): FakeResponse {
  const lower = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]))
  return {
    status,
    headers: { get: (name) => lower.get(name.toLowerCase()) ?? null },
    body: body === null ? null : streamOf(body),
    close: vi.fn(async () => undefined),
  }
}

const redirectTo = (location: string, status = 302) => respond(status, { location })

/** 응답을 순서대로 돌려주는 fetch */
function fetchSequence(...responses: FakeResponse[]) {
  const queue = [...responses]
  return vi.fn<PinnedFetch>(async () => {
    const next = queue.shift()
    if (next === undefined) throw new Error('unexpected extra fetch')
    return next
  })
}

const urlOfCall = (fetch: ReturnType<typeof fetchSequence>, index: number) =>
  fetch.mock.calls[index]?.[0].href

describe('safeFetchHtml — 정상 응답', () => {
  it('공개 URL 의 HTML 을 돌려준다', async () => {
    const response = respond(200, HTML_HEADERS, HTML)
    const fetch = fetchSequence(response)
    const result = await safeFetchHtml('https://shop.example.com/p/1', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toEqual({
      ok: true,
      finalUrl: 'https://shop.example.com/p/1',
      html: HTML,
      truncated: false,
    })
    expect(response.close).toHaveBeenCalledTimes(1)
  })

  it('검사를 통과한 주소·기존 요청 헤더·신호를 fetch 에 넘긴다', async () => {
    const fetch = fetchSequence(respond(200, HTML_HEADERS, HTML))
    await safeFetchHtml('https://shop.example.com/', { fetch, lookup: publicLookup() })
    const init = fetch.mock.calls[0]?.[1]
    expect(init?.addresses).toEqual([PUBLIC])
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(init?.headers['User-Agent']).toContain('Chrome/')
    expect(init?.headers['Accept']).toContain('text/html')
    expect(init?.headers['Accept-Language']).toBe('en-US,en;q=0.9,ko;q=0.8')
  })

  it('application/xhtml+xml 도 받는다', async () => {
    const fetch = fetchSequence(respond(200, { 'content-type': 'application/xhtml+xml' }, HTML))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result.ok).toBe(true)
  })

  it('EUC-KR 본문을 복호화한다', async () => {
    const bytes = Uint8Array.from([
      0x3c, 0x70, 0x3e, 0xc7, 0xd1, 0xb1, 0xdb, 0x3c, 0x2f, 0x70, 0x3e,
    ])
    const fetch = fetchSequence(
      respond(200, { 'content-type': 'text/html; charset=euc-kr' }, bytes),
    )
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: true, html: '<p>한글</p>' })
  })

  it('2 MB 를 넘으면 잘라서 성공으로 돌려준다 (truncated)', async () => {
    const big = new Uint8Array(MAX_BODY_BYTES + 4096).fill(0x61)
    const fetch = fetchSequence(respond(200, HTML_HEADERS, big))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: true, truncated: true })
    expect(result.ok && result.html.length).toBe(MAX_BODY_BYTES)
  })

  it('본문이 없는 200 은 빈 HTML', async () => {
    const fetch = fetchSequence(respond(200, HTML_HEADERS, null))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: true, html: '', truncated: false })
  })
})

describe('safeFetchHtml — 차단 (요청을 보내지 않는다)', () => {
  it.each([
    ['사설 IP', 'http://10.0.0.1/', 'ip-literal'],
    ['루프백', 'http://127.0.0.1/', 'ip-literal'],
    ['클라우드 메타데이터', 'http://169.254.169.254/latest/meta-data/', 'ip-literal'],
    ['localhost', 'http://localhost/', 'host-name'],
    ['비표준 포트', 'https://shop.example.com:8443/', 'port'],
    ['userinfo', 'https://user:pass@shop.example.com/', 'userinfo'],
    ['file 스킴', 'file:///etc/passwd', 'scheme'],
    ['URL 이 아님', 'not a url', 'invalid-url'],
  ])('%s → blocked, 규칙 %s·hop 0 (로그용 L6)', async (_name, input, rule) => {
    const fetch = fetchSequence()
    const result = await safeFetchHtml(input, { fetch, lookup: publicLookup() })
    expect(result).toEqual({ ok: false, reason: 'blocked', rule, hop: 0 })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('DNS 가 사설 주소를 돌려주면 blocked', async () => {
    const fetch = fetchSequence()
    const lookup = vi.fn<HostLookup>(async () => [PUBLIC, { address: '192.168.0.2', family: 4 }])
    expect(await safeFetchHtml('https://rebind.example.com/', { fetch, lookup })).toEqual({
      ok: false,
      reason: 'blocked',
      rule: 'resolved-ip',
      hop: 0,
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('없는 도메인은 upstream (정책 위반이 아니다)', async () => {
    const fetch = fetchSequence()
    const lookup = vi.fn<HostLookup>(async () => {
      throw new Error('ENOTFOUND')
    })
    expect(await safeFetchHtml('https://no-such.example.com/', { fetch, lookup })).toEqual({
      ok: false,
      reason: 'upstream',
    })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('safeFetchHtml — 리다이렉트는 hop 마다 다시 검사 (S4)', () => {
  it('상대 경로 Location 을 현재 URL 기준으로 해석하고, 최종 URL 을 돌려준다', async () => {
    const first = redirectTo('/p/2?ref=a')
    const fetch = fetchSequence(first, respond(200, HTML_HEADERS, HTML))
    const lookup = publicLookup()
    const result = await safeFetchHtml('https://shop.example.com/p/1', { fetch, lookup })
    expect(result).toMatchObject({ ok: true, finalUrl: 'https://shop.example.com/p/2?ref=a' })
    expect(urlOfCall(fetch, 1)).toBe('https://shop.example.com/p/2?ref=a')
    expect(lookup).toHaveBeenCalledTimes(2)
    expect(first.close).toHaveBeenCalledTimes(1)
  })

  it.each([301, 302, 303, 307, 308])('%i 를 따라간다', async (status) => {
    const fetch = fetchSequence(
      redirectTo('https://www.example.com/', status),
      respond(200, HTML_HEADERS, HTML),
    )
    const result = await safeFetchHtml('https://example.com/', { fetch, lookup: publicLookup() })
    expect(result).toMatchObject({ ok: true, finalUrl: 'https://www.example.com/' })
  })

  it('프로토콜 상대 Location(`//host/path`)은 현재 스킴으로', async () => {
    const fetch = fetchSequence(redirectTo('//cdn.example.com/p'), respond(200, HTML_HEADERS, HTML))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: true, finalUrl: 'https://cdn.example.com/p' })
  })

  it('https → http 다운그레이드는 허용한다 (검사는 같게 받는다)', async () => {
    const fetch = fetchSequence(
      redirectTo('http://old.example.com/'),
      respond(200, HTML_HEADERS, HTML),
    )
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: true, finalUrl: 'http://old.example.com/' })
  })

  it.each([
    ['사설 IP', 'http://10.0.0.1/admin', 'ip-literal'],
    ['루프백', 'http://127.0.0.1/', 'ip-literal'],
    ['메타데이터', 'http://169.254.169.254/latest/meta-data/', 'ip-literal'],
    ['진수 표기 루프백', 'http://2130706433/', 'ip-literal'],
    ['localhost', 'http://localhost/', 'host-name'],
    ['비표준 포트', 'http://shop.example.com:6379/', 'port'],
    ['file 스킴', 'file:///etc/passwd', 'scheme'],
    ['ftp 스킴', 'ftp://shop.example.com/file', 'scheme'],
    ['userinfo', 'https://a:b@shop.example.com/', 'userinfo'],
  ])(
    '리다이렉트 대상이 %s 면 blocked(규칙 %s·hop 1) — 그 요청은 나가지 않는다',
    async (_name, location, rule) => {
      const first = redirectTo(location)
      const fetch = fetchSequence(first)
      const result = await safeFetchHtml('https://shop.example.com/', {
        fetch,
        lookup: publicLookup(),
      })
      expect(result).toEqual({ ok: false, reason: 'blocked', rule, hop: 1 })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(first.close).toHaveBeenCalled()
    },
  )

  it('리다이렉트 뒤 호스트의 DNS 가 사설 주소면 blocked', async () => {
    const fetch = fetchSequence(redirectTo('https://internal-alias.example.com/'))
    const lookup = vi.fn<HostLookup>(async (hostname) =>
      hostname === 'internal-alias.example.com' ? [{ address: '10.1.2.3', family: 4 }] : [PUBLIC],
    )
    expect(await safeFetchHtml('https://shop.example.com/', { fetch, lookup })).toEqual({
      ok: false,
      reason: 'blocked',
      rule: 'resolved-ip',
      hop: 1,
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it(`리다이렉트 ${MAX_REDIRECTS}번까지는 따라간다`, async () => {
    const fetch = fetchSequence(
      redirectTo('/1'),
      redirectTo('/2'),
      redirectTo('/3'),
      respond(200, HTML_HEADERS, HTML),
    )
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: true, finalUrl: 'https://shop.example.com/3' })
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it(`${MAX_REDIRECTS + 1}번째 리다이렉트는 redirect-limit`, async () => {
    const responses = [redirectTo('/1'), redirectTo('/2'), redirectTo('/3'), redirectTo('/4')]
    const fetch = fetchSequence(...responses)
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toEqual({ ok: false, reason: 'redirect-limit' })
    expect(fetch).toHaveBeenCalledTimes(4)
    for (const response of responses) expect(response.close).toHaveBeenCalled()
  })

  it.each([
    ['Location 없음', respond(302)],
    ['Location 빈 값', redirectTo('  ')],
    ['해석할 수 없는 Location', redirectTo('http://[::1')],
  ])('%s → upstream', async (_name, response) => {
    const fetch = fetchSequence(response)
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toEqual({ ok: false, reason: 'upstream' })
    expect(response.close).toHaveBeenCalled()
  })
})

describe('safeFetchHtml — 대상 쪽 실패', () => {
  it.each([400, 403, 404, 429, 500, 503, 304, 300])(
    '상태 %i → upstream + status',
    async (status) => {
      const response = respond(status, HTML_HEADERS, HTML)
      const fetch = fetchSequence(response)
      const result = await safeFetchHtml('https://shop.example.com/', {
        fetch,
        lookup: publicLookup(),
      })
      expect(result).toEqual({ ok: false, reason: 'upstream', status })
      // 재시도하지 않는다 (S6)
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(response.close).toHaveBeenCalled()
    },
  )

  it.each([
    ['text/plain', { 'content-type': 'text/plain' }],
    ['application/json', { 'content-type': 'application/json' }],
    ['image/png', { 'content-type': 'image/png' }],
    ['Content-Type 없음', {}],
  ])('%s → unsupported-type, 본문을 읽지 않는다', async (_name, headers) => {
    const response = respond(200, headers, HTML)
    const getReader = vi.spyOn(response.body!, 'getReader')
    const fetch = fetchSequence(response)
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toEqual({ ok: false, reason: 'unsupported-type' })
    expect(getReader).not.toHaveBeenCalled()
    expect(response.close).toHaveBeenCalled()
  })

  it('접속 실패(fetch 가 throw)는 upstream — 재시도 없음, 원인 메시지를 담지 않는다', async () => {
    const fetch = vi.fn<PinnedFetch>(async () => {
      throw Object.assign(new Error('connect ECONNREFUSED 93.184.216.34:443'), {
        code: 'ECONNREFUSED',
      })
    })
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toEqual({ ok: false, reason: 'upstream' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('safeFetchHtml — 시간 상한 (S6)', () => {
  /** 신호가 끊길 때까지 끝나지 않는 fetch */
  const hangingFetch = () =>
    vi.fn<PinnedFetch>(
      (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
    )

  it('응답이 오지 않으면 timeout', async () => {
    const fetch = hangingFetch()
    const result = await safeFetchHtml('https://slow.example.com/', {
      fetch,
      lookup: publicLookup(),
      timeoutMs: 20,
    })
    expect(result).toEqual({ ok: false, reason: 'timeout' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('DNS 가 끝나지 않아도 timeout', async () => {
    const fetch = fetchSequence()
    const lookup = vi.fn<HostLookup>(() => new Promise(() => undefined))
    const result = await safeFetchHtml('https://slow-dns.example.com/', {
      fetch,
      lookup,
      timeoutMs: 20,
    })
    expect(result).toEqual({ ok: false, reason: 'timeout' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('본문이 끝나지 않아도 timeout, 연결을 닫는다', async () => {
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<html>'))
      },
    })
    const response: FakeResponse = {
      ...respond(200, HTML_HEADERS),
      body: stalled,
    }
    const result = await safeFetchHtml('https://slow-body.example.com/', {
      fetch: fetchSequence(response),
      lookup: publicLookup(),
      timeoutMs: 20,
    })
    expect(result).toEqual({ ok: false, reason: 'timeout' })
    expect(response.close).toHaveBeenCalled()
  })

  it('상한은 hop 합산이다 — 리다이렉트 뒤에도 같은 신호를 쓴다', async () => {
    const hanging = hangingFetch()
    let calls = 0
    const fetch = vi.fn<PinnedFetch>(async (url, init) => {
      calls += 1
      return calls === 1 ? redirectTo('/next') : hanging(url, init)
    })
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
      timeoutMs: 20,
    })
    expect(result).toEqual({ ok: false, reason: 'timeout' })
    expect(fetch.mock.calls[0]?.[1].signal).toBe(fetch.mock.calls[1]?.[1].signal)
  })
})

describe('safeFetchHtml — 결과에 내부 정보가 없다 (S10)', () => {
  it('실패 결과의 키는 ok·reason(·status), 차단이면 로그용 rule·hop 까지 — 차단된 주소는 담지 않는다 (S10·L6)', async () => {
    const blocked = await safeFetchHtml('http://127.0.0.1/', { fetch: fetchSequence() })
    expect(Object.keys(blocked).sort()).toEqual(['hop', 'ok', 'reason', 'rule'])
    expect(JSON.stringify(blocked)).not.toContain('127.0.0.1')

    const upstream = await safeFetchHtml('https://shop.example.com/', {
      fetch: fetchSequence(respond(500)),
      lookup: publicLookup(),
    })
    expect(Object.keys(upstream).sort()).toEqual(['ok', 'reason', 'status'])
  })

  it('close 가 실패해도 결과는 그대로 돌려준다', async () => {
    const response = respond(200, HTML_HEADERS, HTML)
    response.close.mockRejectedValue(new Error('destroy failed'))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch: fetchSequence(response),
      lookup: publicLookup(),
    })
    expect(result.ok).toBe(true)
  })
})
