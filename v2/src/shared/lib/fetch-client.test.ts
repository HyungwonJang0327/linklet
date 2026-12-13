import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

import { type ApiDataBody, type ApiListBody, ERROR_CODES, isRetryable } from './api-error'
import {
  apiFetch,
  ApiClientError,
  type ApiPath,
  isApiClientError,
  isRetryableClientError,
  parseRetryAfter,
} from './fetch-client'

// decisions/fetch-client.md C1~C6 — 전역 fetch 를 바꿔 끼워 네트워크 없이 매핑 표를 고정한다

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function text(body: string, status: number, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/html', ...headers } })
}

/** apiFetch 가 던진 값을 돌려준다 — 던지지 않으면 실패 */
async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected apiFetch to throw')
}

async function caughtClientError(promise: Promise<unknown>): Promise<ApiClientError> {
  const error = await caught(promise)
  expect(error).toBeInstanceOf(ApiClientError)
  return error as ApiClientError
}

function lastInit(): RequestInit {
  const init = fetchMock.mock.calls.at(-1)?.[1]
  if (init === undefined) throw new Error('fetch was not called with init')
  return init
}

describe('요청 (C6)', () => {
  it('기본은 GET · Accept JSON · same-origin, 본문·Content-Type 없음', async () => {
    fetchMock.mockResolvedValue(json({ data: [], nextCursor: null }))
    await apiFetch('/api/wishlists')

    expect(fetchMock).toHaveBeenCalledWith('/api/wishlists', expect.any(Object))
    const init = lastInit()
    expect(init.method).toBe('GET')
    expect(init.credentials).toBe('same-origin')
    expect(init.headers).toEqual({ Accept: 'application/json' })
    expect(init.body).toBeUndefined()
    expect(init.signal).toBeUndefined()
  })

  it('쓰기 메서드의 본문은 JSON 문자열 + Content-Type', async () => {
    fetchMock.mockResolvedValue(json({ data: { url: 'https://example.com/' } }))
    await apiFetch('/api/link-previews', { method: 'POST', body: { url: 'https://example.com' } })

    const init = lastInit()
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"url":"https://example.com"}')
    expect(init.headers).toEqual({ Accept: 'application/json', 'Content-Type': 'application/json' })
  })

  it('호출자의 signal 을 그대로 넘긴다', async () => {
    const controller = new AbortController()
    fetchMock.mockResolvedValue(json({ data: null }))
    await apiFetch('/api/wishlists/1', { signal: controller.signal })
    expect(lastInit().signal).toBe(controller.signal)
  })

  it.each(['/x', '//evil.example/api/', 'https://evil.example/api/x', '/apix', 'api/x'])(
    '/api/ 로 시작하지 않는 경로 %j 는 요청하지 않고 TypeError',
    async (path) => {
      const error = await caught(apiFetch(path as ApiPath))
      expect(error).toBeInstanceOf(TypeError)
      expect(isApiClientError(error)).toBe(false)
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it('직렬화할 수 없는 본문은 요청 전에 원래 에러로 — NETWORK 와 섞이지 않는다', async () => {
    const error = await caught(apiFetch('/api/x', { method: 'POST', body: { n: 1n } }))
    expect(error).toBeInstanceOf(TypeError)
    expect(isApiClientError(error)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('성공 응답 — 봉투 그대로 (C5)', () => {
  it('{ data } 를 그대로 돌려준다', async () => {
    fetchMock.mockResolvedValue(json({ data: { id: '1', title: null } }))
    await expect(apiFetch('/api/wishlists/1')).resolves.toEqual({ data: { id: '1', title: null } })
  })

  it('목록 봉투는 nextCursor 까지', async () => {
    fetchMock.mockResolvedValue(json({ data: [{ id: '1' }], nextCursor: 'c2' }))
    await expect(apiFetch('/api/wishlists')).resolves.toEqual({
      data: [{ id: '1' }],
      nextCursor: 'c2',
    })
  })

  it('201 도 성공, data 가 null 이어도 성공', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { id: '9' } }, 201))
    await expect(apiFetch('/api/wishlists', { method: 'POST', body: {} })).resolves.toEqual({
      data: { id: '9' },
    })
    fetchMock.mockResolvedValueOnce(json({ data: null }))
    await expect(apiFetch('/api/x')).resolves.toEqual({ data: null })
  })

  it('204 는 본문을 읽지 않고 null', async () => {
    const response = new Response(null, { status: 204 })
    const textSpy = vi.spyOn(response, 'text')
    fetchMock.mockResolvedValue(response)
    await expect(apiFetch('/api/wishlists/1', { method: 'DELETE' })).resolves.toBeNull()
    expect(textSpy).not.toHaveBeenCalled()
  })

  it.each([
    ['HTML', text('<html>ok</html>', 200)],
    ['빈 본문', text('', 200)],
    ['data 키 없음', json({ items: [] })],
    ['배열', json([{ data: 1 }])],
    ['null', json(null)],
    ['문자열', json('data')],
  ])('형식이 어긋난 2xx(%s) → UNKNOWN', async (_label, response) => {
    fetchMock.mockResolvedValue(response)
    const error = await caughtClientError(apiFetch('/api/x'))
    expect(error.code).toBe('UNKNOWN')
    expect(error.status).toBe(200)
  })
})

describe('우리 스키마의 실패 응답 — 본문 code 그대로 (C4 ①)', () => {
  it('VALIDATION_FAILED 는 details 를 { path, code } 만 남겨 전달', async () => {
    fetchMock.mockResolvedValue(
      json(
        {
          error: {
            code: 'VALIDATION_FAILED',
            message: 'Validation failed',
            details: [{ path: 'url', code: 'not_allowed', extra: 'x' }],
          },
        },
        400,
      ),
    )
    const error = await caughtClientError(
      apiFetch('/api/link-previews', { method: 'POST', body: {} }),
    )
    expect(error.code).toBe('VALIDATION_FAILED')
    expect(error.status).toBe(400)
    expect(error.details).toEqual([{ path: 'url', code: 'not_allowed' }])
    expect(error.retryAfterSeconds).toBeUndefined()
  })

  it.each([
    ['UNAUTHENTICATED', 401],
    ['NOT_FOUND', 404],
    ['LIMIT_REACHED', 422],
    ['UPSTREAM_FAILED', 502],
    ['INTERNAL', 500],
    ['UNAVAILABLE', 503],
  ] as const)('%s (%i) → 같은 코드 — 502 를 INTERNAL 로 바꾸지 않는다', async (code, status) => {
    fetchMock.mockResolvedValue(json({ error: { code, message: 'x' } }, status))
    const error = await caughtClientError(apiFetch('/api/x'))
    expect(error.code).toBe(code)
    expect(error.status).toBe(status)
    expect(error.details).toBeUndefined()
  })

  it('RATE_LIMITED 는 Retry-After 를 초로', async () => {
    fetchMock.mockResolvedValue(
      json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, 429, {
        'Retry-After': '42',
      }),
    )
    const error = await caughtClientError(
      apiFetch('/api/link-previews', { method: 'POST', body: {} }),
    )
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.retryAfterSeconds).toBe(42)
  })

  it('message 는 코드 표의 고정 문구 — 응답 본문의 문장이 들어오지 않는다', async () => {
    fetchMock.mockResolvedValue(
      json({ error: { code: 'NOT_FOUND', message: 'wishlist 123 of user@example.com' } }, 404),
    )
    const error = await caughtClientError(apiFetch('/api/x'))
    expect(error.message).toBe('Not found')
    expect(error.name).toBe('ApiClientError')
  })

  it.each([
    ['배열 아님', { path: 'url', code: 'x' }],
    ['path 가 문자열 아님', [{ path: 1, code: 'x' }]],
    ['하나라도 어긋남', [{ path: 'url', code: 'x' }, 'oops']],
  ])('details 가 우리 형식이 아니면(%s) 버린다', async (_label, details) => {
    fetchMock.mockResolvedValue(
      json({ error: { code: 'VALIDATION_FAILED', message: 'x', details } }, 400),
    )
    const error = await caughtClientError(apiFetch('/api/x'))
    expect(error.code).toBe('VALIDATION_FAILED')
    expect(error.details).toBeUndefined()
  })
})

