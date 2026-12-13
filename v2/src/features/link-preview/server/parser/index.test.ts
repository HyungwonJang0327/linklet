import { describe, expect, it } from 'vitest'

import { LINK_PREVIEW_TEXT_MAX } from '../../schema'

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
      price: '45000',
      currency: 'KRW',
    })
  })

  it('content 가 빈 값이면 텍스트로 넘어간다', () => {
    const result = parseLinkPreview(body('<span itemprop="price" content="">9,900원</span>'), URL)
    expect(result).toMatchObject({ price: '9900', currency: 'KRW' })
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
    ['물결', '₩45,000 ~ ₩52,000', '45000', 'KRW'],
    ['하이픈', '$19.99 - $29.99', '19.99', 'USD'],
    ['부터', '12,000원부터', '12000', 'KRW'],
  ])('본문 텍스트 범위 — %s', (_name, text, price, currency) => {
    const result = parseLinkPreview(body(`<div class="price">${text}</div>`), URL)
    expect(result).toMatchObject({ price, currency })
  })
})

describe('parseLinkPreview — 가격은 숫자와 통화로 (P1·P2)', () => {
  const html = (head: string, inner = '') =>
    `<!doctype html><html><head>${head}</head><body>${inner}</body></html>`
  const jsonLd = (value: unknown) =>
    `<script type="application/ld+json">${JSON.stringify(value)}</script>`
  const priceOf = (source: string) => {
    const { price, currency } = parseLinkPreview(source, URL)
    return { price, currency }
  }

  it('JSON-LD — 숫자 금액과 통화 코드', () => {
    const offers = { '@type': 'Offer', price: 129000, priceCurrency: 'KRW' }
    expect(priceOf(html(jsonLd({ '@type': 'Product', offers })))).toEqual({
      price: '129000',
      currency: 'KRW',
    })
  })

  it('메타 태그 — 금액·통화가 따로 온다', () => {
    const head =
      '<meta property="product:price:amount" content="1,299.50">' +
      '<meta property="product:price:currency" content="usd">'
    expect(priceOf(html(head))).toEqual({ price: '1299.50', currency: 'USD' })
  })

  it('메타 태그 — 통화가 없으면 currency 는 없다', () => {
    expect(priceOf(html('<meta name="price" content="59000">'))).toEqual({
      price: '59000',
      currency: undefined,
    })
  })

  it.each([
    ['원', '29,900<span>원</span>', '29900', 'KRW'],
    ['유럽식 소수', '€ 19,99', '19.99', 'EUR'],
    ['달러', '$ 1,299.50', '1299.50', 'USD'],
    ['엔', '¥3,980', '3980', 'JPY'],
  ])('셀렉터 — %s', (_name, inner, price, currency) => {
    expect(priceOf(html('', `<div class="price">${inner}</div>`))).toEqual({ price, currency })
  })

  it('셀렉터 — 통화 표기가 없으면 숫자만', () => {
    expect(priceOf(html('', '<div class="price">29,900</div>'))).toEqual({
      price: '29900',
      currency: undefined,
    })
  })

  it('data-price 속성', () => {
    expect(priceOf(html('', '<button data-price="12,000"></button>'))).toEqual({
      price: '12000',
      currency: undefined,
    })
  })

  it('숫자로 읽을 수 없는 후보는 건너뛰고 다음 후보를 본다', () => {
    const offers = { '@type': 'Offer', price: '문의', priceCurrency: 'KRW' }
    const head =
      jsonLd({ '@type': 'Product', offers }) +
      '<meta property="product:price:amount" content="가격 문의">'
    const inner = '<div class="price">1.2.3</div><div class="sale-price">8,000원</div>'
    expect(priceOf(html(head, inner))).toEqual({ price: '8000', currency: 'KRW' })
  })

  it('가격을 못 찾으면 price·currency 키 자체가 없다', () => {
    const result = parseLinkPreview(html('', '<p>가격 문의</p>'), URL)
    expect(result).not.toHaveProperty('price')
    expect(result).not.toHaveProperty('currency')
  })
})

