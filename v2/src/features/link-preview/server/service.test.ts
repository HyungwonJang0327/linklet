import { describe, expect, it, vi } from 'vitest'

import { ANONYMOUS, type Requester } from '@/features/auth'
import { AppError } from '@/shared/lib/api-error'
import { createMemoryRateLimiter } from '@/shared/lib/rate-limit'
import type { SafeFetchResult } from '@/shared/lib/safe-fetch'
import { HTTP_URL_MAX } from '@/shared/lib/validation'

import {
  FETCH_FAILED_EVENT,
  fetchLinkPreview,
  LINK_PREVIEW_RATE_LIMIT,
  type LinkPreviewDeps,
  rateLimitKeyOf,
  URL_NOT_ALLOWED_CODE,
} from './service'

const USER: Requester = { kind: 'user', userId: 'user-0192', role: 'user' }
const INPUT = { url: 'https://shop.example.com/p/1?ref=mail&token=abc' }

const PRODUCT_HTML = `<!doctype html><html><head>
<title>무선 키보드 K1</title>
<meta property="og:title" content="무선 키보드 K1">
<meta property="og:description" content="조용한 키보드">
<meta property="og:image" content="//cdn.example.com/k1.jpg">
<meta property="og:site_name" content="Example Shop">
<meta property="product:price:amount" content="59,000">
<meta property="product:price:currency" content="KRW">
</head><body></body></html>`

function setup(result: SafeFetchResult) {
  const fetchHtml = vi.fn<NonNullable<LinkPreviewDeps['fetchHtml']>>(async () => result)
  const warn = vi.fn<NonNullable<LinkPreviewDeps['logger']>['warn']>()
  // 테스트마다 새 메모리 카운터 — DB 없이 돈다(R4)
  const rateLimiter = createMemoryRateLimiter()
  const deps = { fetchHtml, logger: { warn }, rateLimiter } satisfies LinkPreviewDeps
  return { fetchHtml, warn, rateLimiter, deps }
}

const ok = (html: string, finalUrl = INPUT.url): SafeFetchResult => ({
  ok: true,
  finalUrl,
  html,
  truncated: false,
})

async function errorOf(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof AppError) return error
    throw error
  }
  throw new Error('expected AppError')
}

