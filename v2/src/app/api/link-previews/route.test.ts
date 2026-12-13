import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Requester } from '@/features/auth'
import { logger } from '@/server/logger'
import type { RateLimitResult } from '@/shared/lib/rate-limit'
import type { SafeFetchResult } from '@/shared/lib/safe-fetch'

import { POST } from './route'

// POST /api/link-previews — 요청에서 응답까지(본문 파싱 → 요청자 → 서비스 → 파서 → 응답 헬퍼).
// 바꿔 끼우는 것은 바깥 경계 셋뿐이다: 세션 조회(getRequester — DB), 빈도 제한 카운터(postgresRateLimiter — DB), 외부 요청(safeFetchHtml — 네트워크).
// 권한 판정·서비스·파서·응답 헬퍼는 실제 코드가 돈다.

const { consume, getRequester, safeFetchHtml } = vi.hoisted(() => ({
  consume: vi.fn<(key: string) => Promise<RateLimitResult>>(),
  getRequester: vi.fn<() => Promise<Requester>>(),
  safeFetchHtml: vi.fn<(url: string) => Promise<SafeFetchResult>>(),
}))

vi.mock('@/features/auth', async () => ({
  // 판정 함수는 실제 것 — 세션 조회만 바꾼다(index 를 그대로 불러오면 Better Auth·DB 클라이언트가 만들어진다)
  ...(await vi.importActual<object>('@/features/auth/server/authorization')),
  getRequester,
}))

// 네트워크로 나가는 safeFetchHtml 만 바꾼다 — 파서가 쓰는 URL 규칙(checkUrlRules)은 실제 것
vi.mock('@/shared/lib/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  safeFetchHtml,
}))

vi.mock('@/server/rate-limiter', () => ({ postgresRateLimiter: { consume } }))

vi.mock('@/server/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), unexpected: vi.fn() },
}))

const USER: Requester = { kind: 'user', userId: 'user-0192', role: 'user' }
const URL = 'https://shop.example.com/p/1'

const PRODUCT_HTML = `<!doctype html><html><head>
<meta property="og:title" content="무선 키보드 K1">
<meta property="og:image" content="/img/k1.jpg">
<meta property="og:site_name" content="Example Shop">
<meta property="product:price:amount" content="59000">
<meta property="product:price:currency" content="KRW">
</head><body></body></html>`

function post(body: unknown, init: { contentType?: string | null; raw?: string } = {}) {
  const headers = new Headers()
  if (init.contentType !== null) headers.set('content-type', init.contentType ?? 'application/json')
  const request = new NextRequest('http://linklet.test/api/link-previews', {
    method: 'POST',
    headers,
    body: init.raw ?? JSON.stringify(body),
  })
  return POST(request, { params: Promise.resolve({}) })
}

beforeEach(() => {
  vi.clearAllMocks()
  getRequester.mockResolvedValue(USER)
  consume.mockResolvedValue({ allowed: true, retryAfterSeconds: 60 })
  safeFetchHtml.mockResolvedValue({ ok: true, finalUrl: URL, html: PRODUCT_HTML, truncated: false })
})

