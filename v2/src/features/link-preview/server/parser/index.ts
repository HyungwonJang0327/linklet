import 'server-only'

import { loadBounded } from './bounded-load'
import { itempropValue } from './dom'
import { extractImageUrl } from './image'
import { extractPrice } from './price'
import { LINK_PREVIEW_TEXT_MAX } from '../../schema'

import { cleanText, truncateText } from './text'

// URL 메타데이터 파서 — 기존 앱 `lib/services/url-metadata.ts` 의 `parseHtmlMetadata` 이식(FEATURES F18 "유지").
// 순수 함수: HTML 문자열과 그 페이지의 URL 을 받아 제목·설명·이미지·가격·사이트명을 뽑는다. 네트워크를 모른다
// (요청·인코딩은 shared/lib/safe-fetch — decisions/link-preview.md H3. cheerio 는 `load` 만 쓴다).
// 파싱은 트리 깊이·foster parenting 형제·노드 수 상한을 둔 `loadBounded` 로 한다(H5) — 상한에 닿으면 앞부분만으로 뽑는다.
//
// 셀렉터와 우선순위는 기존 파서 그대로, 기존 결함(`__fixtures__/README.md` 결함 목록)은 link-preview 안건 3(P1~P14)대로 고쳤다.

/** 기존 파서 출력 모양. 값이 없는 키는 생략된다(DTO 로 바꿀 때 null 로 채운다) */
export type ParsedLinkPreview = {
  url: string
  title?: string
  description?: string
  imageUrl?: string
  /** 천 단위 구분자가 없는 10진 문자열(`59000`·`1299.50`) */
  price?: string
  /** ISO 4217. 가격은 읽었지만 통화를 못 정하면 없다 */
  currency?: string
  siteName?: string
}

/** 후보 값 하나를 정리한다(P6·P14). 비면 `''` 라 `||` 가 다음 후보로 넘어간다 */
function clean(value: string | undefined): string {
  return cleanText(value ?? '')
}

export function parseLinkPreview(html: string, url: string): ParsedLinkPreview {
  const { $ } = loadBounded(html)

  // 후보마다 정리한 뒤 고른다 — 공백·보이지 않는 문자뿐인 후보는 다음 후보로 넘어간다(P7·P15)
  const title =
    clean($('meta[property="og:title"]').attr('content')) ||
    clean($('meta[name="twitter:title"]').attr('content')) ||
    clean($('meta[name="title"]').attr('content')) ||
    clean(itempropValue($('[itemprop="name"]').first())) ||
    clean($('h1[class*="product"]').first().text()) ||
    clean($('h1[class*="title"]').first().text()) ||
    clean($('title').text()) ||
    clean($('h1').first().text()) ||
    clean($('.product-name').first().text()) ||
    clean($('.product-title').first().text()) ||
    undefined

  const description =
    clean($('meta[property="og:description"]').attr('content')) ||
    clean($('meta[name="twitter:description"]').attr('content')) ||
    clean($('meta[name="description"]').attr('content')) ||
    clean(itempropValue($('[itemprop="description"]').first())) ||
    clean($('.product-description').first().text()) ||
    undefined

  const imageUrl = extractImageUrl($, url)
  const price = extractPrice($)

  // `twitter:site` 는 계정 핸들(`@shop`)이지 사이트 이름이 아니라 후보에 넣지 않는다(decisions/link-preview.md P7)
  const siteName =
    clean($('meta[property="og:site_name"]').attr('content')) ||
    clean($('meta[name="application-name"]').attr('content')) ||
    new URL(url).hostname ||
    undefined

  // 길이 상한(P13)은 공백 정리 뒤에 건다 — 정리로 줄어든 길이 기준
  const result: ParsedLinkPreview = { url }
  if (title) result.title = truncateText(title, LINK_PREVIEW_TEXT_MAX.title)
  if (description) {
    result.description = truncateText(description, LINK_PREVIEW_TEXT_MAX.description)
  }
  if (imageUrl) result.imageUrl = imageUrl
  if (price?.price) result.price = price.price
  if (price?.currency) result.currency = price.currency
  if (siteName) result.siteName = truncateText(siteName, LINK_PREVIEW_TEXT_MAX.siteName)
  return result
}