describe('우리 스키마가 아닌 실패 응답 — 상태로 (C4 ②)', () => {
  it.each([
    ['WAF HTML 429', text('<html>Too Many Requests</html>', 429), 'RATE_LIMITED'],
    ['본문 없는 429', text('', 429), 'RATE_LIMITED'],
    ['Better Auth 모양 429', json({ message: 'Too many requests' }, 429), 'RATE_LIMITED'],
    ['게이트웨이 504 HTML', text('<html>FUNCTION_INVOCATION_TIMEOUT</html>', 504), 'INTERNAL'],
    ['게이트웨이 502 HTML', text('<html>Bad Gateway</html>', 502), 'INTERNAL'],
    ['빈 500', text('', 500), 'INTERNAL'],
    ['모르는 코드 503', json({ error: { code: 'MAINTENANCE', message: 'x' } }, 503), 'INTERNAL'],
    ['413 텍스트', text('Request Entity Too Large', 413), 'UNKNOWN'],
    ['HTML 404', text('<html>404</html>', 404), 'UNKNOWN'],
    ['모르는 코드 409', json({ error: { code: 'NEW_CODE', message: 'x' } }, 409), 'UNKNOWN'],
    ['코드가 프로토타입 이름', json({ error: { code: 'toString' } }, 400), 'UNKNOWN'],
    ['error 가 문자열', json({ error: 'NOT_FOUND' }, 404), 'UNKNOWN'],
    ['error.code 가 숫자', json({ error: { code: 404 } }, 404), 'UNKNOWN'],
  ])('%s → %s', async (_label, response, code) => {
    fetchMock.mockResolvedValue(response)
    const error = await caughtClientError(apiFetch('/api/x'))
    expect(error.code).toBe(code)
    expect(error.status).toBe(response.status)
    expect(error.details).toBeUndefined()
  })

  it('비스키마 429 도 Retry-After 가 있으면 쓰고, 없으면 undefined', async () => {
    fetchMock.mockResolvedValueOnce(text('', 429, { 'Retry-After': '7' }))
    expect((await caughtClientError(apiFetch('/api/x'))).retryAfterSeconds).toBe(7)
    fetchMock.mockResolvedValueOnce(text('', 429))
    expect((await caughtClientError(apiFetch('/api/x'))).retryAfterSeconds).toBeUndefined()
  })
})

