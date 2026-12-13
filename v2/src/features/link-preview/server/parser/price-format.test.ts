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
    ['점 소수 — 0 으로 시작(세 자리는 두 자리로, P13)', '0.500', '0.50'],
    ['점 세 자리 묶음은 천 단위', '12.000', '12000'],
    ['점 세 자리 묶음 여러 개', '1.299.000', '1299000'],
    ['앞뒤 공백', '  45,000  ', '45000'],
    ['끝에 붙은 구분자', '45,000.', '45000'],
    ['앞의 0', '007', '7'],
    ['0', '0', '0'],
    ['0.00', '0.00', '0.00'],
    ['정수부 12자리', '999,999,999,999', '999999999999'],
    ['영미식 — 천 단위 여러 개 + 소수', '1,299,000.50', '1299000.50'],
    ['유럽식 — 천 단위 여러 개 + 소수', '12.345.678,9', '12345678.9'],
    ['인도식 묶음 + 소수', '1,29,999.00', '129999.00'],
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
    // 쉼표·점이 섞였는데 소수점 앞이 천 단위 묶음이 아님 — 다른 숫자가 붙은 텍스트(리뷰 L2, P1)
    ['소수점 앞에 소수점 기호가 또 있음', '1,299.50.25'],
    ['쉼표·점이 번갈아 나옴', '1,2.3,4'],
    ['소수점 앞 묶음이 네 자리', '1,2345.00'],
    ['소수점 앞 묶음이 한 자리', '1.2,50'],
  ])('%s → null', (_name, input) => {
    expect(normalizeAmount(input)).toBeNull()
  })
  // 표기 길이 상한 40자 — 외부 HTML 값이라 길이부터 자른다. 앞자리 0 은 지워지므로 길이만 다르고 값은 같은 두 입력으로 경계를 본다
  it('표기 길이 40자까지는 읽고 41자부터 null', () => {
    const digits = '123456789012'
    expect(normalizeAmount('0'.repeat(40 - digits.length) + digits)).toBe(digits)
    expect(normalizeAmount('0'.repeat(41 - digits.length) + digits)).toBeNull()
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
    ['숫자 금액 — 소수 세 자리는 두 자리로 반올림(P13)', 1.299, 'KWD', '1.30', 'KWD'],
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

describe('소수부 두 자리 반올림 (P13)', () => {
  it.each([
    ['두 자리 이하는 그대로', '1299.5', '1299.5'],
    // 점 뒤 정확히 세 자리(`19.999`)는 P1 에 따라 천 단위다 — 여기서는 네 자리로 소수를 만든다
    ['세 번째 자리 4 는 버림', '19.9940', '19.99'],
    ['세 번째 자리 5 는 올림', '19.9950', '20.00'],
    ['올림이 정수부로 넘어간다', '19.9990', '20.00'],
    ['0 으로 시작', '0.005', '0.01'],
    ['0 으로 반올림', '0.004', '0.00'],
    ['긴 소수부', '1.23456789012345678901234567', '1.23'],
    ['유럽식 소수 세 자리 이상(쉼표·점 둘 다)', '1.299,999', '1300.00'],
    ['정수부 12자리 그대로', '999999999999.9940', '999999999999.99'],
  ])('%s — %s → %s', (_name, input, expected) => {
    expect(normalizeAmount(input)).toBe(expected)
  })

  it('올림으로 정수부가 12자리를 넘으면 가격 없음', () => {
    expect(normalizeAmount('999999999999.9950')).toBeNull()
    expect(parsePriceText('$999,999,999,999.999')).toEqual({ price: null, currency: null })
  })

  it.each([
    ['부동소수 오차', 0.1 + 0.2, '0.30'],
    ['17자리 소수', 0.12345678901234568, '0.12'],
    ['올림', 9.995, '10.00'],
    ['두 자리 이하는 그대로', 19.9, '19.9'],
  ])('숫자 금액 — %s', (_name, amount, expected) => {
    expect(parseStructuredPrice(amount, 'USD')).toEqual({ price: expected, currency: 'USD' })
  })

  it('숫자 금액 — 올림으로 정수부가 넘치면 가격·통화 둘 다 없음', () => {
    expect(parseStructuredPrice(999999999999.999, 'USD')).toEqual({ price: null, currency: null })
  })
})
