import 'server-only'

import { type Dom, itempropValue } from './dom'
import { extractPriceFromJsonLd } from './json-ld'

// 가격 추출 — 기존 `extractPrice`·`cleanPriceText` 이식. 순서: JSON-LD → 메타 태그 → 셀렉터 → data-price 속성.
// 출력은 기존 그대로 문자열(`KRW 59000`·`29,900`·`₩45,000`). 숫자·통화 분리는 link-preview P1 에서 한다.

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

/**
 * 통화 기호와 숫자만 남긴다. 기호는 `₩$€£¥¢` 만 알아본다 — `원` 은 사라진다(결함 2).
 * 범위(`₩45,000 ~ ₩52,000`)는 첫 값만 남는다(결함 3).
 */
export function cleanPriceText(text: string): string {
  const match = /([₩$€£¥¢]?)\s*([0-9,]+\.?[0-9]*)\s*([₩$€£¥¢]?)/i.exec(text)
  if (match) {
    const currency = match[1] || match[3] || ''
    const amount = match[2] ?? ''
    return currency ? `${currency}${amount}` : amount
  }
  return text.replace(/\s+/g, ' ').trim()
}

function priceFromJsonLd($: Dom): string | undefined {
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

export function extractPrice($: Dom): string | undefined {
  const fromJsonLd = priceFromJsonLd($)
  if (fromJsonLd) return fromJsonLd

  const fromMeta =
    $('meta[property="product:price:amount"]').attr('content') ||
    $('meta[name="price"]').attr('content') ||
    undefined
  if (fromMeta) {
    const currency = $('meta[property="product:price:currency"]').attr('content') || ''
    return currency ? `${currency} ${fromMeta}` : fromMeta
  }

  for (const selector of PRICE_SELECTORS) {
    const element = $(selector).first()
    if (element.length > 0) {
      // microdata 는 값이 `content` 속성에 있을 수 있다(P5)
      const raw = selector.startsWith('[itemprop') ? itempropValue(element) : element.text()
      const text = raw.trim()
      if (text && /[0-9]/.test(text)) return cleanPriceText(text)
    }
  }

  const dataPrice = $('[data-price]').first().attr('data-price')
  if (dataPrice) return cleanPriceText(dataPrice)

  return undefined
}
