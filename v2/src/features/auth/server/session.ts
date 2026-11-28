import 'server-only'

import { getSessionCookie } from 'better-auth/cookies'

import { auth, type AuthSession } from '@/server/auth'
import { logger } from '@/server/logger'

// 서버 세션 조회 — FEATURES F08 (F09 라우트 보호·F10 권한 판정이 이 함수를 쓴다). 호출자는 `await headers()` 를 넘긴다(Next 16 — 요청 API 는 비동기).
// - 세션 쿠키가 없으면 DB 에 가지 않는다(getSessionCookie 는 쿠키 존재만 본다 — 검증은 아래 auth.api.getSession 이 DB 로 한다)
// - 조회 실패(DB 다운 등)는 비로그인으로 취급하고 unexpected 로 기록한다 — 세션 조회 때문에 공개 화면이 깨지면 안 된다.
//   로그인 필요 화면의 "비로그인 → 로그인으로" 처리는 F09 가 결정한다
// - disableRefresh: 서버 읽기는 세션을 연장하지 않는다(DB 쓰기·Set-Cookie 없음). 기본 동작은 생성 1일 뒤 getSession 이 expiresAt 을 갱신하고
//   쿠키를 다시 내리려 하는데, Server Component 에서는 nextCookies 가 cookies().set 실패를 조용히 삼켜 DB 만 늘어나고 쿠키는 그대로였다
//   (better-auth integrations/next-js.mjs, security-reviewer 2026-11-28 Info 8). 연장은 클라이언트 useSession 이 부르는 /api/auth/get-session
//   Route Handler 가 맡는다(쿠키를 내릴 수 있는 곳) — 사용자 결정 2026-11-28
export async function getSession(requestHeaders: Headers): Promise<AuthSession | null> {
  if (getSessionCookie(requestHeaders) === null) return null
  try {
    return await auth.api.getSession({ headers: requestHeaders, query: { disableRefresh: true } })
  } catch (error) {
    logger.unexpected(error, { route: 'auth.getSession' })
    return null
  }
}
