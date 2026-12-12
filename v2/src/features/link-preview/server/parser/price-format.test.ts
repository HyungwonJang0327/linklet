import { describe, expect, it } from 'vitest'

import {
  normalizeAmount,
  parsePriceText,
  parseStructuredPrice,
  toCurrencyCode,
} from './price-format'

// decisions/link-preview.md P1·P2 — 형식별 표

describe('normalizeAmount', () => {
  it.each([
    ['정수', '59000', '59000'],
    ['천 단위 쉼표', '29,900', '29900'],
    ['천 단위 쉼표 여러 개', '1,299,000', '1299000'],
    ['영미식 소수', '1,299.50', '1299.50'],
    ['유럽식 소수', '1.299,50', '1299.50'],
    ['유럽식 소수 — 쉼표 하나, 뒤 두 자리', '19,99', '19.99'],
    ['쉼표 뒤 세 자리는 천 단위', '1,999', '1999'],
    ['점 소수 두 자리', '24.99', '24.99'],
    ['점 소수 한 자리', '19.9', '19.9'],
    ['점 소수 — 0 으로 시작', '0.500', '0.500'],
    ['점 세 자리 묶음은 천 단위', '12.000', '12000'],
    ['점 세 자리 묶음 여러 개', '1.299.000', '1299000'],
    ['앞뒤 공백', '  45,000  ', '45000'],
    ['끝에 붙은 구분자', '45,000.', '45000'],
    ['앞의 0', '007', '7'],
    ['0', '0', '0'],
    ['0.00', '0.00', '0.00'],
    ['정수부 12자리', '999,999,999,999', '999999999999'],
  ])('%s: %s → %s', (_name, input, expected) => {
    expect(normalizeAmount(input)).toBe(expected)
  })

  it.each([
    ['빈 문자열', ''],
    ['글자', '문의'],
    ['통화 기호 포함', '₩45,000'],
    ['음수', '-500'],
    ['점이 여러 개인데 묶음이 아님', '1.2.3'],
    ['구분자로 시작', ',500'],
    ['정수부 13자리', '1,000,000,000,000'],
    ['공백이 낀 숫자', '1 299'],
  ])('%s → null', (_name, input) => {
    expect(normalizeAmount(input)).toBeNull()
  })
})

describe('toCurrencyCode', () => {
  it.each([
    ['KRW', 'KRW'],
    ['usd', 'USD'],
    [' eur ', 'EUR'],
    ['₩', 'KRW'],
    ['원', 'KRW'],
    ['€', 'EUR'],
    ['£', 'GBP'],
    ['$', 'USD'],
    ['¥', 'JPY'],
  ])('%s → %s', (input, expected) => {
    expect(toCurrencyCode(input)).toBe(expected)
  })

  it.each(['', 'won', 'XYZ', 'dollars', 'KRWW', '₩₩'])('%j → null', (input) => {
    expect(toCurrencyCode(input)).toBeNull()
  })
})

describe('parsePriceText — 통화', () => {
  it.each([
    ['원 접미사', '29,900원', '29900', 'KRW'],
    ['원 접미사 + 뒤 글자', '12,000원부터', '12000', 'KRW'],
    ['앞에 글자', '판매가 29,900원', '29900', 'KRW'],
    ['₩ 접두', '₩45,000', '45000', 'KRW'],
    ['₩ 접두 + 공백', '₩ 45,000', '45000', 'KRW'],
    ['$ 접두 → USD 가정', '$1,299.50', '1299.50', 'USD'],
    ['$ 접두 + 공백', '$ 1,299.50', '1299.50', 'USD'],
    ['€ 접미', '19,99 €', '19.99', 'EUR'],
    ['€ 접두', '€19,99', '19.99', 'EUR'],
    ['£ 접두', '£5.00', '5.00', 'GBP'],
    ['¥ 접두 → JPY 가정', '¥3,980', '3980', 'JPY'],
    ['코드 접두', 'KRW 59000', '59000', 'KRW'],
    ['코드 접두 — 붙여 씀', 'USD10.00', '10.00', 'USD'],
    ['코드 접미', '59000 KRW', '59000', 'KRW'],
    ['US$ 는 $ 로 읽는다', 'US$ 20', '20', 'USD'],
  ])('%s: %s', (_name, text, price, currency) => {
    expect(parsePriceText(text)).toEqual({ price, currency })
  })

  it.each([
    ['기호 없는 숫자', '12000', '12000'],
    ['쉼표 숫자', '29,900', '29900'],
    ['숫자와 원이 떨어져 있음(다른 요소)', '29,900 (부가세 포함) 원', '29900'],
    ['소문자 코드는 통화로 보지 않는다', 'top 100', '100'],
    ['ISO 에 없는 대문자 세 글자', 'NEW 5000', '5000'],
    ['네 글자 이상 단어의 끝 세 글자', 'SALE 5000', '5000'],
  ])('통화를 못 정하면 숫자만 — %s', (_name, text, price) => {
    expect(parsePriceText(text)).toEqual({ price, currency: null })
  })

  it('숫자 앞 표기가 뒤 표기보다 우선한다', () => {
    expect(parsePriceText('$ 10 EUR')).toEqual({ price: '10', currency: 'USD' })
  })
})

