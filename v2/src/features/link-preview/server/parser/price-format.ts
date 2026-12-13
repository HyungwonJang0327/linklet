import 'server-only'

// 가격 값을 숫자와 통화로 나눈다 — decisions/link-preview.md P1·P2 (data-model D5: price Decimal(14,2) + currency ISO 4217).
// 기존 파서는 `KRW 59000`·`29,900`·`₩45,000`·`€19,99` 처럼 경로마다 다른 문자열을 돌려줬다(결함 1·2·4).
// 규칙: 숫자를 못 읽으면 둘 다 null, 통화만 못 정하면 currency 만 null.

export type ParsedPrice = {
  /** 천 단위 구분자가 없는 10진 문자열 — `59000`·`1299.50` */
  readonly price: string | null
  /** ISO 4217 코드 — `KRW`·`USD` */
  readonly currency: string | null
}

const NO_PRICE: ParsedPrice = { price: null, currency: null }

/** Decimal(14,2) 의 정수부 자릿수. 넘으면 저장할 수 없는 값이라 가격으로 보지 않는다 */
const MAX_INTEGER_DIGITS = 12

const ISO_CURRENCIES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'))

/** `$` 는 USD, `¥` 는 JPY 로 가정한다(P1 — CAD·AUD·CNY 사이트는 틀릴 수 있고 사용자가 고친다) */
const SYMBOL_CURRENCIES: ReadonlyMap<string, string> = new Map([
  ['₩', 'KRW'],
  ['원', 'KRW'],
  ['€', 'EUR'],
  ['£', 'GBP'],
  ['$', 'USD'],
  ['¥', 'JPY'],
])

/**
 * 통화 표기 하나를 ISO 코드로. 구조화 데이터(JSON-LD `priceCurrency`·`product:price:currency`)의 값에 쓴다.
 * 코드는 대소문자를 가리지 않는다. 모르는 값이면 null.
 */
export function toCurrencyCode(value: string): string | null {
  const trimmed = value.trim()
  const code = trimmed.toUpperCase()
  if (ISO_CURRENCIES.has(code)) return code
  return SYMBOL_CURRENCIES.get(trimmed) ?? null
}

/** 쉼표 천 단위 묶음 — 세 자리(`1,299,000`) 또는 인도식(`1,29,999`) */
const THOUSANDS_COMMA = /^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})$/
/** 점 천 단위 묶음 — 세 자리(`1.299.000`) */
const THOUSANDS_DOT = /^\d{1,3}(?:\.\d{3})+$/

/** 숫자·쉼표·점으로 된 조각을 10진 문자열로. `integer` 와 `fraction` 을 정한 뒤 조립한다 */
function splitAmount(token: string): { integer: string; fraction: string } | null {
  const lastComma = token.lastIndexOf(',')
  const lastDot = token.lastIndexOf('.')

  // 둘 다 있으면 뒤에 오는 것이 소수점 — `1,299.50`(영미식)·`1.299,50`(유럽식).
  // 소수점 앞은 반대쪽 구분자의 천 단위 묶음만 — `1,299.50.25`·`1,2.3,4` 는 다른 숫자가 붙은 것이라 null(P1)
  if (lastComma !== -1 && lastDot !== -1) {
    const decimalAt = Math.max(lastComma, lastDot)
    const integer = token.slice(0, decimalAt)
    const grouping = lastComma > lastDot ? THOUSANDS_DOT : THOUSANDS_COMMA
    if (!grouping.test(integer)) return null
    return { integer, fraction: token.slice(decimalAt + 1) }
  }

  if (lastComma !== -1) {
    // 쉼표 하나 + 뒤 두 자리만 소수점(`19,99`). 그 밖은 천 단위(`29,900`·`1,299,000`)
    const isDecimal = token.indexOf(',') === lastComma && token.length - lastComma - 1 === 2
    return isDecimal
      ? { integer: token.slice(0, lastComma), fraction: token.slice(lastComma + 1) }
      : { integer: token, fraction: '' }
  }

  if (lastDot !== -1) {
    // 세 자리씩 묶인 점은 천 단위(`12.000`·`1.299.000`). 단 `0.500` 은 소수
    if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(token)) return { integer: token, fraction: '' }
    if (token.indexOf('.') !== lastDot) return null
    return { integer: token.slice(0, lastDot), fraction: token.slice(lastDot + 1) }
  }

  return { integer: token, fraction: '' }
}

/** 저장 정밀도(`numeric(14,2)`)의 소수 자릿수 */
const MAX_FRACTION_DIGITS = 2

/**
 * 소수부가 `MAX_FRACTION_DIGITS` 를 넘으면 그 자리로 반올림한다(0.5 는 올림 — Postgres numeric 저장과 같은 값, P13).
 * 넘지 않으면 그대로(`1299.5`). 올림으로 정수부가 `MAX_INTEGER_DIGITS` 를 넘으면 null.
 * 입력은 이미 정수부 12자리 이하라 센트 단위 정수(14자리)가 `Number` 로 정확하다.
 */
function roundFraction(integer: string, fraction: string): string | null {
  if (fraction.length <= MAX_FRACTION_DIGITS) {
    return fraction === '' ? integer : `${integer}.${fraction}`
  }
  const roundUp = fraction.charAt(MAX_FRACTION_DIGITS) >= '5' ? 1 : 0
  const cents = Number(integer + fraction.slice(0, MAX_FRACTION_DIGITS)) + roundUp
  const digits = String(cents).padStart(MAX_FRACTION_DIGITS + 1, '0')
  const roundedInteger = digits.slice(0, -MAX_FRACTION_DIGITS)
  if (roundedInteger.length > MAX_INTEGER_DIGITS) return null
  return `${roundedInteger}.${digits.slice(-MAX_FRACTION_DIGITS)}`
}