describe('응답 없음·취소 (C3)', () => {
  it('fetch 의 TypeError → NETWORK, status null, 원래 에러는 cause', async () => {
    const cause = new TypeError('Failed to fetch')
    fetchMock.mockRejectedValue(cause)
    const error = await caughtClientError(apiFetch('/api/x'))
    expect(error.code).toBe('NETWORK')
    expect(error.status).toBeNull()
    expect(error.cause).toBe(cause)
    expect(error.message).toBe('Network request failed')
  })

  it('본문을 읽다 끊긴 TypeError 도 NETWORK', async () => {
    const response = json({ data: 1 })
    vi.spyOn(response, 'text').mockRejectedValue(new TypeError('terminated'))
    fetchMock.mockResolvedValue(response)
    const error = await caughtClientError(apiFetch('/api/x'))
    expect(error.code).toBe('NETWORK')
    expect(error.status).toBeNull()
  })

  it('취소된 요청은 fetch 의 에러를 그대로 다시 던진다 — 실패로 바꾸지 않는다', async () => {
    const controller = new AbortController()
    const abortError = new DOMException('The operation was aborted.', 'AbortError')
    fetchMock.mockImplementation(() => {
      controller.abort()
      return Promise.reject(abortError)
    })
    expect(await caught(apiFetch('/api/x', { signal: controller.signal }))).toBe(abortError)
  })

  it('취소된 뒤의 TypeError 도 NETWORK 가 아니라 그대로', async () => {
    const controller = new AbortController()
    controller.abort()
    const typeError = new TypeError('Failed to fetch')
    fetchMock.mockRejectedValue(typeError)
    expect(await caught(apiFetch('/api/x', { signal: controller.signal }))).toBe(typeError)
  })

  it('본문을 읽는 중 취소돼도 그대로', async () => {
    const controller = new AbortController()
    const abortError = new DOMException('The operation was aborted.', 'AbortError')
    const response = json({ data: 1 })
    vi.spyOn(response, 'text').mockImplementation(() => {
      controller.abort()
      return Promise.reject(abortError)
    })
    fetchMock.mockResolvedValue(response)
    expect(await caught(apiFetch('/api/x', { signal: controller.signal }))).toBe(abortError)
  })

  it('취소가 아닌 TypeError 외 에러는 그대로', async () => {
    const other = new RangeError('boom')
    fetchMock.mockRejectedValue(other)
    expect(await caught(apiFetch('/api/x'))).toBe(other)
  })
})