describe('parsePriceText — 첫 값 (P3)', () => {
  it.each([
    ['범위', '₩45,000 ~ ₩52,000', '45000', 'KRW'],
    ['정가 병기(줄바꿈)', '$ 1,299.50\n  $ 1,499.00', '1299.50', 'USD'],
    ['할인율 뒤 가격이 아니라 첫 숫자', '29,900원 (10% 할인)', '29900', 'KRW'],
  ])('%s', (_name, text, price, currency) => {
    expect(parsePriceText(text)).toEqual({ price, currency })
  })
})

describe('parsePriceText — 못 읽으면 둘 다 null', () => {
  it.each(['', '가격 문의', '무료', '₩', 'KRW', '1.2.3 USD'])('%j', (text) => {
    expect(parsePriceText(text)).toEqual({ price: null, currency: null })
  })
})

describe('parseStructuredPrice', () => {
  it.each([
    ['문자열 금액 + 코드', '24.99', 'EUR', '24.99', 'EUR'],
    ['숫자 금액 + 코드', 129000, 'KRW', '129000', 'KRW'],
    ['숫자 금액 소수', 19.9, 'USD', '19.9', 'USD'],
    ['숫자 금액 — 소수 세 자리도 그대로', 1.299, 'KWD', '1.299', 'KWD'],
    ['소문자 코드', '59000', 'krw', '59000', 'KRW'],
    ['기호로 온 통화', '59000', '₩', '59000', 'KRW'],
    ['금액 문자열에 천 단위 쉼표', '1,299.00', 'USD', '1299.00', 'USD'],
    ['금액 문자열에 유럽식 소수', '19,99', 'EUR', '19.99', 'EUR'],
    ['0 원', 0, 'KRW', '0', 'KRW'],
  ])('%s', (_name, amount, currency, price, code) => {
    expect(parseStructuredPrice(amount, currency)).toEqual({ price, currency: code })
  })

  it('통화가 없거나 모르는 값이면 currency 만 null', () => {
    expect(parseStructuredPrice('59000', undefined)).toEqual({ price: '59000', currency: null })
    expect(parseStructuredPrice(59000, null)).toEqual({ price: '59000', currency: null })
    expect(parseStructuredPrice('59000', 'won')).toEqual({ price: '59000', currency: null })
    expect(parseStructuredPrice('59000', 410)).toEqual({ price: '59000', currency: null })
  })

  it('금액 문자열 안의 통화를 읽되, 따로 온 통화가 우선한다', () => {
    expect(parseStructuredPrice('₩45,000', undefined)).toEqual({ price: '45000', currency: 'KRW' })
    expect(parseStructuredPrice('$45', 'CAD')).toEqual({ price: '45', currency: 'CAD' })
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['객체', { value: 1 }],
    ['배열', [1]],
    ['불리언', true],
    ['숫자 없는 문자열', '문의'],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['음수', -1],
    ['지수 표기가 되는 큰 수', 1e21],
  ])('금액이 %s 면 둘 다 null', (_name, amount) => {
    expect(parseStructuredPrice(amount, 'KRW')).toEqual({ price: null, currency: null })
  })
})
