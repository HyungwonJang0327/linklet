import 'server-only'

import * as z from 'zod/mini'

import { KNOWN_DUMMY_SECRETS } from './dummy-secrets'
import { emptyToUndefined, failInvalidEnv } from './env-failure'

// 서버 환경변수 스키마 — CLAUDE.md §4-2 입력 검증, FEATURES F01, decisions/architecture.md(shared/config/env.ts)
// 모듈 로드 시 1회 파싱한다. 부팅 연결은 src/instrumentation.ts 의 register() 가 이 모듈을 import 하는 것.
// 클라이언트 코드는 이 파일을 import 하지 않는다 (server-only). 브라우저에서 쓰는 NEXT_PUBLIC_* 는 ./env.client.ts.
//
// 필수 시점:
//   - 지금: NODE_ENV · NEXT_PUBLIC_APP_URL · DATABASE_URL · DATABASE_URL_UNPOOLED(Phase 1) · BETTER_AUTH_SECRET · GOOGLE_CLIENT_ID · GOOGLE_CLIENT_SECRET(F08)
//   - 해당 기능 이식 때 `z.optional(...)` 을 벗겨 필수로 바꾼다: F26(GA)
//   - R2(F20) 는 배포된 앱에서만 필수 — CI·E2E 는 저장소 없이 부팅한다. 일부만 있으면 어디서든 실패(아래 규칙)
//   - Sentry 는 계속 optional(error-handling E5, 2026-11-23): DSN 없으면 SDK 가 조용히 꺼져 CI·E2E·로컬이 더미 DSN 없이 같은 코드
// 형식: URL 은 z.url(프로토콜 제한), 시크릿류는 "비어 있지 않음"까지만 (길이·엔트로피 검사 없음).
// 값은 검증만 하고 어디에도 출력하지 않는다 — 실패 출력은 키 이름·issue code 만 (env-failure.ts).

/** `.env.example` 의 키 목록과 같아야 한다 (env.test.ts 가 확인). NODE_ENV 는 Next 가, VERCEL_ENV 는 Vercel 이 설정하므로 example 에 없다 */
export const SERVER_ENV_KEYS = [
  'NODE_ENV',
  'VERCEL_ENV',
  'NEXT_PUBLIC_APP_URL',
  'DATABASE_URL',
  'DATABASE_URL_UNPOOLED',
  'BETTER_AUTH_SECRET',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
  'R2_PUBLIC_BASE_URL',
  'NEXT_PUBLIC_SENTRY_DSN',
  'SENTRY_AUTH_TOKEN',
  'NEXT_PUBLIC_GA_MEASUREMENT_ID',
  'LINKLET_E2E',
] as const

type ServerEnvKey = (typeof SERVER_ENV_KEYS)[number]

const R2_KEYS = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
  'R2_PUBLIC_BASE_URL',
] as const satisfies readonly ServerEnvKey[]

const nonEmpty = z.string().check(z.minLength(1))
const httpUrl = z.url({ protocol: /^https?$/ })
/** postgresql:// 또는 postgres:// 접속 문자열 — 형식만 본다. 연결은 server/db.ts(F02) */
const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ })

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  /** Vercel 이 넣는 배포 종류. Vercel 밖에서는 없다. 이미지 저장 폴더를 나눈다(image-upload I7) */
  VERCEL_ENV: z.optional(z.enum(['production', 'preview', 'development'])),
  /** 자기 호출·외부에 알리는 앱 URL. 로컬 포트 하드코딩 금지 (2026-11-10 기준선: 기존 앱은 localhost:3000 고정) */
  NEXT_PUBLIC_APP_URL: httpUrl,
  /** 런타임(pooled) — decisions/db-migration.md */
  DATABASE_URL: postgresUrl,
  /** Prisma CLI(unpooled) */
  DATABASE_URL_UNPOOLED: postgresUrl,

  // 인증(F08, server/auth.ts) — 필수. Better Auth 의 baseURL 은 NEXT_PUBLIC_APP_URL 하나에서 가져온다(BETTER_AUTH_URL 키 없음 — 두 URL 이
  // 어긋나 redirect_uri_mismatch 가 나는 사고를 막는다 — 사용자 결정 2026-11-23, decisions/tech-stack.md Better Auth)
  // 32자 미만이면 거부(security-reviewer 2026-11-12) — `openssl rand -base64 32` 는 44자
  BETTER_AUTH_SECRET: z.string().check(z.minLength(32)),
  GOOGLE_CLIENT_ID: nonEmpty,
  GOOGLE_CLIENT_SECRET: nonEmpty,

  // 이미지 저장소(F20, server/storage.ts) — 배포된 앱에서 필수, 일부만 있으면 실패(R2_KEYS 규칙)
  /** 32자리 계정 ID 만 — 주소 전체(`https://….r2.cloudflarestorage.com`)를 넣는 실수를 부팅 때 잡는다 */
  R2_ACCOUNT_ID: z.optional(z.string().check(z.regex(/^[0-9a-f]{32}$/))),
  R2_ACCESS_KEY_ID: z.optional(nonEmpty),
  R2_SECRET_ACCESS_KEY: z.optional(nonEmpty),
  R2_BUCKET: z.optional(nonEmpty),
  R2_PUBLIC_BASE_URL: z.optional(httpUrl),

  // F06 Sentry 연결 때 필수로 (DSN 은 클라이언트에도 노출 — env.client.ts 와 같은 규칙)
  NEXT_PUBLIC_SENTRY_DSN: z.optional(httpUrl),
  SENTRY_AUTH_TOKEN: z.optional(nonEmpty),

  // F26 공유 페이지 GA — 운영에서만 설정하므로 계속 optional 일 수 있다
  NEXT_PUBLIC_GA_MEASUREMENT_ID: z.optional(nonEmpty),

  // E2E 전용 (F06, error-handling E4) — '1' 이면 app/[locale]/e2e/throw 가 일부러 렌더 에러를 던지고 e2e/protected·admin/e2e/probe 가 열린다.
  // playwright.config.ts 의 webServer 만 켠다. CI 빌드·Vercel 에는 없다 → 운영에서는 그 라우트가 404. 값은 '1' 만 허용.
  // 운영(production + 비로컬 호스트)에 들어가면 부팅 실패 — 아래 규칙(비로그인 공개 500 생성기가 Sentry 예산을 태운다, security-reviewer 2026-11-28)
  LINKLET_E2E: z.optional(z.literal('1')),
} satisfies Record<ServerEnvKey, z.ZodMiniType>)

