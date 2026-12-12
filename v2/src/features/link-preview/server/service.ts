import 'server-only'

import { requireUser, type Requester } from '@/features/auth'
import { logger as defaultLogger, type Logger } from '@/server/logger'
import { AppError } from '@/shared/lib/api-error'
import { safeFetchHtml, type SafeFetchResult } from '@/shared/lib/safe-fetch'

import type { LinkPreviewDto, LinkPreviewInput } from '../schema'
import { parseLinkPreview } from './parser'

// 링크 미리보기 서비스 — 권한 → 외부 요청(safe-fetch) → 파싱 → DTO.
// 결정: decisions/link-preview.md S10(실패 분류)·P8(빈 결과)·L1(로그), decisions/error-handling.md E1.

/** 차단된 주소의 `details[].code`. 어느 규칙에 걸렸는지는 어디에도 담지 않는다(S10) */
export const URL_NOT_ALLOWED_CODE = 'not_allowed'

export const FETCH_FAILED_EVENT = 'link_preview.fetch_failed'

export type LinkPreviewDeps = {
  /** 기본값 `safeFetchHtml`. 테스트가 네트워크 없이 결과를 주입한다 */
  readonly fetchHtml?: (url: string) => Promise<SafeFetchResult>
  readonly logger?: Pick<Logger, 'warn'>
}

/** 입력 스키마를 통과한 URL 이라 실패하지 않지만, 로그 때문에 요청이 깨지지 않게 감싼다 */
function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname
  } catch {
    return undefined
  }
}

/**
 * 로그인한 사용자의 요청으로 `input.url` 의 미리보기를 만든다.
 * - 비로그인 → 401 `UNAUTHENTICATED` (외부 요청을 하지 않는다)
 * - 차단된 주소(내부망 등) → 400 `VALIDATION_FAILED` + `details [{ path: 'url', code: 'not_allowed' }]`
 * - 대상 사이트 실패(오류 응답·시간 초과·HTML 아님·리다이렉트 초과) → 502 `UPSTREAM_FAILED`
 * - 제목·이미지·가격을 못 찾은 것은 실패가 아니다 — 못 찾은 값이 `null` 인 DTO(P8)
 */
export async function fetchLinkPreview(
  requester: Requester,
  input: LinkPreviewInput,
  deps: LinkPreviewDeps = {},
): Promise<LinkPreviewDto> {
  requireUser(requester)

  const fetchHtml = deps.fetchHtml ?? safeFetchHtml
  const logger = deps.logger ?? defaultLogger

  const fetched = await fetchHtml(input.url)

  if (!fetched.ok) {
    // 사이트별 실패 분석용: 입력 URL 의 호스트명 + 실패 종류(+대상의 HTTP 상태)만.
    // 사용자 ID·경로·쿼리는 넣지 않는다 — 누가 어느 사이트를 봤는지가 로그에 쌓이지 않게(L1)
    logger.warn(FETCH_FAILED_EVENT, {
      host: hostOf(input.url),
      code: fetched.reason,
      status: fetched.status,
    })

    if (fetched.reason === 'blocked') {
      throw new AppError('VALIDATION_FAILED', [{ path: 'url', code: URL_NOT_ALLOWED_CODE }])
    }
    throw new AppError('UPSTREAM_FAILED')
  }

  const parsed = parseLinkPreview(fetched.html, fetched.finalUrl)

  return {
    url: parsed.url,
    title: parsed.title ?? null,
    description: parsed.description ?? null,
    imageUrl: parsed.imageUrl ?? null,
    siteName: parsed.siteName ?? null,
    price: parsed.price ?? null,
    currency: parsed.currency ?? null,
  }
}
