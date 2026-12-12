import 'server-only'

import { type Dom, itempropValue, type Selection } from './dom'
import { extractPriceFromJsonLd } from './json-ld'
import { type ParsedPrice, parsePriceText, parseStructuredPrice } from './price-format'

// 가격 추출 — 후보 순서는 기존 파서 그대로: JSON-LD → 메타 태그 → 셀렉터 → data-price 속성.
// 값의 해석(숫자·통화 분리)은 ./price-format (link-preview P1·P2).

/** 앞에 있을수록 우선한다. 쇼핑몰별 셀렉터가 이 파서를 "유지" 하는 이유다(FEATURES F18) */
const PRICE_SELECTORS: ReadonlyArray<string> = [
  // Schema.org
  '[itemprop="price"]',
  '[itemprop="lowPrice"]',
  '[itemprop="highPrice"]',
  // 일반적인 가격 클래스
  '.price',
  '.product-price',
  '.price-current',
  '.sale-price',
  '.regular-price',
  '.final-price',
  '.actual-price',
  '.amount',
  '.money',
  '.cost',
  // 한국 쇼핑몰
  '.total_price', // 쿠팡
  '.price_num', // 11번가
  '.price-value', // G마켓
  '.sale_price', // 네이버 쇼핑
  '.ProductPrice',
  '.prod-price',
  '.item-price',
  // 속성
  '[data-price]',
  '[data-product-price]',
  '[data-sale-price]',
  // 와일드카드 — 우선순위가 가장 낮다
  '[class*="price"]',
  '[id*="price"]',
  '[class*="Price"]',
  '[id*="Price"]',
]

function priceFromJsonLd($: Dom): ParsedPrice | undefined {
  const scripts = $('script[type="application/ld+json"]')
  for (let index = 0; index < scripts.length; index++) {
    try {
      const text = $(scripts[index]).html()
      if (text) {
        const price = extractPriceFromJsonLd(JSON.parse(text) as unknown)
        if (price) return price
      }
    } catch {
      // 깨진 JSON·예상 밖 구조는 건너뛰고 다음 <script> 로
    }
  }
  return undefined
}

function priceFromMeta($: Dom): ParsedPrice | undefined {
  const amount =
    $('meta[property="product:price:amount"]').attr('content') ||
    $('meta[name="price"]').attr('content')
  if (!amount) return undefined
  const currency = $('meta[property="product:price:currency"]').attr('content')
  const parsed = parseStructuredPrice(amount, currency)
  return parsed.price === null ? undefined : parsed
}

/**
 * microdata 가격 — 값은 `content` 속성 또는 텍스트(P5), 통화는 `itemprop="priceCurrency"`(P12).
 * 통화는 같은 `itemscope`(Offer) 안의 것을 먼저 보고, 없으면 문서의 첫 번째 것을 쓴다.
 * `priceCurrency` 가 있으면 가격 텍스트의 기호(`$`)보다 우선한다 — JSON-LD·메타와 같은 규칙.
 */
function microdataPrice($: Dom, element: Selection): ParsedPrice {
  const scoped = element.closest('[itemscope]').find('[itemprop="priceCurrency"]').first()
  const currencyElement = scoped.length > 0 ? scoped : $('[itemprop="priceCurrency"]').first()
  const currency = currencyElement.length > 0 ? itempropValue(currencyElement) : undefined
  return parseStructuredPrice(itempropValue(element), currency)
}

/**
 * 가격을 숫자(10진 문자열)와 통화(ISO 4217)로 돌려준다(decisions/link-preview.md P1·P2).
 * 숫자를 읽을 수 없는 후보는 건너뛰고 다음 후보를 본다. 끝까지 없으면 undefined.
 * 통화만 못 정한 경우 `currency` 는 null 이다.
 */
export function extractPrice($: Dom): ParsedPrice | undefined {
  const structured = priceFromJsonLd($) ?? priceFromMeta($)
  if (structured) return structured

  for (const selector of PRICE_SELECTORS) {
    const element = $(selector).first()
    if (element.length > 0) {
      const parsed = selector.startsWith('[itemprop')
        ? microdataPrice($, element)
        : parsePriceText(element.text())
      if (parsed.price !== null) return parsed
    }
  }

  const dataPrice = $('[data-price]').first().attr('data-price')
  if (dataPrice) {
    const parsed = parsePriceText(dataPrice)
    if (parsed.price !== null) return parsed
  }

  return undefined
}
