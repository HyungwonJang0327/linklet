import 'server-only'

import { type AuthenticatedRequester, requireUser, type Requester } from '@/features/auth'
import { findOwnUploadId, UploadUnavailableError } from '@/features/image-upload/server'
import { postgresRateLimiter } from '@/server/rate-limiter'
import { AppError, type FieldError } from '@/shared/lib/api-error'
import type { RateLimitRule } from '@/shared/lib/rate-limit'
import { checkUrlRules } from '@/shared/lib/safe-fetch'
import { isUuid, URL_NOT_ALLOWED_CODE } from '@/shared/lib/validation'

// 위시리스트·아이템 서비스가 같이 쓰는 앞단 검사.

/** 위시리스트·아이템 쓰기를 전부 합쳐 사용자 한 명당 60초 고정 창에 120회(W24). 바꿀 때는 이 상수만 */
export const WISHLIST_WRITE_RATE_LIMIT: RateLimitRule = { max: 120, windowSeconds: 60 }

/** 내부 사용자 ID 로만 센다 */
export const writeRateLimitKeyOf = (userId: string): string => `wishlist-write:${userId}`

/**
 * 쓰기 서비스의 첫 줄. 비로그인 → 401(세지 않는다) · 한도 초과 → 429 `RATE_LIMITED` + `Retry-After`.
 * 대상을 읽거나 잠그기 **전에** 센다 — 한 사용자의 동시 요청이 행 잠금을 기다리며 커넥션 풀을 차지하지 않게(보안 검토 M-1)
 */
export async function requireWriteAllowance(requester: Requester): Promise<AuthenticatedRequester> {
  const user = requireUser(requester)
  const limit = await postgresRateLimiter.consume(
    writeRateLimitKeyOf(user.userId),
    WISHLIST_WRITE_RATE_LIMIT,
  )
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', undefined, { retryAfterSeconds: limit.retryAfterSeconds })
  }
  return user
}

/** `new URL()` 이 이미 표준 형태로 바꾼 값(W4)이라 실패하지 않는다 */
function hasUserinfo(url: string): boolean {
  const { username, password } = new URL(url)
  return username !== '' || password !== ''
}

/**
 * 저장할 아이템 링크 검사. 걸리면 400 `not_allowed` — 어느 규칙인지는 알려주지 않는다. 아이템을 저장하는 서비스는 전부 이것을 부른다.
 * - `productUrl`: 계정 정보(userinfo)만 막는다(W25) — `https://www.coupang.com@evil.example/` 처럼 다른 사이트인 척하는 주소
 * - `imageUrl`: 내부망 주소·userinfo·비표준 포트(W3, 보안 M-3) — 보는 사람의 브라우저가 그대로 요청하는 값이다.
 *   미리보기가 이미 거르지만 클라이언트가 직접 보낼 수 있어 저장할 때 다시 본다. 규칙이 server-only 라 스키마가 아니라 여기서 한다
 */
export function assertItemLinksAllowed(
  item: { readonly productUrl?: string | undefined; readonly imageUrl?: string | null | undefined },
  pathPrefix = '',
): void {
  const details: FieldError[] = []
  if (item.productUrl !== undefined && hasUserinfo(item.productUrl)) {
    details.push({ path: `${pathPrefix}productUrl`, code: URL_NOT_ALLOWED_CODE })
  }
  if (typeof item.imageUrl === 'string' && !checkUrlRules(item.imageUrl).ok) {
    details.push({ path: `${pathPrefix}imageUrl`, code: URL_NOT_ALLOWED_CODE })
  }
  if (details.length > 0) throw new AppError('VALIDATION_FAILED', details)
}

/** 저장소에 함께 넘길 이미지 연결. `imageUploadId` 가 없으면 연결을 건드리지 않는다 */
export type ImageLink = { readonly imageUploadId?: string | null }

/**
 * 이미지 연결을 확인하고 저장한다(image-upload I15). `imageUrl` 이 우리 저장소의 주소면 본인이 올린 것이어야 하고, 아니면 400 `not_allowed`.
 * 확인과 저장 사이에 그 파일이 지워지기로 정해진 경우도 같은 400 이다
 */
export async function saveWithImageLink<T>(
  userId: string,
  imageUrl: string | null | undefined,
  save: (link: ImageLink) => Promise<T>,
  pathPrefix = '',
): Promise<T> {
  try {
    if (imageUrl === undefined) return await save({})
    return await save({
      imageUploadId: imageUrl === null ? null : await findOwnUploadId(userId, imageUrl),
    })
  } catch (error) {
    if (!(error instanceof UploadUnavailableError)) throw error
    throw new AppError('VALIDATION_FAILED', [
      { path: `${pathPrefix}imageUrl`, code: URL_NOT_ALLOWED_CODE },
    ])
  }
}

/**
 * id 하나로 위시리스트나 아이템을 `find` 로 읽는다. 비로그인 → 401(있는지 없는지 알려주기 전에), 없는 id·UUID 가 아닌 id → 404(W19).
 * 소유자 판정은 하지 않는다 — 부르는 쪽이 `requireOwner`·`requireOwnerOrAdmin` 중 하나를 이어서 부른다
 */
export async function loadExisting<T>(
  requester: Requester,
  id: string,
  find: (id: string) => Promise<T | null>,
): Promise<T> {
  requireUser(requester)
  const row = isUuid(id) ? await find(id) : null
  if (row === null) throw new AppError('NOT_FOUND')
  return row
}
