import 'server-only'

import type { Logger } from './logger'

// Better Auth 로그 → server/logger. auth.ts 의 `logger.log` 에 건다.
// Better Auth 메시지는 영어 고정 문구라 개인정보가 없고, 추가 인자(args)는 버린다(auth.ts 규약).
//
// 하나만 예외: 클라이언트 IP 를 못 구했다는 경고는 운영에서 로그인 빈도 제한이 **전 사용자 공유 버킷**이 됐다는 뜻이다
// (decisions/link-preview.md R8, security-reviewer 2026-12-12 M-2). warn 줄은 누가 읽어야 발견되므로
// `logger.unexpected` 로 올려 Sentry 이벤트가 되게 한다. SDK 는 이 경고를 프로세스(인스턴스)마다 한 번만 남긴다.

/** SDK 경고의 앞부분 — Better Auth 1.7.27 `api/rate-limiter`. 문구가 바뀌면 auth-ip-production 통합 테스트가 잡는다 */
export const CLIENT_IP_UNRESOLVED_WARNING = 'Rate limiting could not determine a client IP'

/** Sentry 에 보낼 고정 이벤트. 메시지에 요청 정보는 없다 */
export class ClientIpUnresolvedError extends Error {
  override name = 'ClientIpUnresolvedError'

  constructor() {
    super(
      'Better Auth could not resolve a client IP; rate limiting falls back to a shared bucket per path (decisions/link-preview.md R8)',
    )
  }
}

/** Better Auth `logger.log` 자리에 넣을 함수. level 은 SDK 의 로그 수준 문자열 */
export function createAuthLog(logger: Logger): (level: string, message: string) => void {
  return (level, message) => {
    if (level === 'warn' && message.startsWith(CLIENT_IP_UNRESOLVED_WARNING)) {
      logger.unexpected(new ClientIpUnresolvedError())
      return
    }
    if (level === 'error') logger.error('auth.sdk', { message })
    else if (level === 'warn') logger.warn('auth.sdk', { message })
    else logger.info('auth.sdk', { message })
  }
}
