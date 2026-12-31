import 'server-only'

import { requireUser, type Requester } from '@/features/auth'
import { AppError } from '@/shared/lib/api-error'
import { checkUrlRules } from '@/shared/lib/safe-fetch'
import { isUuid, URL_NOT_ALLOWED_CODE } from '@/shared/lib/validation'

// 위시리스트·아이템 서비스가 같이 쓰는 앞단 검사.

/**
 * 저장할 이미지 주소가 내부망 주소·userinfo·비표준 포트면 400 `not_allowed`(W3, 보안 M-3). 보는 사람의 브라우저가 그대로 요청하는 값이다.
 * 미리보기가 이미 거르지만 클라이언트가 직접 보낼 수 있어 저장할 때 다시 본다. 규칙이 server-only 라 스키마가 아니라 여기서 한다.
 */
export function assertImageUrlAllowed(imageUrl: string | null | undefined, path: string): void {
  if (imageUrl === null || imageUrl === undefined || checkUrlRules(imageUrl).ok) return
  throw new AppError('VALIDATION_FAILED', [{ path, code: URL_NOT_ALLOWED_CODE }])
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
