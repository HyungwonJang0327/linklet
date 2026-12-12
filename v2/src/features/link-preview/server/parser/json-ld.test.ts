import { describe, expect, it } from 'vitest'

import { extractPriceFromJsonLd } from './json-ld'

// 입력은 JSON.parse 결과. 사이트별 조합은 parser.fixtures.test.ts, 여기서는 구조 갈래만.

const product = (offers: unknown) => ({ '@type': 'Product', name: 'x', offers })
const offer = (price: unknown, priceCurrency?: string) => ({
  '@type': 'Offer',
  price,
  priceCurrency,
})

describe('extractPriceFromJsonLd — 기본 구조', () => {
  it('Product.offers 의 가격·통화', () => {
    expect(extractPriceFromJsonLd(product(offer(129000, 'KRW')))).toBe('KRW 129000')
  })

  it('offers 가 배열이면 첫 Offer', () => {
    expect(extractPriceFromJsonLd(product([offer('10.00', 'USD'), offer('20.00', 'USD')]))).toBe(
      'USD 10.00',
    )
  })

  it('통화가 없으면 가격만', () => {
    expect(extractPriceFromJsonLd(product(offer('59000')))).toBe('59000')
  })

  it('루트가 Offer', () => {
    expect(extractPriceFromJsonLd(offer(5, 'EUR'))).toBe('EUR 5')
  })

  it('루트 배열을 순서대로 본다', () => {
    expect(extractPriceFromJsonLd([{ '@type': 'Organization' }, product(offer(1, 'KRW'))])).toBe(
      'KRW 1',
    )
  })

  it.each([
    ['null', null],
    ['문자열', 'Product'],
    ['숫자', 42],
    ['빈 객체', {}],
    ['가격 없는 Product', { '@type': 'Product' }],
    ['다른 타입', { '@type': 'WebSite', offers: offer(1, 'KRW') }],
  ])('%s → undefined', (_name, input) => {
    expect(extractPriceFromJsonLd(input)).toBeUndefined()
  })
})

describe('extractPriceFromJsonLd — @graph (P4)', () => {
  it('@graph 안의 Product 를 찾는다', () => {
    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', name: 'Shop' },
        { '@type': 'BreadcrumbList' },
        product(offer('24.99', 'EUR')),
      ],
    }
    expect(extractPriceFromJsonLd(jsonLd)).toBe('EUR 24.99')
  })

  it('@graph 안의 Offer 도 찾는다', () => {
    expect(extractPriceFromJsonLd({ '@graph': [offer(7, 'USD')] })).toBe('USD 7')
  })

  it('루트 배열 안의 @graph', () => {
    expect(
      extractPriceFromJsonLd([
        { '@type': 'Organization' },
        { '@graph': [product(offer(3, 'KRW'))] },
      ]),
    ).toBe('KRW 3')
  })

  it('@graph 에 가격이 없으면 같은 객체의 나머지를 계속 본다', () => {
    const jsonLd = { '@graph': [{ '@type': 'WebSite' }], ...product(offer(9, 'KRW')) }
    expect(extractPriceFromJsonLd(jsonLd)).toBe('KRW 9')
  })

  it.each([
    ['빈 배열', { '@graph': [] }],
    ['배열이 아님', { '@graph': { '@type': 'Product' } }],
    ['가격 없는 노드만', { '@graph': [{ '@type': 'WebSite' }, { '@type': 'Product' }] }],
  ])('%s → undefined', (_name, input) => {
    expect(extractPriceFromJsonLd(input)).toBeUndefined()
  })
})