/** 정수부 12자리 + 구분자 + 소수부를 넉넉히 잡은 표기 길이 상한 */
const MAX_AMOUNT_LENGTH = 40

/**
 * 끝에 붙은 `.`·`,` 를 뺀 길이. 정규식 `/[.,]+$/` 은 구분자가 길게 이어지다 다른 글자로 끝나는 입력에서
 * 시작 위치마다 끝까지 다시 훑어 O(n²) 가 된다(security-reviewer 2026-12-12 H-1) — 뒤에서부터 센다.
 */
function endWithoutSeparators(text: string): number {
  let end = text.length
  while (end > 0 && (text.charAt(end - 1) === '.' || text.charAt(end - 1) === ',')) end -= 1
  return end
}

/**
 * 숫자 표기 하나를 천 단위 구분자가 없는 10진 문자열로.
 * 읽을 수 없거나(숫자 없음·천 단위 묶음이 아닌 구분자 뒤섞임) 저장 범위를 넘으면 null.
 */
export function normalizeAmount(value: string): string | null {
  const trimmed = value.trim()
  // 가격 표기가 이보다 길 수는 없다. 외부 HTML 에서 온 값이라 길이부터 자른다 — 아래 처리가 입력 크기에 끌려가지 않게
  if (trimmed.length > MAX_AMOUNT_LENGTH) return null
  const token = trimmed.slice(0, endWithoutSeparators(trimmed))
  if (!/^\d[\d.,]*$/.test(token)) return null

  const parts = splitAmount(token)
  if (parts === null) return null

  const integer = parts.integer.replace(/[.,]/g, '').replace(/^0+(?=\d)/, '')
  if (!/^\d+$/.test(integer) || !/^\d*$/.test(parts.fraction)) return null
  if (integer.length > MAX_INTEGER_DIGITS) return null

  return roundFraction(integer, parts.fraction)
}

/** 숫자 바로 앞의 통화 표기: 기호 또는 대문자 3글자 코드 */
const CURRENCY_BEFORE = /(?:([₩$€£¥])|(?<![A-Za-z])([A-Z]{3}))\s*$/
/** 숫자 바로 뒤의 통화 표기: `원`·기호 또는 대문자 3글자 코드 */
const CURRENCY_AFTER = /^\s*(?:(원|[₩$€£¥])|([A-Z]{3})(?![A-Za-z]))/

function currencyAround(before: string, after: string): string | null {
  for (const match of [CURRENCY_BEFORE.exec(before), CURRENCY_AFTER.exec(after)]) {
    const symbol = match?.[1]
    if (symbol !== undefined) return SYMBOL_CURRENCIES.get(symbol) ?? null
    const code = match?.[2]
    if (code !== undefined && ISO_CURRENCIES.has(code)) return code
  }
  return null
}

/**
 * 사람이 읽는 가격 텍스트에서 **첫 번째 숫자**와 그 앞뒤의 통화 표기를 읽는다.
 * 범위(`₩45,000 ~ ₩52,000`)·정가 병기(`$ 1,299.50 $ 1,499.00`)는 첫 값이다(P3).
 * 통화는 숫자 앞 표기가 뒤 표기보다 우선한다.
 */
export function parsePriceText(text: string): ParsedPrice {
  const match = /\d[\d.,]*/.exec(text)
  if (match === null) return NO_PRICE

  const price = normalizeAmount(match[0])
  if (price === null) return NO_PRICE

  const before = text.slice(0, match.index)
  const after = text.slice(match.index + match[0].length)
  return { price, currency: currencyAround(before, after) }
}

/**
 * 구조화 데이터의 가격 — 금액과 통화가 따로 온다. 금액이 숫자 타입이면 표기 해석 없이 그대로 쓴다.
 * 금액 문자열 안에 통화가 같이 적힌 경우(`"₩45,000"`)는 텍스트로 읽고, 따로 온 통화가 우선한다.
 */
export function parseStructuredPrice(amount: unknown, currency: unknown): ParsedPrice {
  const explicitCurrency = typeof currency === 'string' ? toCurrencyCode(currency) : null

  if (typeof amount === 'number') {
    if (!Number.isFinite(amount) || amount < 0) return NO_PRICE
    // 숫자의 점은 언제나 소수점이다 — `1.299` 를 천 단위 표기로 읽지 않도록 normalizeAmount 를 거치지 않는다
    // 지수 표기(`1e+21`·`5e-7`)는 형식이 맞지 않아 가격 없음
    const digits = /^(\d+)(?:\.(\d+))?$/.exec(String(amount))
    const integer = digits?.[1]
    if (integer === undefined || integer.length > MAX_INTEGER_DIGITS) return NO_PRICE
    const price = roundFraction(integer, digits?.[2] ?? '')
    return price === null ? NO_PRICE : { price, currency: explicitCurrency }
  }

  if (typeof amount !== 'string') return NO_PRICE
  const parsed = parsePriceText(amount)
  if (parsed.price === null) return NO_PRICE
  return { price: parsed.price, currency: explicitCurrency ?? parsed.currency }
}
