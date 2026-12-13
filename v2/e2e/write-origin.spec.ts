import { expect, test } from '@playwright/test'

// 쓰기 요청 출처 검사(CSRF 방어선) — decisions/error-handling.md E7.
// 운영 빌드 서버에서 createHandler 가 다른 출처의 쓰기 요청을 핸들러(로그인 확인)보다 먼저 403 으로 막는지.
// 판정 표 전체는 단위 테스트(src/server/request-origin.test.ts).
// 대상은 지금 있는 유일한 쓰기 API `POST /api/link-previews` — 로그인 없이 보내므로 통과하면 401 이다.

const ENDPOINT = '/api/link-previews'
const BODY = { url: 'https://shop.example.com/p/1' }
const FORBIDDEN = { error: { code: 'FORBIDDEN', message: 'Forbidden' } }

test.describe('쓰기 요청 출처 검사', () => {
  test('다른 사이트 Origin → 403 FORBIDDEN', async ({ request }) => {
    const response = await request.post(ENDPOINT, {
      data: BODY,
      headers: { Origin: 'https://evil.example' },
    })
    expect(response.status()).toBe(403)
    expect(await response.json()).toStrictEqual(FORBIDDEN)
  })

  test('Sec-Fetch-Site cross-site → 403 FORBIDDEN', async ({ request }) => {
    const response = await request.post(ENDPOINT, {
      data: BODY,
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    })
    expect(response.status()).toBe(403)
    expect(await response.json()).toStrictEqual(FORBIDDEN)
  })

  test('같은 출처 Origin → 검사 통과(비로그인이라 401)', async ({ request, baseURL }) => {
    const response = await request.post(ENDPOINT, {
      data: BODY,
      headers: { Origin: new URL(baseURL ?? 'http://localhost:3002').origin },
    })
    expect(response.status()).toBe(401)
  })

  test('브라우저 페이지에서 보낸 같은 출처 fetch → 검사 통과(비로그인이라 401)', async ({
    page,
  }) => {
    await page.goto('/ko')
    const status = await page.evaluate(async (body) => {
      const response = await fetch('/api/link-previews', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return response.status
    }, BODY)
    expect(status).toBe(401)
  })
})