describe('fetchLinkPreview — 권한', () => {
  it('비로그인이면 401 — 외부 요청도 로그도 없다', async () => {
    const { deps, fetchHtml, warn } = setup(ok(PRODUCT_HTML))
    const error = await errorOf(fetchLinkPreview(ANONYMOUS, INPUT, deps))
    expect(error.code).toBe('UNAUTHENTICATED')
    expect(fetchHtml).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('관리자도 일반 사용자와 같이 쓴다', async () => {
    const { deps } = setup(ok(PRODUCT_HTML))
    const admin: Requester = { kind: 'user', userId: 'admin-1', role: 'admin' }
    await expect(fetchLinkPreview(admin, INPUT, deps)).resolves.toMatchObject({
      title: '무선 키보드 K1',
    })
  })
})

describe('fetchLinkPreview — 성공', () => {
  it('입력 URL 그대로 요청하고 DTO 일곱 키를 채운다', async () => {
    const { deps, fetchHtml, warn } = setup(ok(PRODUCT_HTML))
    const dto = await fetchLinkPreview(USER, INPUT, deps)
    expect(fetchHtml).toHaveBeenCalledExactlyOnceWith(INPUT.url)
    expect(dto).toEqual({
      url: INPUT.url,
      title: '무선 키보드 K1',
      description: '조용한 키보드',
      imageUrl: 'https://cdn.example.com/k1.jpg',
      siteName: 'Example Shop',
      price: '59000',
      currency: 'KRW',
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('리다이렉트됐으면 최종 주소가 url 이고, 상대 경로·사이트 이름도 최종 주소 기준이다', async () => {
    const html = '<title>상품</title><meta property="og:image" content="/img/a.jpg">'
    const { deps } = setup(ok(html, 'http://m.other-shop.example.net/goods/7'))
    const dto = await fetchLinkPreview(USER, INPUT, deps)
    expect(dto).toMatchObject({
      url: 'http://m.other-shop.example.net/goods/7',
      imageUrl: 'http://m.other-shop.example.net/img/a.jpg',
      siteName: 'm.other-shop.example.net',
    })
  })

  describe('최종 주소 길이 (P13)', () => {
    const FINAL_BASE = 'https://m.other-shop.example.net/goods/7?q='
    const finalUrlOfLength = (length: number) => FINAL_BASE + 'a'.repeat(length - FINAL_BASE.length)
    const html = '<title>상품</title><meta property="og:image" content="/img/a.jpg">'

    it('정확히 HTTP_URL_MAX 면 최종 주소 그대로', async () => {
      const finalUrl = finalUrlOfLength(HTTP_URL_MAX)
      const { deps } = setup(ok(html, finalUrl))
      await expect(fetchLinkPreview(USER, INPUT, deps)).resolves.toMatchObject({ url: finalUrl })
    })

    it('넘으면 url 은 입력 주소 — 이미지·사이트명은 여전히 최종 주소 기준', async () => {
      const { deps } = setup(ok(html, finalUrlOfLength(HTTP_URL_MAX + 1)))
      await expect(fetchLinkPreview(USER, INPUT, deps)).resolves.toMatchObject({
        url: INPUT.url,
        title: '상품',
        imageUrl: 'https://m.other-shop.example.net/img/a.jpg',
        siteName: 'm.other-shop.example.net',
      })
    })
  })

  it('아무것도 못 찾아도 실패가 아니다 — 못 찾은 값은 null, 키는 전부 있다 (P8)', async () => {
    const { deps, fetchHtml } = setup(ok('<html><body><p>준비 중</p></body></html>'))
    const dto = await fetchLinkPreview(USER, INPUT, deps)
    expect(dto).toEqual({
      url: INPUT.url,
      title: null,
      description: null,
      imageUrl: null,
      siteName: 'shop.example.com',
      price: null,
      currency: null,
    })
    // 기존 앱은 빈 결과면 같은 주소를 3번 요청했다 — 한 번만
    expect(fetchHtml).toHaveBeenCalledTimes(1)
  })

  it('가격은 읽었지만 통화를 못 정하면 currency 만 null (P2)', async () => {
    const { deps } = setup(ok('<title>x</title><div class="price">29,900</div>'))
    await expect(fetchLinkPreview(USER, INPUT, deps)).resolves.toMatchObject({
      price: '29900',
      currency: null,
    })
  })

  it('빈 HTML', async () => {
    const { deps } = setup(ok(''))
    await expect(fetchLinkPreview(USER, INPUT, deps)).resolves.toMatchObject({
      title: null,
      siteName: 'shop.example.com',
    })
  })
})

describe('fetchLinkPreview — 실패 매핑', () => {
  it('차단된 주소 → 400 VALIDATION_FAILED, details 는 url·not_allowed 뿐', async () => {
    const { deps } = setup({ ok: false, reason: 'blocked', rule: 'ip-literal', hop: 0 })
    const error = await errorOf(fetchLinkPreview(USER, INPUT, deps))
    expect(error.code).toBe('VALIDATION_FAILED')
    expect(error.status).toBe(400)
    expect(error.details).toEqual([{ path: 'url', code: URL_NOT_ALLOWED_CODE }])
    // 고정 문구 — 주소·차단 이유가 섞이지 않는다
    expect(error.message).toBe('Validation failed')
  })

  it.each<[string, SafeFetchResult]>([
    ['대상 4xx', { ok: false, reason: 'upstream', status: 404 }],
    ['대상 5xx', { ok: false, reason: 'upstream', status: 503 }],
    ['접속 실패(상태 없음)', { ok: false, reason: 'upstream' }],
    ['시간 초과', { ok: false, reason: 'timeout' }],
    ['HTML 아님', { ok: false, reason: 'unsupported-type' }],
    ['리다이렉트 초과', { ok: false, reason: 'redirect-limit' }],
    ['크기 초과(예약)', { ok: false, reason: 'too-large' }],
  ])('%s → 502 UPSTREAM_FAILED, details 없음', async (_name, result) => {
    const { deps } = setup(result)
    const error = await errorOf(fetchLinkPreview(USER, INPUT, deps))
    expect(error.code).toBe('UPSTREAM_FAILED')
    expect(error.status).toBe(502)
    expect(error.details).toBeUndefined()
    expect(error.message).toBe('Upstream service failed')
  })

  it('예상 못한 예외는 AppError 로 바꾸지 않고 그대로 올린다 — 응답 헬퍼가 500 으로 바꾸고 기록한다', async () => {
    const boom = new Error('boom')
    const deps: LinkPreviewDeps = {
      fetchHtml: async () => {
        throw boom
      },
      logger: { warn: vi.fn() },
      rateLimiter: createMemoryRateLimiter(),
    }
    await expect(fetchLinkPreview(USER, INPUT, deps)).rejects.toBe(boom)
  })
})

describe('fetchLinkPreview — 실패 로그 (L1)', () => {
  it('호스트명·실패 종류·대상 상태만 남긴다', async () => {
    const { deps, warn } = setup({ ok: false, reason: 'upstream', status: 503 })
    await errorOf(fetchLinkPreview(USER, INPUT, deps))
    expect(warn).toHaveBeenCalledExactlyOnceWith(FETCH_FAILED_EVENT, {
      host: 'shop.example.com',
      code: 'upstream',
      status: 503,
    })
  })

  it('차단된 주소도 예외 없이 같은 형태로 남기고, 걸린 규칙·hop 을 붙인다 (L3·L6)', async () => {
    const { deps, warn } = setup({ ok: false, reason: 'blocked', rule: 'ip-literal', hop: 0 })
    await errorOf(fetchLinkPreview(USER, { url: 'http://10.0.0.5:8080/admin?x=1' }, deps))
    expect(warn).toHaveBeenCalledExactlyOnceWith(FETCH_FAILED_EVENT, {
      host: '10.0.0.5',
      code: 'blocked',
      rule: 'ip-literal',
      hop: 0,
    })
  })

  it('리다이렉트 대상에서 막혀도 host 는 입력 주소의 호스트명, 규칙·hop 은 막힌 곳 (L1·L6)', async () => {
    const { deps, warn } = setup({ ok: false, reason: 'blocked', rule: 'port', hop: 2 })
    await errorOf(fetchLinkPreview(USER, INPUT, deps))
    expect(warn).toHaveBeenCalledExactlyOnceWith(FETCH_FAILED_EVENT, {
      host: 'shop.example.com',
      code: 'blocked',
      rule: 'port',
      hop: 2,
    })
  })

  it('규칙 종류는 응답 에러에 들어가지 않는다 (S10·L6)', async () => {
    const { deps } = setup({ ok: false, reason: 'blocked', rule: 'resolved-ip', hop: 1 })
    const error = await errorOf(fetchLinkPreview(USER, INPUT, deps))
    expect(error.details).toEqual([{ path: 'url', code: URL_NOT_ALLOWED_CODE }])
    const exposed = JSON.stringify({ message: error.message, details: error.details })
    expect(exposed).not.toContain('resolved-ip')
    expect(exposed).not.toContain('hop')
  })

  it('사용자 ID·경로·쿼리·포트·userinfo 는 로그 인자 어디에도 없다', async () => {
    const { deps, warn } = setup({ ok: false, reason: 'timeout' })
    const url = 'https://buyer:pw123@shop.example.com:8443/orders/9912?token=abc#frag'
    await errorOf(fetchLinkPreview(USER, { url }, deps))
    const logged = JSON.stringify(warn.mock.calls)
    expect(logged).toContain('shop.example.com')
    for (const secret of [
      'user-0192',
      'orders',
      '9912',
      'token',
      'abc',
      '8443',
      'buyer',
      'pw123',
    ]) {
      expect(logged).not.toContain(secret)
    }
  })
})

describe('fetchLinkPreview — 요청 빈도 제한 (R1·R2)', () => {
  const { max, windowSeconds } = LINK_PREVIEW_RATE_LIMIT
  const OTHER: Requester = { kind: 'user', userId: 'user-0777', role: 'user' }

  it('규칙은 사용자당 60 초 20 회', () => {
    expect(LINK_PREVIEW_RATE_LIMIT).toEqual({ max: 20, windowSeconds: 60 })
    expect(rateLimitKeyOf('user-0192')).toBe('link-preview:user-0192')
  })

  it('한도까지는 통과하고, 넘으면 429 RATE_LIMITED + 남은 초 — 외부 요청은 하지 않는다', async () => {
    const { deps, fetchHtml } = setup(ok(PRODUCT_HTML))
    for (let i = 0; i < max; i++) await fetchLinkPreview(USER, INPUT, deps)
    expect(fetchHtml).toHaveBeenCalledTimes(max)

    const error = await errorOf(fetchLinkPreview(USER, INPUT, deps))
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.status).toBe(429)
    expect(error.details).toBeUndefined()
    expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(1)
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(windowSeconds)
    expect(fetchHtml).toHaveBeenCalledTimes(max)
  })

  it('사용자마다 따로 센다', async () => {
    const { deps } = setup(ok(PRODUCT_HTML))
    for (let i = 0; i < max; i++) await fetchLinkPreview(USER, INPUT, deps)
    await expect(fetchLinkPreview(OTHER, INPUT, deps)).resolves.toMatchObject({
      title: '무선 키보드 K1',
    })
  })

  it.each<[string, SafeFetchResult]>([
    ['차단된 주소', { ok: false, reason: 'blocked', rule: 'ip-literal', hop: 0 }],
    ['대상 실패', { ok: false, reason: 'upstream', status: 500 }],
  ])('%s 로 끝난 요청도 1회로 센다 — 내부망 탐색 시도를 세기 위해', async (_name, result) => {
    const { deps } = setup(result)
    for (let i = 0; i < max; i++) await errorOf(fetchLinkPreview(USER, INPUT, deps))
    const error = await errorOf(fetchLinkPreview(USER, INPUT, deps))
    expect(error.code).toBe('RATE_LIMITED')
  })

  it('비로그인 요청은 세지 않는다', async () => {
    const { deps, rateLimiter } = setup(ok(PRODUCT_HTML))
    const consume = vi.spyOn(rateLimiter, 'consume')
    for (let i = 0; i < max + 5; i++) await errorOf(fetchLinkPreview(ANONYMOUS, INPUT, deps))
    expect(consume).not.toHaveBeenCalled()
  })

  it('창이 지나면 다시 통과한다', async () => {
    let now = 1_000_000
    const base = setup(ok(PRODUCT_HTML))
    const deps = { ...base.deps, rateLimiter: createMemoryRateLimiter(() => now) }
    for (let i = 0; i < max; i++) await fetchLinkPreview(USER, INPUT, deps)
    expect((await errorOf(fetchLinkPreview(USER, INPUT, deps))).retryAfterSeconds).toBe(60)

    now += windowSeconds * 1000
    await expect(fetchLinkPreview(USER, INPUT, deps)).resolves.toBeDefined()
  })

  it('한도 초과는 로그를 남기지 않는다 — 예상된 실패, 사용자 식별자도 없다', async () => {
    const { deps, warn } = setup(ok(PRODUCT_HTML))
    for (let i = 0; i < max; i++) await fetchLinkPreview(USER, INPUT, deps)
    await errorOf(fetchLinkPreview(USER, INPUT, deps))
    expect(warn).not.toHaveBeenCalled()
  })
})