describe('parseLinkPreview — microdata 통화 (P12)', () => {
  const body = (inner: string) => `<!doctype html><html><head></head><body>${inner}</body></html>`
  const priceOf = (inner: string) => {
    const { price, currency } = parseLinkPreview(body(inner), URL)
    return { price, currency }
  }
  const offer = (inner: string) =>
    `<div itemprop="offers" itemscope itemtype="https://schema.org/Offer">${inner}</div>`

  it('priceCurrency 의 content 를 읽는다', () => {
    const html = offer(
      '<meta itemprop="price" content="12000"><meta itemprop="priceCurrency" content="KRW">',
    )
    expect(priceOf(html)).toEqual({ price: '12000', currency: 'KRW' })
  })

  it('content 가 없으면 텍스트, 소문자 코드도 받는다', () => {
    const html = offer(
      '<span itemprop="price">24.99</span> <span itemprop="priceCurrency">eur</span>',
    )
    expect(priceOf(html)).toEqual({ price: '24.99', currency: 'EUR' })
  })

  it('priceCurrency 가 가격 텍스트의 기호보다 우선한다', () => {
    const html = offer(
      '<span itemprop="price">$45.00</span><meta itemprop="priceCurrency" content="CAD">',
    )
    expect(priceOf(html)).toEqual({ price: '45.00', currency: 'CAD' })
  })

  it('priceCurrency 가 없으면 가격 텍스트의 기호를 쓴다', () => {
    expect(priceOf(offer('<span itemprop="price">₩45,000</span>'))).toEqual({
      price: '45000',
      currency: 'KRW',
    })
  })

  it('모르는 통화 값이면 currency 는 없다', () => {
    const html = offer(
      '<meta itemprop="price" content="12000"><meta itemprop="priceCurrency" content="won">',
    )
    expect(priceOf(html)).toEqual({ price: '12000', currency: undefined })
  })

  it('같은 Offer 안의 통화를 다른 Offer 의 것보다 먼저 쓴다', () => {
    const html =
      '<div itemscope><meta itemprop="priceCurrency" content="USD"></div>' +
      offer('<meta itemprop="price" content="12000"><meta itemprop="priceCurrency" content="KRW">')
    expect(priceOf(html)).toEqual({ price: '12000', currency: 'KRW' })
  })

  it('itemscope 밖에 따로 있는 통화도 읽는다', () => {
    const html =
      '<meta itemprop="price" content="5000"><meta itemprop="priceCurrency" content="JPY">'
    expect(priceOf(html)).toEqual({ price: '5000', currency: 'JPY' })
  })

  it('itemprop 이 아닌 셀렉터 가격에는 쓰지 않는다', () => {
    const html = '<div class="price">29,900</div><meta itemprop="priceCurrency" content="KRW">'
    expect(priceOf(html)).toEqual({ price: '29900', currency: undefined })
  })
})

describe('parseLinkPreview — 텍스트 길이 상한 (P13)', () => {
  const meta = (property: string, content: string) =>
    `<meta property="${property}" content="${content}">`

  it('2 MB 제목·설명·사이트명도 상한까지만', () => {
    const huge = '가'.repeat(2 * 1024 * 1024)
    const result = parseLinkPreview(
      page(meta('og:title', huge) + meta('og:description', huge) + meta('og:site_name', huge)),
      URL,
    )
    expect(result.title).toBe('가'.repeat(LINK_PREVIEW_TEXT_MAX.title))
    expect(result.description).toBe('가'.repeat(LINK_PREVIEW_TEXT_MAX.description))
    expect(result.siteName).toBe('가'.repeat(LINK_PREVIEW_TEXT_MAX.siteName))
  })

  it('정확히 상한이면 그대로', () => {
    const title = 'a'.repeat(LINK_PREVIEW_TEXT_MAX.title)
    expect(parseLinkPreview(page(meta('og:title', title)), URL).title).toBe(title)
  })

  it('공백 정리 뒤 길이로 잰다', () => {
    // 정리 전에는 상한을 넘지만 연속 공백이 하나로 줄면 상한 안
    const title = `${'a'.repeat(100)}${' '.repeat(500)}${'b'.repeat(99)}`
    expect(parseLinkPreview(page(meta('og:title', title)), URL).title).toBe(
      `${'a'.repeat(100)} ${'b'.repeat(99)}`,
    )
  })

  it('호스트명으로 채운 사이트명도 상한을 받는다', () => {
    const longHost = `https://${'a'.repeat(60)}.${'b'.repeat(60)}.example.com/p`
    const siteName = parseLinkPreview(page(''), longHost).siteName
    expect(siteName).toHaveLength(LINK_PREVIEW_TEXT_MAX.siteName)
  })
})
