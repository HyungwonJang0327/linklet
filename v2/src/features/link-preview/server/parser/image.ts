import 'server-only'

import { checkUrlRules } from '@/shared/lib/safe-fetch'
import { HTTP_URL_MAX } from '@/shared/lib/validation'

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
 * 쓸 수 없으면 null:
 * - 해석할 수 없음
 * - 해석한 URL 이 `HTTP_URL_MAX` 를 넘음
 * - safe-fetch 의 DNS 없는 규칙에 걸림 — `http:`·`https:` 가 아님(`data:`·`blob:` — 지연 로딩 자리 표시자 등),
 *   userinfo, 80·443 밖 포트, `localhost` 류 이름, 내부 숫자 IP(P10 보강, 보안 M-3)
 *
 * 이 값은 브라우저가 그대로 요청하므로 서버가 접속할 때와 같은 규칙으로 거른다.
 * 이름이 어느 주소로 풀리는지(DNS)는 보지 않는다 — 서버가 받을 때(F20 `safeFetchBytes`)는 S3 까지 다시 본다.
 */
function resolveImageUrl(candidate: string, pageUrl: string): string | null {
  // 빈 값을 `new URL('', pageUrl)` 에 넣으면 페이지 주소 자체가 나온다 — 먼저 거른다
  const trimmed = candidate.trim()
  if (trimmed === '') return null
  let resolved: URL
  try {
    resolved = new URL(trimmed, pageUrl)
  } catch {
    return null
  }
  if (resolved.href.length > HTTP_URL_MAX) return null
  return checkUrlRules(resolved).ok ? resolved.href : null
}

/**
 * 후보 순서: 메타 태그 → 상품 셀렉터. 쓸 수 없는 후보(빈 값·`resolveImageUrl` 이 null)는 건너뛰고 다음 후보를 본다.
 * 여기서 못 찾으면 이미지는 없는 것이다 — "페이지의 첫 `<img>`" 같은 범용 fallback 은 두지 않는다
 * (decisions/link-preview.md P9: 로고·배너·추적 픽셀을 집는다. 틀린 이미지는 없는 것보다 나쁘다).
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
  ]

  for (const candidate of candidates) {
    if (!candidate) continue
    const resolved = resolveImageUrl(candidate, pageUrl)
    if (resolved !== null) return resolved
  }
  return undefined
}
