import 'server-only'

import { betterAuth } from 'better-auth'
import { prismaAdapter } from 'better-auth/adapters/prisma'
import { nextCookies } from 'better-auth/next-js'
import { admin } from 'better-auth/plugins'

import { env } from '@/shared/config/env'

import { createAuthLog } from './auth-logger'
import { db } from './db'
import { logger } from './logger'

// Better Auth 인스턴스 — **이 파일 한 곳**. FEATURES F08(Google 로그인·로그아웃), decisions/tech-stack.md "Better Auth", architecture.md(server/auth).
// 라우트는 app/api/auth/[...all]/route.ts 가 toNextJsHandler 로 노출한다. 세션 조회는 features/auth/server(F08·F09·F10)가 auth.api 를 감싼다.
//
// 사용자 결정 2026-11-23 (worklog):
//   - 세션 수명 3일·하루마다 연장 — 기존 앱(NextAuth maxAge 3d·updateAge 1d)과 같은 값. FEATURES 근거 없이 바꾸지 않는다
//   - baseURL 은 NEXT_PUBLIC_APP_URL 하나 — BETTER_AUTH_URL 키 없음(두 URL 이 어긋나는 redirect_uri_mismatch 사고 방지)
//   - Google prompt: select_account — 기존 NextAuth 기본값(consent, 매번 동의 화면)에서 계정 선택만으로(처분 "개선")
//   - cookieCache 끔 — 요청마다 DB 세션 조회. F32 "다른 기기 모두 로그아웃" 이 즉시 반영된다
// 규약:
//   - ID: generateId:false → DB 의 `@default(uuid(7))` 이 전 테이블 한 방식(db-migration M5). 어댑터 provider 는 postgresql
//   - admin 플러그인: User.role("user"|"admin")·banned·banReason·banExpires, Session.impersonatedBy — F10·F33 판정의 근거 데이터. 판정 코드는 features/auth
//   - nextCookies 는 **마지막 플러그인** — Server Action 에서 Set-Cookie 를 Next 쿠키 API 로 옮긴다(better-auth Next.js 통합 문서)
//   - 텔레메트리 끔. 로그는 server/logger 로만(색·포맷 없는 한 줄 JSON) — Better Auth 메시지는 영어 고정 문구라 개인정보가 없고 args 는 버린다
//   - 요청 빈도 제한: 기본값(운영에서만 켜짐, 메모리 저장). DB 저장(`rateLimit.storage: 'database'`)과 rateLimit 테이블은 F12 에서
//   - impersonation 끔(disabledPaths → 404): admin 플러그인이 기본 노출하는 `/admin/impersonate-user` 는 관리자에게 남의 세션을
//     1시간 발급한다. 그 세션은 toRequester 가 그 사용자 본인으로 판정하므로 "관리자는 제재만"(authorization P3)이 라이브러리 기본값에
//     우회된다 — 끈다(security-reviewer 2026-11-28 Medium 1, 사용자 결정 2026-11-28, authorization P8). HTTP 경로만 막히고
//     서버 코드의 auth.api.impersonateUser 는 남지만 우리 코드는 호출하지 않는다
//   - 사용자 삭제 끔(`/admin/remove-user`): 사용자만 지우면 올린 사진이 R2 에 공개된 채 남는다 — 파일까지 지우는 기능을 만들 때 그 기능으로 한다
//     (authorization P10, image-upload I11)
//   - 시크릿·클라이언트 ID 는 검증된 env 에서만. 어디에도 출력하지 않는다

const DAY_SECONDS = 60 * 60 * 24

/**
 * `/api/auth/*` 요청 빈도 제한 — FEATURES F12, decisions/link-preview.md R5.
 * - 저장은 DB(`rate_limits`): 서버리스 인스턴스는 메모리를 공유하지 않아 기본값(memory)이면 인스턴스마다 따로 센다
 * - 창·횟수는 Better Auth 기본값 그대로(10 초 100 회, `/sign-in*`·`/sign-up*` 등은 10 초 3 회) — 여기서 정하지 않는다
 * - `enabled` 도 기본값: **운영(NODE_ENV=production)에서만 켜진다**. 개발·단위 테스트에서는 꺼져 있다
 * - 초과 응답은 Better Auth 가 만든다: 429 `{ message }` + `X-Retry-After`(초). 우리 `{ error }` 모양이 아니다(api-response 예외, R2·R6)
 * - 다른 경로(`/api/link-previews` 등)에는 적용되지 않는다
 */
export const AUTH_RATE_LIMIT = { storage: 'database' } as const

/**
 * 요청 빈도 제한의 클라이언트 IP — decisions/link-preview.md R8 (security-reviewer 2026-12-12 M-2).
 * - Better Auth 기본값과 같은 `x-forwarded-for` 를 **이유와 함께 명시**한다: Vercel 은 이 헤더를 덮어쓰고 외부 값을 전달하지 않는다(위조 방지)
 * - Better Auth 는 주소가 정확히 1개일 때만 믿는다. 없거나 여러 개면 IP 를 모르고, 운영에서는 경로마다 **전 사용자 공유 버킷**이 된다
 *   (`/sign-in*` 10 초 3 회면 로그인 전역 잠금) — 그 경고는 logger 연결에서 Sentry 로 올린다
 * - `x-vercel-forwarded-for` 는 쓰지 않는다: 클라이언트 값을 덮어쓴다는 문서가 없어, 위조되면 제한이 무력화된다(R8 기각)
 * - Vercel 앞에 프록시를 두면 `trustedProxies` 와 함께 다시 정한다
 */
export const AUTH_IP_ADDRESS = { ipAddressHeaders: ['x-forwarded-for'] }

export const auth = betterAuth({
  baseURL: env.NEXT_PUBLIC_APP_URL,
  secret: env.BETTER_AUTH_SECRET,
  database: prismaAdapter(db, { provider: 'postgresql' }),
  socialProviders: {
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      prompt: 'select_account',
    },
  },
  session: {
    expiresIn: 3 * DAY_SECONDS,
    updateAge: DAY_SECONDS,
    cookieCache: { enabled: false },
  },
  advanced: {
    database: { generateId: false },
    ipAddress: AUTH_IP_ADDRESS,
  },
  rateLimit: AUTH_RATE_LIMIT,
  telemetry: { enabled: false },
  disabledPaths: ['/admin/impersonate-user', '/admin/stop-impersonating', '/admin/remove-user'],
  logger: {
    disableColors: true,
    level: 'warn',
    // 클라이언트 IP 실패 경고만 Sentry 로(R8), 나머지는 auth.sdk 한 줄 — server/auth-logger
    log: createAuthLog(logger),
  },
  plugins: [admin(), nextCookies()],
})

/** 서버에서 쓰는 세션 형태 — auth.api.getSession 의 반환(user 에 role·banned 등 admin 플러그인 필드 포함) */
export type AuthSession = typeof auth.$Infer.Session
