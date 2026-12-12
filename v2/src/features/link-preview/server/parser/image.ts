import 'server-only'

import type { Dom, Selection } from './dom'
import { pickLargestFromSrcset } from './srcset'

// 대표 이미지 추출 — 후보 순서는 기존 파서 그대로. srcset 선택은 ./srcset(P11), URL 해석은 아래(P10).

/** 요소의 `srcset` 에서 가장 큰 후보 */
function bestFromSrcset(element: Selection): string | undefined {
  return pickLargestFromSrcset(element.attr('srcset'))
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
