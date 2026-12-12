import 'server-only'

import type { Dom, Selection } from './dom'

// 대표 이미지 추출 — 기존 파서의 이미지 후보 순서·`extractBestImageFromSrcset`·`resolveUrl` 이식.

/**
 * `srcset` 에서 디스크립터 숫자가 가장 큰 후보를 고른다.
 * `300w` 와 `2x` 를 같은 수로 비교한다(결함 12 — link-preview P11 에서 고친다).
 */
function bestFromSrcset(element: Selection): string | undefined {
  if (element.length === 0) return undefined

  const srcset = element.attr('srcset')
  if (!srcset) return undefined

  const sources = srcset.split(',').map((source) => {
    const parts = source.trim().split(/\s+/)
    const url = parts[0]
    const descriptor = parts[1]
    if (descriptor !== undefined) {
      const value = parseFloat(descriptor)
      return { url, value: Number.isNaN(value) ? 1 : value }
    }
    return { url, value: 1 }
  })

  sources.sort((a, b) => b.value - a.value)
  return sources[0]?.url
}

/**
 * 상대 URL 을 절대 URL 로. `//host/path` 는 페이지 스킴과 무관하게 `https:` 를 붙인다(결함 11 — P10 에서 고친다).
 */
function resolveUrl(relativeUrl: string, baseUrl: string): string {
  try {
    if (relativeUrl.startsWith('//')) return `https:${relativeUrl}`
    if (relativeUrl.startsWith('/')) return new URL(baseUrl).origin + relativeUrl
    if (!relativeUrl.startsWith('http')) return new URL(relativeUrl, baseUrl).href
    return relativeUrl
  } catch {
    return relativeUrl
  }
}

/**
 * 후보 순서: 메타 태그 → 상품 셀렉터 → 범용 fallback(첫 `img[alt]`, 첫 `img`).
 * 범용 fallback 은 로고·배너를 집을 수 있다(결함 10 — P9 에서 없앤다).
 */
export function extractImageUrl($: Dom, pageUrl: string): string | undefined {
  const imageUrl =
    $('meta[property="og:image"]').attr('content') ||
    $('meta[property="og:image:secure_url"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') ||
    $('meta[name="twitter:image:src"]').attr('content') ||
    $('[itemprop="image"]').attr('content') ||
    $('link[rel="image_src"]').attr('href') ||
    bestFromSrcset($('img[class*="product"][class*="main"]').first()) ||
    bestFromSrcset($('img[class*="product"][class*="image"]').first()) ||
    $('img[class*="product"][class*="main"]').first().attr('src') ||
    $('img[class*="product"][class*="image"]').first().attr('src') ||
    $('img.product-image').first().attr('src') ||
    $('.product-img img').first().attr('src') ||
    $('img[alt][src*="product"]').first().attr('src') ||
    bestFromSrcset($('img[alt]').first()) ||
    $('img[alt]').first().attr('src') ||
    $('img').first().attr('src') ||
    undefined

  return imageUrl ? resolveUrl(imageUrl, pageUrl) : undefined
}