describe('parseRetryAfter (RFC 9110 §10.2.3)', () => {
  const now = Date.parse('2026-12-13T00:00:00Z')

  it.each([
    ['120', 120],
    [' 30 ', 30],
    ['0', 1],
    ['1', 1],
    ['Sun, 13 Dec 2026 00:01:30 GMT', 90],
    ['Sun, 13 Dec 2026 00:00:01 GMT', 1],
    ['Sat, 12 Dec 2026 23:00:00 GMT', 1],
  ])('%j → %i', (value, expected) => {
    expect(parseRetryAfter(value, now)).toBe(expected)
  })

  it('HTTP 날짜까지 남은 시간의 소수는 올림', () => {
    expect(parseRetryAfter('Sun, 13 Dec 2026 00:00:02 GMT', now - 500)).toBe(3)
  })

  it.each([null, '', '   ', '-5', '1.5', '1e3', 'soon', '99999999999999999999', 'Mon, 99 Foo'])(
    '%j → undefined',
    (value) => {
      expect(parseRetryAfter(value, now)).toBeUndefined()
    },
  )
})

describe('재시도·판별 (C2)', () => {
  it.each(ERROR_CODES)('서버 코드 %s 는 E1 표와 같다', (code) => {
    expect(isRetryableClientError(code)).toBe(isRetryable(code))
  })

  it('NETWORK 는 재시도, UNKNOWN 은 재시도 안 함', () => {
    expect(isRetryableClientError('NETWORK')).toBe(true)
    expect(isRetryableClientError('UNKNOWN')).toBe(false)
  })

  it('isApiClientError 는 ApiClientError 만', () => {
    expect(isApiClientError(new ApiClientError('UNKNOWN', { status: 200 }))).toBe(true)
    expect(isApiClientError(new Error('x'))).toBe(false)
    expect(isApiClientError({ code: 'NETWORK' })).toBe(false)
  })
})

describe('타입', () => {
  it('응답 봉투 타입을 그대로 돌려준다', () => {
    expectTypeOf(apiFetch<ApiDataBody<{ id: string }>>).returns.resolves.toEqualTypeOf<
      ApiDataBody<{ id: string }>
    >()
    expectTypeOf(apiFetch<ApiListBody<{ id: string }>>).returns.resolves.toEqualTypeOf<
      ApiListBody<{ id: string }>
    >()
  })

  it('경로는 /api/ 만, GET 에는 본문이 없다', () => {
    // @ts-expect-error — /api/ 밖
    void apiFetch('/wishlists').catch(() => {})
    // @ts-expect-error — GET 본문
    void apiFetch('/api/x', { body: {} }).catch(() => {})
    // @ts-expect-error — 봉투가 아닌 타입
    void apiFetch<{ id: string }>('/api/x').catch(() => {})
  })
})
