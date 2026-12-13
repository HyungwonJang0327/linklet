import { getRequester } from '@/features/auth'
import { fetchLinkPreview, linkPreviewInputSchema } from '@/features/link-preview'
import { createHandler, parseBody } from '@/server/api-handler'
import { ok } from '@/shared/lib/api-response'

// 링크 미리보기 — FEATURES F11·F18 (기존 `/api/metadata`), decisions/url-design.md.
// 요청 `{ url }` → 200 `{ data: LinkPreviewDto }`. 조회지만 본문에 URL 을 싣기 위해 POST 다(쿼리스트링은 로그·캐시에 남는다).
// 순서(decisions/link-preview.md R1): 본문 검증 → 로그인 확인 → 빈도 제한 → 외부 요청. 권한·실패 매핑은 서비스가 한다.
//   400 VALIDATION_FAILED(형식 오류 · 차단된 주소 `not_allowed`) · 401 UNAUTHENTICATED · 429 RATE_LIMITED(+ `Retry-After`, 사용자당 60 초 20 회) · 502 UPSTREAM_FAILED

// 함수 실행 시간 상한(초) — 외부 요청 8초(safe-fetch S6) + 파싱·DB 여유. 기본값(플랫폼 최대)까지 CPU 를 묶지 못하게 하는
// 방어선이다(security-reviewer 2026-12-12 H-1). 넘으면 플랫폼이 요청을 끊는다(우리 에러 스키마가 아닌 504)
export const maxDuration = 15

export const POST = createHandler(async ({ request }) => {
  const input = await parseBody(request, linkPreviewInputSchema)
  return ok(await fetchLinkPreview(await getRequester(), input))
})
