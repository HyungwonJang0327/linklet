import 'server-only'

import { type ParsedPrice, parseStructuredPrice } from './price-format'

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
 * Offer·AggregateOffer 한 개의 가격을 숫자·통화로(decisions/link-preview.md P1).
 * 가격 범위(`AggregateOffer` 의 `lowPrice`~`highPrice`)는 **최저가**를 쓴다(P3). `price` 가 있으면 그것이 우선이다.
 * 금액을 숫자로 읽을 수 없으면 undefined — 호출자가 다음 후보를 본다.
 */
function priceOfOffer(offer: unknown): ParsedPrice | undefined {
  const amount = read(offer, 'price') || read(offer, 'lowPrice')
  if (!amount) return undefined
  const parsed = parseStructuredPrice(amount, read(offer, 'priceCurrency'))
  return parsed.price === null ? undefined : parsed
}

/**
 * 루트 배열, `@graph` 배열(P4), `Product.offers`(배열이면 첫 원소), 루트의 `Offer`·`AggregateOffer` 를 본다.
 */
export function extractPriceFromJsonLd(jsonLd: unknown): ParsedPrice | undefined {
  if (!jsonLd) return undefined

  if (Array.isArray(jsonLd)) {
    for (const item of jsonLd) {
      const price = extractPriceFromJsonLd(item)
      if (price) return price
    }
    return undefined
  }

  // 여러 노드를 `@graph` 에 담는 사이트(Yoast·Shopify 테마 등) — 루트 배열과 같은 방식으로 순회한다
  const graph = read(jsonLd, '@graph')
  if (Array.isArray(graph)) {
    const price = extractPriceFromJsonLd(graph)
    if (price) return price
  }

  const type = read(jsonLd, '@type')

  if (type === 'Product' && read(jsonLd, 'offers')) {
    const rawOffers = read(jsonLd, 'offers')
    const offers: unknown = Array.isArray(rawOffers) ? rawOffers[0] : rawOffers
    const price = priceOfOffer(offers)
    if (price) return price
  }

  if (type === 'Offer' || type === 'AggregateOffer') return priceOfOffer(jsonLd)

  return undefined
}
