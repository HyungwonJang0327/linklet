import { expect, test } from '@playwright/test'

import { signInAs } from './helpers/session'

// /api/wishlists — 운영 빌드에서 실제 세션 쿠키·실제 DB 로 도는 경로(F13). 정렬·DTO·권한의 세부는 통합 테스트가 맡는다.

test.describe('GET /api/wishlists', () => {
  test('비로그인 — 401 UNAUTHENTICATED', async ({ request }) => {
    const response = await request.get('/api/wishlists')
    expect(response.status()).toBe(401)
    expect((await response.json()).error.code).toBe('UNAUTHENTICATED')
  })

  test('로그인(세션 주입) — 200 목록 봉투', async ({ context }) => {
    await signInAs(context, 'user')
    const response = await context.request.get('/api/wishlists')
    expect(response.status()).toBe(200)
    expect(await response.json()).toStrictEqual({ data: expect.any(Array), nextCursor: null })
  })
})
