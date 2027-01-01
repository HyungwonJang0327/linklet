import 'server-only'

import { requireUser, type Requester } from '@/features/auth'
import { AppError, type FieldError } from '@/shared/lib/api-error'
import { checkUrlRules } from '@/shared/lib/safe-fetch'
import { isUuid, URL_NOT_ALLOWED_CODE } from '@/shared/lib/validation'

// 위시리스트·아이템 서비스가 같이 쓰는 앞단 검사.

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