/** 로컬 호스트 — 운영 빌드를 로컬에서 띄우는 E2E(playwright.config.ts, http://localhost:3002)·CI 빌드는 운영 규칙에서 뺀다 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function isLocalHost(url: string): boolean {
  return LOCAL_HOSTS.has(new URL(url).hostname)
}

function isLocalOrHttps(value: string | undefined): boolean {
  if (value === undefined) return true
  return new URL(value).protocol === 'https:' || isLocalHost(value)
}

/** 진짜 운영 — NODE_ENV=production 이고 앱 URL 이 로컬 호스트가 아니다. 로컬 운영 빌드(E2E·CI 빌드)는 false */
function isDeployedProduction(data: { NODE_ENV: string; NEXT_PUBLIC_APP_URL: string }): boolean {
  return data.NODE_ENV === 'production' && !isLocalHost(data.NEXT_PUBLIC_APP_URL)
}

/**
 * 운영 규칙 — 로컬 호스트는 예외
 * - NODE_ENV=production 이면 외부에 알리는 URL 은 https 여야 한다(security-reviewer 2026-11-12, F08) —
 *   Better Auth 는 baseURL 이 https 일 때만 Secure 쿠키를 쓰고, 공유 링크·이미지 URL 이 http 면 혼합 콘텐츠다
 * - 진짜 운영(비로컬 호스트)이면 E2E 전용 스위치 LINKLET_E2E 는 없어야 한다(security-reviewer 2026-11-28 Low 3)
 * - 진짜 운영이면 BETTER_AUTH_SECRET 이 공개 리포의 더미 값(dummy-secrets.ts)이면 안 된다 — 서명 쿠키 위조 가능(Low 4)
 * - 진짜 운영이면 R2 설정이 있어야 한다(F20). 환경과 상관없이 R2 키는 전부 있거나 전부 없어야 한다 — 빠진 키 이름을 알려준다
 */
const serverEnvSchemaWithRules = serverEnvSchema.check(
  ...R2_KEYS.map((key) =>
    z.refine<z.output<typeof serverEnvSchema>>(
      (data) =>
        data[key] !== undefined ||
        (!isDeployedProduction(data) && R2_KEYS.every((other) => data[other] === undefined)),
      { path: [key], error: 'all R2 keys are required together' },
    ),
  ),
  z.refine((data) => data.NODE_ENV !== 'production' || isLocalOrHttps(data.NEXT_PUBLIC_APP_URL), {
    path: ['NEXT_PUBLIC_APP_URL'],
    error: 'https required in production',
  }),
  z.refine((data) => data.NODE_ENV !== 'production' || isLocalOrHttps(data.R2_PUBLIC_BASE_URL), {
    path: ['R2_PUBLIC_BASE_URL'],
    error: 'https required in production',
  }),
  // Sentry DSN 은 실제로 항상 https 지만 외부 URL 규칙에서 빠져 있었다 — 일관성 (security-reviewer 2026-11-28 Info 11)
  z.refine(
    (data) => data.NODE_ENV !== 'production' || isLocalOrHttps(data.NEXT_PUBLIC_SENTRY_DSN),
    {
      path: ['NEXT_PUBLIC_SENTRY_DSN'],
      error: 'https required in production',
    },
  ),
  z.refine((data) => !isDeployedProduction(data) || data.LINKLET_E2E === undefined, {
    path: ['LINKLET_E2E'],
    error: 'must not be set in deployed production',
  }),
  z.refine(
    (data) => !isDeployedProduction(data) || !KNOWN_DUMMY_SECRETS.has(data.BETTER_AUTH_SECRET),
    {
      path: ['BETTER_AUTH_SECRET'],
      error: 'public dummy secret must not be used in deployed production',
    },
  ),
)

export type ServerEnv = Readonly<z.output<typeof serverEnvSchema>>

function loadServerEnv(): ServerEnv {
  // 서버는 런타임 process.env 를 읽으므로 키 목록으로 접근해도 된다 (정적 참조가 필요한 건 브라우저 인라인만)
  const source: Partial<Record<ServerEnvKey, string>> = {}
  for (const key of SERVER_ENV_KEYS) source[key] = emptyToUndefined(process.env[key])

  const result = z.safeParse(serverEnvSchemaWithRules, source)
  if (!result.success) failInvalidEnv('server', result.error.issues)
  return Object.freeze(result.data)
}

/** 검증을 통과한 서버 환경변수. 서버 코드는 `process.env` 대신 이 객체를 쓴다 */
export const env: ServerEnv = loadServerEnv()
