import { expect, test } from '@playwright/test'

import { signInAs } from './helpers/session'

// POST /api/link-previews — 운영 빌드에서 실제 세션 쿠키·실제 DB 로 도는 경로(F11·F12·F18, tester-todo Phase 3).
// 라우트 단위 테스트(src/app/api/link-previews/route.test.ts)는 세션 조회·빈도 제한 카운터·외부 요청을 바꿔 끼운다 —
// 여기서는 아무것도 바꾸지 않는다.
//
// 200(미리보기 성공) 경로는 E2E 로 보지 않는다: 서버가 받아 올 수 있는 페이지는 E2E 에 로컬 주소뿐인데
// safe-fetch 가 막고(localhost·127.0.0.1·80/443 밖 포트 — decisions/link-preview.md S1·S2) 테스트용 예외는 두지 않는다(S9).
// 200 은 fetch·DNS 를 주입한 단위·통합 테스트가 맡는다(사용자 결정 2026-12-13).
//
// 빈도 제한(R1 — 사용자당 60초 20회)은 차단된 요청도 1회로 센다. 이 파일은 로그인 요청을 1회 보낸다.
// 테스트 DB 의 request_rate_limits 행은 E2E 앞에서 지우지 않으므로(T13 — 통합 테스트만 TRUNCATE) 1분 안에 20번 넘게 연달아 돌리면 429 가 날 수 있다.

const ENDPOINT = '/api/link-previews'
/** E2E 서버 자신 — 로컬 이름 + 80/443 밖 포트라 safe-fetch 가 요청 전에 막는다 */
const LOCAL_URL = 'http://localhost:3002/ko'

test.describe('POST /api/link-previews', () => {
  test('비로그인 — 401 UNAUTHENTICATED', async ({ request }) => {
    const response = await request.post(ENDPOINT, { data: { url: 'https://shop.example.com/p/1' } })
    expect(response.status()).toBe(401)
    expect(await response.json()).toStrictEqual({
      error: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
    })
  })

  test('로그인(세션 주입) + 로컬 주소 — 400 not_allowed, 차단 이유는 응답에 없다', async ({
    context,
  }) => {
    await signInAs(context, 'user')
    // context.request 는 컨텍스트 쿠키(세션)를 같이 보낸다 — request fixture 는 공유하지 않는다(helpers/session.ts)
    const response = await context.request.post(ENDPOINT, { data: { url: LOCAL_URL } })
    // 401 이 아니면 세션이 통했다. 400 까지 왔으면 빈도 제한 카운트(Postgres)도 성공했다 — 실패하면 500 이다
    expect(response.status()).toBe(400)
    expect(await response.json()).toStrictEqual({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: [{ path: 'url', code: 'not_allowed' }],
      },
    })
  })

  test('형식 오류 — 400 invalid_format (본문 검증이 로그인 확인보다 먼저)', async ({ request }) => {
    const response = await request.post(ENDPOINT, { data: { url: 'not a url' } })
    expect(response.status()).toBe(400)
    expect(await response.json()).toStrictEqual({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: [{ path: 'url', code: 'invalid_format' }],
      },
    })
  })
})