describe('POST /api/link-previews', () => {
  it('정상 — 200 { data } 일곱 키, 없는 값은 null', async () => {
    const res = await post({ url: `  ${URL}  ` })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    expect(await res.json()).toStrictEqual({
      data: {
        url: URL,
        title: '무선 키보드 K1',
        description: null,
        imageUrl: 'https://shop.example.com/img/k1.jpg',
        siteName: 'Example Shop',
        price: '59000',
        currency: 'KRW',
      },
    })
    // 공백을 정리한 주소로 한 번만 요청한다
    expect(safeFetchHtml).toHaveBeenCalledExactlyOnceWith(URL)
  })

  it('아무것도 못 찾은 페이지도 200 — null 들 (P8)', async () => {
    safeFetchHtml.mockResolvedValue({ ok: true, finalUrl: URL, html: '<p>x</p>', truncated: false })
    const res = await post({ url: URL })
    expect(res.status).toBe(200)
    expect(await res.json()).toStrictEqual({
      data: {
        url: URL,
        title: null,
        description: null,
        imageUrl: null,
        siteName: 'shop.example.com',
        price: null,
        currency: null,
      },
    })
  })

  it('비로그인 — 401 UNAUTHENTICATED, 외부 요청 없음', async () => {
    getRequester.mockResolvedValue({ kind: 'anonymous' })
    const res = await post({ url: URL })
    expect(res.status).toBe(401)
    expect(await res.json()).toStrictEqual({
      error: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
    })
    expect(safeFetchHtml).not.toHaveBeenCalled()
  })

  it.each([
    ['url 누락', {}, [{ path: 'url', code: 'invalid_type' }]],
    [
      'http(s) 가 아님',
      { url: 'ftp://shop.example.com' },
      [{ path: 'url', code: 'invalid_format' }],
    ],
    ['스킴 없음', { url: 'shop.example.com/p/1' }, [{ path: 'url', code: 'invalid_format' }]],
    ['너무 긴 주소', { url: `${URL}?q=${'a'.repeat(2100)}` }, [{ path: 'url', code: 'too_big' }]],
    ['본문이 배열', [URL], [{ path: '', code: 'invalid_type' }]],
  ])(
    '잘못된 본문(%s) — 400 VALIDATION_FAILED + details, 외부 요청 없음',
    async (_name, body, details) => {
      const res = await post(body)
      expect(res.status).toBe(400)
      expect(await res.json()).toStrictEqual({
        error: { code: 'VALIDATION_FAILED', message: 'Validation failed', details },
      })
      expect(safeFetchHtml).not.toHaveBeenCalled()
    },
  )

  it('JSON 이 아닌 본문·Content-Type — 400', async () => {
    const broken = await post(null, { raw: '{"url":' })
    expect(broken.status).toBe(400)
    expect((await broken.json()).error.details).toEqual([{ path: '', code: 'invalid_json' }])

    const form = await post(null, { raw: `url=${URL}`, contentType: 'text/plain' })
    expect(form.status).toBe(400)
    expect((await form.json()).error.details).toEqual([{ path: '', code: 'invalid_content_type' }])
    expect(safeFetchHtml).not.toHaveBeenCalled()
  })

  it('본문 검증이 로그인 확인보다 먼저다 — 비로그인 + 잘못된 본문은 400 (R1)', async () => {
    getRequester.mockResolvedValue({ kind: 'anonymous' })
    const res = await post({ url: 'nope' })
    expect(res.status).toBe(400)
    expect(getRequester).not.toHaveBeenCalled()
  })

  it('차단된 주소 — 400 VALIDATION_FAILED, details 는 url·not_allowed 뿐(차단 이유 없음)', async () => {
    safeFetchHtml.mockResolvedValue({ ok: false, reason: 'blocked', rule: 'ip-literal', hop: 0 })
    const res = await post({ url: 'http://169.254.169.254/latest/meta-data/' })
    expect(res.status).toBe(400)
    expect(await res.json()).toStrictEqual({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: [{ path: 'url', code: 'not_allowed' }],
      },
    })
  })

  it.each<[string, SafeFetchResult]>([
    ['대상 404', { ok: false, reason: 'upstream', status: 404 }],
    ['시간 초과', { ok: false, reason: 'timeout' }],
    ['HTML 아님', { ok: false, reason: 'unsupported-type' }],
  ])('대상 실패(%s) — 502 UPSTREAM_FAILED, 본문에 대상 정보 없음', async (_name, result) => {
    safeFetchHtml.mockResolvedValue(result)
    const res = await post({ url: URL })
    expect(res.status).toBe(502)
    expect(await res.json()).toStrictEqual({
      error: { code: 'UPSTREAM_FAILED', message: 'Upstream service failed' },
    })
    // 예상된 실패 — warn 한 줄(호스트명·실패 종류)만, unexpected 는 아니다
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.unexpected).not.toHaveBeenCalled()
  })

  it('한도 초과 — 429 RATE_LIMITED + Retry-After 헤더, 외부 요청 없음 (R2)', async () => {
    consume.mockResolvedValue({ allowed: false, retryAfterSeconds: 37 })
    const res = await post({ url: URL })
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('37')
    expect(await res.json()).toStrictEqual({
      error: { code: 'RATE_LIMITED', message: 'Too many requests' },
    })
    expect(consume).toHaveBeenCalledExactlyOnceWith('link-preview:user-0192', {
      max: 20,
      windowSeconds: 60,
    })
    expect(safeFetchHtml).not.toHaveBeenCalled()
  })

  it('잘못된 본문(400)·비로그인(401)은 세지 않는다 (R1)', async () => {
    await post({ url: 'nope' })
    getRequester.mockResolvedValue({ kind: 'anonymous' })
    await post({ url: URL })
    expect(consume).not.toHaveBeenCalled()
  })

  it('예상 못한 예외 — 500 INTERNAL 고정 문구, 원본 메시지는 본문에 없고 기록된다', async () => {
    safeFetchHtml.mockRejectedValue(new Error('socket exploded at 10.0.0.5'))
    const res = await post({ url: URL })
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(JSON.parse(text)).toStrictEqual({
      error: { code: 'INTERNAL', message: 'Internal error' },
    })
    expect(text).not.toContain('socket')
    expect(text).not.toContain('10.0.0.5')
    expect(logger.unexpected).toHaveBeenCalledTimes(1)
    expect(vi.mocked(logger.unexpected).mock.calls[0]?.[1]).toEqual({
      route: '/api/link-previews',
      method: 'POST',
    })
  })
})
