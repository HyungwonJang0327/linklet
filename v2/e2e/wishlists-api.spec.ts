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

// 201 은 여기서 보지 않는다 — 테스트 DB 를 비우지 않아(T13) 돌릴 때마다 위시리스트가 쌓이고 20개 상한에 걸린다.
// 삭제 API(F17)가 생기면 만들고 지우는 흐름으로 추가한다. 지금은 통합 테스트(route.integration.test.ts)가 맡는다.
test.describe('POST /api/wishlists', () => {
  test('비로그인 — 401 UNAUTHENTICATED', async ({ request }) => {
    const response = await request.post('/api/wishlists', { data: { title: '생일' } })
    expect(response.status()).toBe(401)
    expect((await response.json()).error.code).toBe('UNAUTHENTICATED')
  })

  test('로그인 + 내부 주소 이미지 — 400 not_allowed', async ({ context }) => {
    await signInAs(context, 'user')
    const response = await context.request.post('/api/wishlists', {
      data: {
        title: '생일',
        item: {
          title: '컵',
          productUrl: 'https://shop.example.com/',
          imageUrl: 'http://127.0.0.1/a.png',
        },
      },
    })
    expect(response.status()).toBe(400)
    expect((await response.json()).error.details).toEqual([
      { path: 'item.imageUrl', code: 'not_allowed' },
    ])
  })
})
