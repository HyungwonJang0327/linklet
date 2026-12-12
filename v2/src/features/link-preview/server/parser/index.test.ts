import { describe, expect, it } from 'vitest'

import { parseLinkPreview } from './index'

// fixture 가 다루지 않는 갈래만 여기서 본다. 사이트별 추출 결과는 parser.fixtures.test.ts.

const URL = 'https://shop.example.com/p/1'
const page = (head: string) => `<!doctype html><html><head>${head}</head><body></body></html>`

describe('parseLinkPreview — siteName (P7)', () => {
  it('og:site_name 의 연속 공백·NBSP 를 정리한다', () => {
    const html = page('<meta property="og:site_name" content="  Example  Shop&nbsp;US ">')
    expect(parseLinkPreview(html, URL).siteName).toBe('Example Shop US')
  })

  it('og:site_name 이 없으면 application-name', () => {
    const html = page('<meta name="application-name" content="Example App">')
    expect(parseLinkPreview(html, URL).siteName).toBe('Example App')
  })

  it('twitter:site(계정 핸들)는 쓰지 않고 호스트명으로 떨어진다', () => {
    const html = page('<meta name="twitter:site" content="@exampleshop">')
    expect(parseLinkPreview(html, URL).siteName).toBe('shop.example.com')
  })

  it('메타 값이 공백뿐이면 다음 후보로 넘어간다', () => {
    const html = page(
      '<meta property="og:site_name" content=" &nbsp; "><meta name="application-name" content="Example App">',
    )
    expect(parseLinkPreview(html, URL).siteName).toBe('Example App')
  })

  it('아무 메타도 없으면 호스트명', () => {
    expect(parseLinkPreview(page(''), URL).siteName).toBe('shop.example.com')
  })
})

describe('parseLinkPreview — microdata content 속성 (P5)', () => {
  const body = (inner: string) => `<!doctype html><html><head></head><body>${inner}</body></html>`

  it('itemprop 요소는 content 속성을 텍스트보다 먼저 읽는다', () => {
    const result = parseLinkPreview(
      body(
        '<meta itemprop="name" content="속성 이름">' +
          '<meta itemprop="description" content="속성 설명">' +
          '<meta itemprop="price" content="12000">',
      ),
      URL,
    )
    expect(result).toMatchObject({ title: '속성 이름', description: '속성 설명', price: '12000' })
  })

  it('content 가 없으면 텍스트를 읽는다', () => {
    const result = parseLinkPreview(
      body(
        '<h2 itemprop="name"> 텍스트 이름 </h2>' +
          '<p itemprop="description">텍스트\n 설명</p>' +
          '<span itemprop="price">₩45,000</span>',
      ),
      URL,
    )
    expect(result).toMatchObject({
      title: '텍스트 이름',
      description: '텍스트 설명',
      price: '₩45,000',
    })
  })

  it('content 가 빈 값이면 텍스트로 넘어간다', () => {
    const result = parseLinkPreview(body('<span itemprop="price" content="">9,900원</span>'), URL)
    expect(result.price).toBe('9,900')
  })

  it('itemprop price 가 data-price 속성보다 우선한다', () => {
    const result = parseLinkPreview(
      body('<meta itemprop="price" content="12000"><button data-price="99999"></button>'),
      URL,
    )
    expect(result.price).toBe('12000')
  })

  it('lowPrice·highPrice 도 content 를 읽는다', () => {
    const result = parseLinkPreview(
      body('<meta itemprop="lowPrice" content="5000"><meta itemprop="highPrice" content="8000">'),
      URL,
    )
    expect(result.price).toBe('5000')
  })

  it('숫자가 없는 content 는 가격으로 쓰지 않는다', () => {
    const result = parseLinkPreview(body('<meta itemprop="price" content="문의">'), URL)
    expect(result.price).toBeUndefined()
  })
})

describe('parseLinkPreview — 가격 범위는 첫 값 (P3)', () => {
  const body = (inner: string) => `<!doctype html><html><head></head><body>${inner}</body></html>`

  it.each([
    ['물결', '₩45,000 ~ ₩52,000', '₩45,000'],
    ['하이픈', '$19.99 - $29.99', '$19.99'],
    ['부터', '12,000원부터', '12,000'],
  ])('본문 텍스트 범위 — %s', (_name, text, expected) => {
    expect(parseLinkPreview(body(`<div class="price">${text}</div>`), URL).price).toBe(expected)
  })
})
