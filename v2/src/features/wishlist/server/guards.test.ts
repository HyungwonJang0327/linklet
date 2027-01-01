import { describe, expect, it } from 'vitest'

import { assertItemLinksAllowed } from './guards'

const detailsOf = (...args: Parameters<typeof assertItemLinksAllowed>): unknown => {
  try {
    assertItemLinksAllowed(...args)
    return 'ok'
  } catch (error) {
    return (error as { details?: unknown }).details
  }
}

describe('assertItemLinksAllowed', () => {
  it.each([
    'https://shop.example.com/',
    'https://shop.example.com/@seller/p?mail=a@b.example#@x',
    'https://shop.example.com:8443/p',
    'http://192.168.0.1/',
  ])('상품 링크 %s 통과(W25 — 계정 정보만 막는다)', (productUrl) => {
    expect(detailsOf({ productUrl })).toBe('ok')
  })

  it.each([
    'https://www.coupang.com@evil.example/p',
    'https://user:pw@shop.example.com/',
    'https://:pw@shop.example.com/',
  ])('상품 링크 %s 거부', (productUrl) => {
    expect(detailsOf({ productUrl })).toEqual([{ path: 'productUrl', code: 'not_allowed' }])
  })

  it('둘 다 걸리면 둘 다 알리고, 접두사를 붙인다', () => {
    const item = { productUrl: 'https://a@b.example/', imageUrl: 'http://127.0.0.1/a.png' }
    expect(detailsOf(item, 'item.')).toEqual([
      { path: 'item.productUrl', code: 'not_allowed' },
      { path: 'item.imageUrl', code: 'not_allowed' },
    ])
  })

  it('없거나 비우는 값은 보지 않는다', () => {
    expect(detailsOf({})).toBe('ok')
    expect(detailsOf({ imageUrl: null })).toBe('ok')
  })
})
