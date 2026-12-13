import * as z from 'zod/mini'

import { httpUrl } from '@/shared/lib/validation'

// 링크 미리보기의 요청·응답 모양 — 클라이언트 폼·훅과 서버(Route Handler·서비스)가 이 파일 하나를 같이 쓴다.
// server-only 를 붙이지 않는다. 결정: decisions/link-preview.md 안건 3, decisions/api-response.md.

/** `POST /api/link-previews` 요청 본문 */
export const linkPreviewInputSchema = z.object({
  /** 미리보기를 만들 상품 링크 — http(s), 앞뒤 공백 제거, 길이 상한(shared/lib/validation `httpUrl`) */
  url: httpUrl.check(
    // API 명세서용 설명 — `http(s)` 만 허용하는 규칙은 JSON Schema 로 표현되지 않는다(decisions/api-spec.md)
    z.meta({ description: '상품 링크 — http(s) 만, 앞뒤 공백 제거, 최대 2048 자' }),
  ),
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
