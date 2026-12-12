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
    expect(extractPriceFromJsonLd(product(offer(129000, 'KRW')))).toEqual({
      price: '129000',
      currency: 'KRW',
    })
  })

  it('offers 가 배열이면 첫 Offer', () => {
    expect(extractPriceFromJsonLd(product([offer('10.00', 'USD'), offer('20.00', 'USD')]))).toEqual(
      { price: '10.00', currency: 'USD' },
    )
  })

  it('통화가 없으면 가격만', () => {
    expect(extractPriceFromJsonLd(product(offer('59000')))).toEqual({
      price: '59000',
      currency: null,
    })
  })

  it('루트가 Offer', () => {
    expect(extractPriceFromJsonLd(offer(5, 'EUR'))).toEqual({ price: '5', currency: 'EUR' })
  })

  it('루트 배열을 순서대로 본다', () => {
    expect(extractPriceFromJsonLd([{ '@type': 'Organization' }, product(offer(1, 'KRW'))])).toEqual(
      { price: '1', currency: 'KRW' },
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
    expect(extractPriceFromJsonLd(jsonLd)).toEqual({ price: '24.99', currency: 'EUR' })
  })

  it('@graph 안의 Offer 도 찾는다', () => {
    expect(extractPriceFromJsonLd({ '@graph': [offer(7, 'USD')] })).toEqual({
      price: '7',
      currency: 'USD',
    })
  })

  it('루트 배열 안의 @graph', () => {
    expect(
      extractPriceFromJsonLd([
        { '@type': 'Organization' },
        { '@graph': [product(offer(3, 'KRW'))] },
      ]),
    ).toEqual({ price: '3', currency: 'KRW' })
  })

  it('@graph 에 가격이 없으면 같은 객체의 나머지를 계속 본다', () => {
    const jsonLd = { '@graph': [{ '@type': 'WebSite' }], ...product(offer(9, 'KRW')) }
    expect(extractPriceFromJsonLd(jsonLd)).toEqual({ price: '9', currency: 'KRW' })
  })

  it.each([
    ['빈 배열', { '@graph': [] }],
    ['배열이 아님', { '@graph': { '@type': 'Product' } }],
    ['가격 없는 노드만', { '@graph': [{ '@type': 'WebSite' }, { '@type': 'Product' }] }],
  ])('%s → undefined', (_name, input) => {
    expect(extractPriceFromJsonLd(input)).toBeUndefined()
  })
})

describe('extractPriceFromJsonLd — 가격 범위는 최저가 (P3)', () => {
  const aggregate = (fields: Record<string, unknown>) => ({ '@type': 'AggregateOffer', ...fields })

  it('Product.offers 가 AggregateOffer 면 lowPrice', () => {
    const jsonLd = product(
      aggregate({ lowPrice: '45000', highPrice: '52000', priceCurrency: 'KRW' }),
    )
    expect(extractPriceFromJsonLd(jsonLd)).toEqual({ price: '45000', currency: 'KRW' })
  })

  it('숫자 lowPrice · 통화 없음', () => {
    expect(extractPriceFromJsonLd(product(aggregate({ lowPrice: 19.9, highPrice: 29.9 })))).toEqual(
      { price: '19.9', currency: null },
    )
  })

  it('루트가 AggregateOffer', () => {
    expect(extractPriceFromJsonLd(aggregate({ lowPrice: 10, priceCurrency: 'USD' }))).toEqual({
      price: '10',
      currency: 'USD',
    })
  })

  it('@graph 안의 AggregateOffer', () => {
    const jsonLd = { '@graph': [product(aggregate({ lowPrice: '5.00', priceCurrency: 'EUR' }))] }
    expect(extractPriceFromJsonLd(jsonLd)).toEqual({ price: '5.00', currency: 'EUR' })
  })

  it('price 와 lowPrice 가 같이 있으면 price', () => {
    const jsonLd = product({ '@type': 'Offer', price: '100', lowPrice: '80', priceCurrency: 'KRW' })
    expect(extractPriceFromJsonLd(jsonLd)).toEqual({ price: '100', currency: 'KRW' })
  })

  it('highPrice 만 있으면 가격으로 쓰지 않는다', () => {
    expect(extractPriceFromJsonLd(product(aggregate({ highPrice: '52000' })))).toBeUndefined()
  })
})
