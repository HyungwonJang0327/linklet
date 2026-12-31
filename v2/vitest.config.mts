import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// decisions/testing.md — 단위·통합은 소스 옆 *.test.ts, 커버리지 80%는 T4 대상에만
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // `import 'server-only'` 는 기본 조건에서 throw 한다(react-server 조건에서만 빈 모듈).
      // 테스트는 서버 코드이므로 패키지가 제공하는 빈 모듈로 바꿔 끼운다.
      'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    // 통합 테스트 DB URL 덮기 + 비로컬 DB 가드 (decisions/testing.md T10) — 두 project 가 상속한다
    setupFiles: ['./vitest.setup.ts'],
    // project 세 개 (decisions/testing.md T5·T11·T14). 이 설정은 컨테이너가 되고 테스트는 project 가 돈다.
    // - unit: 통합·시간 예산 파일을 뺀 전부, 파일 병렬(기본)
    // - integration: `*.integration.test.ts` 만, 파일 직렬 — 각 파일이 beforeEach 에서 테스트 DB 전체를 TRUNCATE 하므로
    //   병렬이면 서로 지운 데이터를 본다. globalSetup(migrate deploy)은 DB 를 쓰는 이 project 에만 둬 한 번만 돈다
    // - budget: 실행 시간 상한을 재는 테스트. 커버리지 계측·다른 파일과의 경쟁이 시간을 3~5배 늘려 CI 에서 흔들렸다(T14) —
    //   test:coverage 는 unit·integration 만 돌리고, 이 project 는 test:budget 으로 계측 없이 따로 돈다
    // extends 는 기본 true — root 의 resolve.alias·environment·setupFiles 를 그대로 받는다
    projects: [
      {
        test: {
          name: 'unit',
          // prisma/lib 는 CLI·스크립트·테스트가 공유하는 순수 모듈(로컬 DB 가드) — 소스 옆 테스트(T6)를 포함한다
          include: ['src/**/*.test.ts', 'prisma/lib/**/*.test.ts'],
          exclude: ['**/node_modules/**', '**/*.integration.test.ts', '**/time-budget.test.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['src/**/*.integration.test.ts'],
          fileParallelism: false,
          // 테스트 DB 에 prisma migrate deploy 자동 적용 — 메인 프로세스 1회, DB 가 안 떠 있으면 안내만(CI 는 LINKLET_REQUIRE_TEST_DB=1 로 실패)
          globalSetup: ['./vitest.global-setup.mts'],
        },
      },
      {
        test: {
          name: 'budget',
          include: ['src/**/time-budget.test.ts'],
        },
      },
    ],
    // 커버리지는 root 전용 옵션 — test:coverage 가 고른 unit·integration 을 합쳐 계산한다
    coverage: {
      provider: 'v8',
      include: [
        'src/shared/lib/**/*.ts',
        'src/features/*/schema.ts',
        // 서비스와 그 앞뒤(앞단 검사·DTO 변환)를 파일로 나눈 기능 포함(testing T4)
        'src/features/*/server/{service,*-service,guards,dto-mapper}.ts',
        // 파서처럼 서비스 밖에 둔 도메인 로직 폴더(testing T4, 2026-12-12 추가)
        'src/features/*/server/parser/**/*.ts',
      ],
      exclude: ['**/*.test.ts'],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
      reporter: ['text', 'json-summary', 'html'],
    },
  },
})
