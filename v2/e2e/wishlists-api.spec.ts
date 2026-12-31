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

test.describe('위시리스트 하나', () => {
  const TITLE = 'E2E 생성·수정·삭제'

  test('만들기 201 → 조회 → 아이템 추가·순서 변경·받음 표시·삭제·일괄 삭제 → 수정 → 삭제 204 → 404', async ({
    context,
  }) => {
    await signInAs(context, 'user')
    const api = context.request

    // 앞선 실행이 중간에 실패해 남긴 것을 치운다 — 테스트 DB 는 비우지 않아(T13) 쌓이면 20개 상한에 걸린다
    const { data: existing } = await (await api.get('/api/wishlists')).json()
    for (const row of existing as { id: string; title: string }[]) {
      if (row.title.startsWith(TITLE)) await api.delete(`/api/wishlists/${row.id}`)
    }

    const created = await api.post('/api/wishlists', {
      data: { title: TITLE, item: { title: '컵', productUrl: 'https://shop.example.com/p/1' } },
    })
    expect(created.status()).toBe(201)
    const path = created.headers()['location'] ?? ''
    expect(path).toMatch(/^\/api\/wishlists\/[0-9a-f-]{36}$/)

    const read = await api.get(path)
    expect(read.status()).toBe(200)
    expect(await read.json()).toStrictEqual(await created.json())

    const added = await api.post(`${path}/items`, {
      data: { title: '접시', productUrl: 'https://shop.example.com/p/2' },
    })
    expect(added.status()).toBe(201)
    const { data: withItem } = await (await api.get(path)).json()
    expect(withItem.items.map((item: { title: string }) => item.title)).toEqual(['접시', '컵'])

    const reversed = withItem.items.map((item: { id: string }) => item.id).reverse()
    const reordered = await api.put(`${path}/items/order`, { data: { itemIds: reversed } })
    expect(reordered.status()).toBe(204)
    const { data: afterReorder } = await (await api.get(path)).json()
    expect(afterReorder.items.map((item: { id: string }) => item.id)).toEqual(reversed)

    const itemPath = added.headers()['location'] ?? ''
    const received = await api.patch(itemPath, { data: { isReceived: true } })
    expect(received.status()).toBe(200)
    expect((await received.json()).data).toMatchObject({ title: '접시', isReceived: true })
    expect((await api.delete(itemPath)).status()).toBe(204)

    // 방금 지운 아이템이 섞이면 전부 거부(W16), 남은 것만 고르면 삭제
    const cupId = withItem.items[1].id
    const deletions = `${path}/item-deletions`
    const mixed = await api.post(deletions, { data: { itemIds: [cupId, withItem.items[0].id] } })
    expect(mixed.status()).toBe(409)
    expect((await api.post(deletions, { data: { itemIds: [cupId] } })).status()).toBe(204)
    expect((await (await api.get(path)).json()).data.items).toEqual([])

    const updated = await api.patch(path, { data: { title: `${TITLE} 2`, isPublic: false } })
    expect(updated.status()).toBe(200)
    expect((await updated.json()).data).toMatchObject({ title: `${TITLE} 2`, isPublic: false })

    expect((await api.delete(path)).status()).toBe(204)
    expect((await api.get(path)).status()).toBe(404)
  })
})
