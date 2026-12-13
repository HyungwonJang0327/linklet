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
// 파싱은 트리 깊이·foster parenting 형제 상한을 둔 `loadBounded` 로 한다(H5) — 상한에 닿으면 앞부분만으로 뽑는다.
//
// 이 커밋은 [이식]이다 — 기존 파서의 결함도 그대로 옮겼고(`__fixtures__/README.md` 결함 목록),
// fixture 정답과 같은 결과를 낸다. 결함은 link-preview 안건 3(P1~P11)에 따라 항목별 커밋으로 고친다.

/** 기존 파서 출력 모양. 값이 없는 키는 생략된다(DTO 로 바꿀 때 null 로 채운다) */
export type ParsedLinkPreview = {
  url: string
  title?: string
  description?: string
  imageUrl?: string
  /** 통화 표기가 섞인 문자열 — `KRW 59000`·`29,900`·`₩45,000` */
  /** 천 단위 구분자가 없는 10진 문자열(`59000`·`1299.50`) */
  price?: string
  /** ISO 4217. 가격은 읽었지만 통화를 못 정하면 없다 */
  currency?: string
  siteName?: string
}

export function parseLinkPreview(html: string, url: string): ParsedLinkPreview {
  const { $ } = loadBounded(html)

  const title =
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content') ||
    $('meta[name="title"]').attr('content') ||
    itempropValue($('[itemprop="name"]').first()) ||
    $('h1[class*="product"]').first().text() ||
    $('h1[class*="title"]').first().text() ||
    $('title').text() ||
    $('h1').first().text() ||
    $('.product-name').first().text() ||
    $('.product-title').first().text() ||
    undefined

  const description =
    $('meta[property="og:description"]').attr('content') ||
    $('meta[name="twitter:description"]').attr('content') ||
    $('meta[name="description"]').attr('content') ||
    itempropValue($('[itemprop="description"]').first()) ||
    $('.product-description').first().text() ||
    undefined

  const imageUrl = extractImageUrl($, url)
  const price = extractPrice($)

  // `twitter:site` 는 계정 핸들(`@shop`)이지 사이트 이름이 아니라 후보에 넣지 않는다(decisions/link-preview.md P7).
  // 메타 값이 공백뿐이면 다음 후보로 넘어가도록 정리를 먼저 한다
  const siteName =
    cleanText($('meta[property="og:site_name"]').attr('content') ?? '') ||
    cleanText($('meta[name="application-name"]').attr('content') ?? '') ||
    new URL(url).hostname ||
    undefined

  // 길이 상한(P13)은 공백 정리 뒤에 건다 — 정리로 줄어든 길이 기준
  const result: ParsedLinkPreview = { url }
  if (title) result.title = truncateText(cleanText(title), LINK_PREVIEW_TEXT_MAX.title)
  if (description) {
    result.description = truncateText(cleanText(description), LINK_PREVIEW_TEXT_MAX.description)
  }
  if (imageUrl) result.imageUrl = imageUrl
  if (price?.price) result.price = price.price
  if (price?.currency) result.currency = price.currency
  if (siteName) result.siteName = truncateText(siteName, LINK_PREVIEW_TEXT_MAX.siteName)
  return result
}
