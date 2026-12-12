import 'server-only'

// JSON-LD 에서 가격을 찾는다 — 기존 `extractPriceFromJsonLd` 이식.
// 입력은 JSON.parse 결과라 unknown 이다. 기존 코드는 any 로 속성을 바로 읽었으므로,
// 같은 결과(값이 없으면 undefined, null·undefined 의 속성을 읽으면 TypeError)를 내는 `read` 로 옮겼다.
// TypeError 는 호출자(price.ts)가 잡아 그 <script> 를 건너뛴다 — 기존 try/catch 와 같은 흐름.

/** JS 의 `value[key]` 와 같은 결과 — 원시값이면 undefined, null·undefined 면 TypeError */
function read(value: unknown, key: string): unknown {
  if (value === null || value === undefined) {
    throw new TypeError(`Cannot read properties of ${String(value)} (reading '${key}')`)
  }
  if (typeof value !== 'object') return undefined
  return (value as Record<string, unknown>)[key]
}

/**
 * 루트 배열, `Product.offers`(배열이면 첫 원소), `Offer` 만 본다.
 * `@graph`·`AggregateOffer` 는 보지 않는다(결함 5·3 — link-preview P4·P3 에서 고친다).
 */
export function extractPriceFromJsonLd(jsonLd: unknown): string | undefined {
  if (!jsonLd) return undefined

  if (Array.isArray(jsonLd)) {
    for (const item of jsonLd) {
      const price = extractPriceFromJsonLd(item)
      if (price) return price
    }
    return undefined
  }

  const type = read(jsonLd, '@type')

  if (type === 'Product' && read(jsonLd, 'offers')) {
    const rawOffers = read(jsonLd, 'offers')
    const offers: unknown = Array.isArray(rawOffers) ? rawOffers[0] : rawOffers
    const price = read(offers, 'price')
    const currency = read(offers, 'priceCurrency')
    if (price && currency) return `${String(currency)} ${String(price)}`
    if (price) return String(price)
  }

  if (type === 'Offer') {
    const price = read(jsonLd, 'price')
    const currency = read(jsonLd, 'priceCurrency')
    if (price && currency) return `${String(currency)} ${String(price)}`
    if (price) return String(price)
  }

  return undefined
}
