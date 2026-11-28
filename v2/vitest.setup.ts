import { assertLocalDatabaseUrl } from './prisma/lib/local-db.mts'
import { testDatabaseUrl } from './prisma/lib/test-db-url.mts'
import { TEST_DUMMY_BETTER_AUTH_SECRET } from './src/shared/config/dummy-secrets'

// Vitest 공통 setup — 모든 테스트 파일 앞에서 1회 실행 (vitest.config.mts setupFiles)
// 통합 테스트 DB 는 별도 키 없이 `DATABASE_URL`·`DATABASE_URL_UNPOOLED` 를 로컬 테스트 DB 로 덮는다 (decisions/testing.md T10, 사용자 결정 2026-11-14).
// 값은 docker-compose.yml 의 더미 고정값(시크릿 아님). 포트는 compose 와 같은 LINKLET_TEST_DB_PORT 로 바꿀 수 있다.
// 조립은 prisma/lib/test-db-url.mts — globalSetup(마이그레이션 적용)과 같은 함수를 써서 두 컨텍스트가 같은 DB 를 가리킨다.
// 가드: 덮기 전에 이미 들어 있는 접속 문자열의 호스트가 로컬이 아니면 즉시 실패 — 테스트가 dev·운영 DB 에 붙는 일을 막는다.
// 판정은 prisma.config.ts·scripts/db-migrate.mts 와 같은 모듈(prisma/lib/local-db.mts). 우회 없음.
// 어떤 경우에도 값은 출력하지 않는다(키 이름·판정만). 이 파일은 ESLint process.env 금지 규칙의 예외 목록에 있다.

const DB_URL_KEYS = ['DATABASE_URL', 'DATABASE_URL_UNPOOLED'] as const

for (const key of DB_URL_KEYS) {
  assertLocalDatabaseUrl(key, process.env[key], {
    hint: 'Refusing to run tests against it. Unset it or point it at 127.0.0.1.',
  })
}

const testDbUrl = testDatabaseUrl(process.env.LINKLET_TEST_DB_PORT)

// NODE_ENV 는 Next 타입에서 readonly 라 Object.assign 으로 넣는다. Vitest 가 이미 'test' 로 두지만 셸 값에 흔들리지 않게 고정한다
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: testDbUrl,
  DATABASE_URL_UNPOOLED: testDbUrl,
  // env 스키마의 필수 키 — 테스트는 자기 호출을 하지 않으므로 더미 http URL
  NEXT_PUBLIC_APP_URL: 'http://linklet.test',
  // 인증 필수 키(F08) — 더미. 테스트는 Google 에 가지 않는다(signIn.social 미호출). 시크릿 아님(값은 src/shared/config/dummy-secrets.ts)
  BETTER_AUTH_SECRET: TEST_DUMMY_BETTER_AUTH_SECRET,
  GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.example',
  GOOGLE_CLIENT_SECRET: 'test-only-google-client-secret',
})
