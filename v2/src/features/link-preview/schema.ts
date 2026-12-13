import * as z from 'zod/mini'

import { httpUrl } from '@/shared/lib/validation'

// 링크 미리보기의 요청·응답 모양 — 클라이언트 폼·훅과 서버(Route Handler·서비스)가 이 파일 하나를 같이 쓴다.
// server-only 를 붙이지 않는다. 결정: decisions/link-preview.md 안건 3, decisions/api-response.md.

/** `POST /api/link-previews` 요청 본문 */
export const linkPreviewInputSchema = z.object({
  /** 미리보기를 만들 상품 링크 — http(s), 앞뒤 공백 제거, 길이 상한(shared/lib/validation `httpUrl`) */
  url: httpUrl,
})

export type LinkPreviewInput = z.infer<typeof linkPreviewInputSchema>

/**
 * 응답 텍스트의 길이 상한(코드 포인트). 넘으면 서버가 자르기만 한다 — `…` 는 붙이지 않고 화면이 CSS 로 줄인다
 * (decisions/link-preview.md P13). 제목·설명은 기존 앱 아이템 폼 한도와 같다
 */
export const LINK_PREVIEW_TEXT_MAX = {
  title: 200,
  description: 1000,
  siteName: 100,
} as const

/**
 * `POST /api/link-previews` 응답의 `data`. 못 찾은 값은 키를 생략하지 않고 `null` 이다(api-response).
 * 제목·설명·이미지·가격을 하나도 못 찾아도 실패가 아니다 — `url`·`siteName` 만 채워진 채 200 으로 간다(안건 3 P8).
 */
export type LinkPreviewDto = {
  /** 리다이렉트를 따라간 뒤의 최종 주소 */
  url: string
  /** 최대 `LINK_PREVIEW_TEXT_MAX.title` 자 */
  title: string | null
  /** 최대 `LINK_PREVIEW_TEXT_MAX.description` 자 */
  description: string | null
  /** 절대 `http(s)` URL */
  imageUrl: string | null
  /** 최대 `LINK_PREVIEW_TEXT_MAX.siteName` 자 */
  siteName: string | null
  /** 천 단위 구분자가 없는 10진 문자열 — `"59000"`·`"1299.50"`. 숫자 타입이 아니다(Decimal 정밀도) */
  price: string | null
  /** ISO 4217 — `"KRW"`. 가격이 있어도 통화를 못 정하면 `null`, 가격이 `null` 이면 항상 `null` */
  currency: string | null
}
