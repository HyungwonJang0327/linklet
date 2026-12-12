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
 * 이미지 후보를 페이지 URL 기준 절대 URL 로 바꾼다(decisions/link-preview.md P10).
 * `//host/path`·`/path`·상대 경로를 한 규칙(`new URL`)으로 해석하므로 프로토콜 상대 경로는 페이지 스킴을 따른다.
 * 해석할 수 없거나 `http:`·`https:` 가 아니면(`data:`·`blob:`·`javascript:` — 지연 로딩 자리 표시자 등) null.
 */
function resolveImageUrl(candidate: string, pageUrl: string): string | null {
  // 빈 값을 `new URL('', pageUrl)` 에 넣으면 페이지 주소 자체가 나온다 — 먼저 거른다
  const trimmed = candidate.trim()
  if (trimmed === '') return null
  try {
    const resolved = new URL(trimmed, pageUrl)
    return resolved.protocol === 'http:' || resolved.protocol === 'https:' ? resolved.href : null
  } catch {
    return null
  }
}

/**
 * 후보 순서: 메타 태그 → 상품 셀렉터 → 범용 fallback(첫 `img[alt]`, 첫 `img`).
 * 쓸 수 없는 후보(빈 값·http(s) 가 아닌 URL)는 건너뛰고 다음 후보를 본다.
 * 범용 fallback 은 로고·배너를 집을 수 있다(결함 10 — P9 에서 없앤다).
 */
export function extractImageUrl($: Dom, pageUrl: string): string | undefined {
  const candidates: ReadonlyArray<string | undefined> = [
    $('meta[property="og:image"]').attr('content'),
    $('meta[property="og:image:secure_url"]').attr('content'),
    $('meta[name="twitter:image"]').attr('content'),
    $('meta[name="twitter:image:src"]').attr('content'),
    $('[itemprop="image"]').attr('content'),
    $('link[rel="image_src"]').attr('href'),
    bestFromSrcset($('img[class*="product"][class*="main"]').first()),
    bestFromSrcset($('img[class*="product"][class*="image"]').first()),
    $('img[class*="product"][class*="main"]').first().attr('src'),
    $('img[class*="product"][class*="image"]').first().attr('src'),
    $('img.product-image').first().attr('src'),
    $('.product-img img').first().attr('src'),
    $('img[alt][src*="product"]').first().attr('src'),
    bestFromSrcset($('img[alt]').first()),
    $('img[alt]').first().attr('src'),
    $('img').first().attr('src'),
  ]

  for (const candidate of candidates) {
    if (!candidate) continue
    const resolved = resolveImageUrl(candidate, pageUrl)
    if (resolved !== null) return resolved
  }
  return undefined
}
