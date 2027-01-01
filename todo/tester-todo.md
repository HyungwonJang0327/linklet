# tester todo

> 규칙은 `todo/README.md`. Phase 전체는 `mvp-todo.md`. Phase 2 이후는 Phase 1 완료 시 세분화한다.
> 에이전트 정의: `.claude/agents/tester.md`

## Phase 0 — 기준선

기존 앱(루트) 코드는 수정하지 않는다. 대상: `next start -p 3001` 로 띄운 기존 앱. 실행 DB·실행 방식은 `decisions/testing.md` T8.

- [x] 기준선 DB·기존 앱 실행 스크립트 (2026-11-08, c3d5f77) — `v2/e2e/baseline/` 에 전용 Docker 컨테이너 기동·`db push`(루트 prisma 6 CLI, 로컬 접속 문자열만), 기존 앱 env 래퍼(키 전부 로컬·더미 지정, 빠진 키 있으면 중단), 빌드·`next start -p 3001`, 종료 후 정리
  - 완료 조건: 스크립트 한 번으로 기존 앱이 로컬 DB로 뜨고 `/api/health` healthy, 운영·dev 접속 문자열이 프로세스 env에 없음을 스크립트가 검사 / 커밋: `test(config): 기존 앱 기준선 실행 스크립트 추가`
- [x] 기준선 E2E Playwright project 추가 (2026-11-08, 82afa98 — `BASELINE=1` 모드, `test:e2e:baseline`, 스모크 3건 통과) — `v2/e2e/baseline/`, baseURL `http://localhost:3001`, 기본 `pnpm test:e2e` 에서 제외
  - 완료 조건: `pnpm exec playwright test --project=baseline` 이 동작, `pnpm test:e2e` 영향 없음 / 커밋: `test(config): 기존 앱 기준선 E2E project 추가`
- [x] 비로그인 흐름 (2026-11-10, c60db4b 시드 + 98154a8 spec 12건) — 랜딩, 공유 페이지 열람(제목·아이템·상품 링크), 비공개 위시리스트 접근, 없는 경로
  - 완료 조건: 기존 앱에서 통과. 알려진 버그(H1 `/w/w/`, `/login` 404, 없는 shareUrl 200, 비로그인 `/api/wishlists` 200, 공유 API 비브라우저 UA 403 — 2026-11-08 실측)는 현재 동작으로 고정하고 주석에 FEATURES ID / 커밋: `test(share): 기존 앱 공유 페이지 기준선 E2E` / FEATURES: F23–F25
- [x] 로그인 흐름 (2026-11-10, 99f7550 시드 + 26a82eb spec 16건, 31 passed) — 세션 주입 → 위시리스트 생성 → 아이템 수동 추가 → 수정·받음 표시·삭제
  - 완료 조건: 기존 앱에서 통과 / 커밋: `test(wishlist): 기존 앱 핵심 흐름 기준선 E2E` / FEATURES: F13–F17, F19, F21
- [x] 메타데이터 파서 정답 fixture (2026-11-10, 855b4a7 — 12쌍, 결함 16개 기록) — 쇼핑몰 HTML 저장본 + 기존 파서 출력 JSON 쌍 (수집 스크립트는 네트워크 없이 기존 파서만 실행)
  - 완료 조건: `v2/src/features/link-preview/server/__fixtures__/` 에 쌍, 사이트 종류(OG·JSON-LD·셀렉터)별 1개 이상 / 커밋: `test(link-preview): 기존 파서 정답 fixture 추가` / FEATURES: F18

## Phase 1

- [ ] `secret-scan.yml` 에 주 1회 전체 이력 스캔(schedule) 추가 — H13 해결로 전체 스캔이 통과하게 됨 (2026-09-28 보류 사유 해소)
  - 완료 조건: 수동 실행(workflow_dispatch)으로 전체 이력 통과 확인 / 커밋: `ci(ci): 주간 전체 이력 시크릿 스캔 추가`

- [ ] `src/shared/lib/log-format.ts:2` 미사용 import `MESSAGE_MAX_LENGTH` 제거 — lint warning 1건(2026-11-14 migrator 발견) / 커밋: `refactor(api): 미사용 import 제거`
- [ ] `src/instrumentation.ts` 의 `process.exit`/`exitCode` 가 Turbopack Edge 번들에서 "Ecmascript file had an error" 경고 2건(빌드는 성공, 2026-11-14 발견) — `NEXT_RUNTIME` 분기 뒤 동적 import 로 옮길지 경고 허용할지 / 커밋: `fix(config): instrumentation Edge 번들 경고 제거`
- [ ] `scripts/db-migrate.mts` 검증 — 프로세스 spawn 중심이라 단위 테스트 없음(2026-11-14). 인자 파싱·새 폴더 탐색을 순수 함수로 빼 테스트하거나, CI service container 에서 스모크(임시 모델 → `db:migrate` → down.sql → `migrate deploy`) 잡 검토 / 커밋: `test(db): db:migrate 래퍼 스모크`
- [ ] `v2/tsconfig.json` 에 `typeRoots: ["./node_modules/@types"]` 검토 — 루트(기존 앱)의 `node_modules/@types/*` 가 상위 폴더 탐색으로 v2 타입 검사에 섞인다. 2026-12-12 실측: 루트 `@types/cheerio`(0.22) 때문에 로컬에서만 `import type { CheerioAPI } from 'cheerio'` 가 실패(CI 는 루트 node_modules 가 없어 통과). 지금은 `parser/dom.ts` 가 `ReturnType<typeof load>` 로 피했다. `parser/bounded-load.ts`(2026-12-12)도 `load` 를 `treeAdapter` 옵션·Document 인자로 부르려고 시그니처를 캐스트했다 — 격리하면 둘 다 정리. 로컬·CI 타입 검사 결과가 갈릴 수 있는 구조라 격리 여부 사용자 결정 / 커밋: `chore(config): v2 타입 검사에서 루트 @types 격리`
- [ ] `eslint.config.mjs` globalIgnores 에 `coverage/**` 추가 — gitignore 된 커버리지 산출물이 lint warning 1건을 낸다(2026-11-11 migrator 발견) / 커밋: `chore(config): 커버리지 산출물을 lint 대상에서 제외`
- [x] 첫 단위 테스트가 생기면 `v2/vitest.config.mts` 의 `passWithNoTests: true` 제거 (2026-11-12, 0e93f66 — F07 헬퍼 커밋에서 처리) — 완료 조건: 설정에서 제거 후 `pnpm test` 통과 / 커밋: `chore(config): Vitest passWithNoTests 제거`
- [x] CI build step 에 더미 env (2026-11-15 — 예상보다 먼저 터짐: 첫 route `/api/health` 가 `server/db` → `shared/config/env` 를 import 하자 `next build` 의 page data 수집이 서버 env 검증에서 실패(PR #13 CI). `NEXT_PUBLIC_APP_URL` 뿐 아니라 `DATABASE_URL`·`DATABASE_URL_UNPOOLED` 도 더미 필요, build 는 production 이라 `?sslmode=verify-full` 필수. 닫힌 포트 5999 로 DB 접속 없음 확인) — 원문: 더미 `NEXT_PUBLIC_APP_URL`(예: `http://localhost:3002`) — `env.client.ts` 를 import 하는 첫 컴포넌트가 생기면 정적 프리렌더가 env 없이 실패 / 커밋: `ci(ci): 빌드 단계에 더미 공개 env 추가`
- [x] CI에 Docker Postgres service container + 통합 테스트 실행 (2026-11-22, 87fa51e service container + ae597fd `LINKLET_REQUIRE_TEST_DB=1` 로 미기동 시 실패. 로컬 실측: DB 있음 31 파일·463건 통과, 닫힌 포트+플래그 exit 1, 플래그 없음 2 파일 skip) — T5. 현재 `src/server/db.integration.test.ts` 는 5434 TCP 접속 실패 시 skip 되어 CI 에서 돌지 않는다(2026-11-14). service container 는 `linklet/linklet/linklet_test` 를 5434 로 노출하면 setup(`vitest.setup.ts`, T10)이 그대로 맞는다. 2026-11-15 이후 `vitest.global-setup.mts` 가 닿기만 하면 `migrate deploy` 를 자동 적용하므로 추가 코드 없음(컨테이너 포트가 5432 면 `LINKLET_TEST_DB_PORT=5432`)
  - 완료 조건: PR에서 DB 통합 테스트가 깨끗한 DB로 실행 / 커밋: `ci(ci): v2 CI에 테스트용 Postgres 추가`
- [x] 통합 테스트 파일 간 격리 (2026-11-23, b6d9306 — `test.projects` unit/integration 분리, integration 만 `fileParallelism:false`, testing T11. `poolMatchGlobs` 는 Vitest 5 에서 제거돼 선택지에서 제외) — Vitest 는 파일을 병렬(forks)로 돌리는데 통합 테스트는 `beforeEach` 에서 테스트 DB 전체를 TRUNCATE 한다(`server/test-db`). 현재 통합 파일 2개(`db.integration.test.ts` TRUNCATE / `api/health/route.integration.test.ts` 는 `SELECT 1` 만 — 테이블을 안 건드려 예외, 2026-11-15 병렬 3회 통과). **테이블을 읽거나 쓰는 통합 파일(F08 이후)을 만들기 전에** 반드시 결정: `*.integration.test.ts` 를 별도 project 로 `fileParallelism: false`, 또는 `poolMatchGlobs` 로 직렬. (2026-11-15 migrator 발견) / 커밋: `test(config): 통합 테스트 직렬 실행`
- [x] CI에 E2E 단계 추가 (2026-11-23, b07600f — 별도 `e2e` 잡, quality 와 병렬, `playwright install --with-deps chromium` + `pnpm test:e2e`, 실패 시 playwright-report artifact. 로컬 `CI=1` 실측 25건 통과. 시드 DB 는 붙이지 않았다 — DB 필요 E2E 연결 방식은 아래 F13 항목에서 결정, testing T12)
  - 완료 조건: PR에서 v2 E2E 실행·통과, 기준선 project는 제외 / 커밋: `ci(ci): v2 CI에 E2E 단계 추가`
- [ ] 에이전트 실기동 절차 규칙 — 2026-11-15 migrator 가 헬스 체크 실측 중 포트 3000 을 `lsof | xargs kill` 로 정리하다 **사용자의 dev 서버를 종료**시켰다. `.claude/agents/*.md` 공통 규칙에 "앱 기동 실측은 자기가 띄운 PID 만 종료, 포트가 이미 점유돼 있으면 그 서버를 그대로 쓰거나 다른 포트(`-p`)로 띄운다. 남의 프로세스 kill 금지" 추가 제안(사용자 승인 후 메인이 수정) / 커밋: `docs(agents): 실기동 절차 — 자기 프로세스만 종료`
- [ ] 로컬 `pnpm build` 안내 — `.env.local`(dev DB, sslmode 없음) 그대로는 `next build` 가 production TLS 가드에 걸려 실패한다(2026-11-15 발견, 11-17 재확인). README 에 "로컬 빌드는 CI 더미 env 3개를 명령행으로" 안내 또는 `build:local` 스크립트 중 하나 — 사용자 결정 / 커밋: `docs(readme): 로컬 빌드 env 안내` 또는 `chore(config): build:local 스크립트`
- [ ] 라우트 파일 삭제·이동 뒤 stale `.next/dev/types` — `next dev` 가 남긴 `.next/dev/types/validator.ts` 가 삭제된 `app/page.js`·`app/layout.js` 를 참조해 `tsc`·`next build` 가 실패(2026-11-18 F03 에서 실측, `next typegen` 은 `.next/types` 만 재생성). README 안내("typecheck 가 없는 파일을 가리키면 `.next/dev/types` 삭제") 또는 tsconfig include 에서 `.next/dev/types/**` 제외 검토 — 사용자 결정 / 커밋: `docs(readme): stale dev 타입 안내` 또는 `chore(config): tsconfig include 조정`
- [x] DB 가 필요한 E2E 의 DB 연결 방식 (2026-11-25, `7f3a362` E2E 서버 → 테스트 DB + globalSetup 시드, `6a6245a` signInAs, `1cccc72` health 200 고정 — testing T13, F13 보다 앞당겨 F09 세션 주입에서 해결) — 원문: 지금 Playwright webServer 는 닫힌 포트 더미 DB 라 `/api/health` E2E 가 503 경로로 통과한다(2026-11-18). 시드 DB(5434 `linklet_test` 또는 별도) 연결과 시드 주입 방식을 `decisions/testing.md` 에 결정
- [ ] 사전 테스트 "ko 는 기반 키만"(최상위 그룹 목록 고정)이 화면 키가 늘 때마다 수정 필요 — 기반 키 **포함** 여부만 검사하게 바꿀지(2026-11-19 migrator 발견) / 커밋: `test(i18n): 기반 키 포함 검사로 완화`
- [ ] Phase 1 커버리지 점검 — T4 대상 80%
  - 완료 조건: 보고서 수치, 미달 파일 목록 (커밋 없음)

## Phase 2

security-reviewer Phase 2 검토(2026-11-28) 후속 — 둘 다 **쓰기 E2E(Phase 4 F13 이후)가 생기기 전**에 처리한다(사용자 결정 2026-11-28: 지금은 읽기 E2E 만이라 미룸).

- [x] (2027-01-01 `983f2e8` — 쓰기 E2E 보다 늦게 처리됨. `.env.example` 에 있는 키를 빠뜨리면 실행 전에 실패) `playwright.config.ts` E2E 서버 env 가 `.env.local` 의 외부 서비스 키를 덮지 않는다 — `next build`·`next start` 는 `.env.local` 을 스스로 읽으므로 개발자 env 에 `SENTRY_AUTH_TOKEN` 이 생기면 로컬 `pnpm test:e2e` 빌드가 소스맵을 Sentry 에 업로드하고 `NEXT_PUBLIC_GA_MEASUREMENT_ID`·`R2_*` 도 E2E 서버에 섞인다(11-23 DSN 건과 같은 유형). `E2E_SERVER_ENV` 에 외부 키 전부 `''` 명시(빈 문자열은 env 모듈이 undefined 로 바꿈) + "새 외부 키가 생기면 추가" 규칙을 testing T13 에 / 커밋: `test(config): E2E 서버 env 가 외부 서비스 키를 비운다`
- [x] (2026-12-13, `f5ed101` — `false` 로 고정, 포트 점유 시 Playwright 가 "is already used" 로 실패) `playwright.config.ts` `reuseExistingServer: !CI` — 3002 에 다른 서버(예: 실제 `.env.local` 로 띄운 `next start`, dev DB)가 떠 있으면 globalSetup 은 테스트 DB 를 시드하고 **테스트는 그 서버에 붙는다**(globalSetup 로컬 가드는 Playwright 프로세스 env 만 본다). `false` 로 고정 또는 재사용 전 모드 확인(`/ko/e2e/throw` 가 500 이면 E2E 모드) / 커밋: `test(config): E2E 는 자기가 띄운 서버만 쓴다`

## Phase 3 — 링크 미리보기

migrator 가 코드와 함께 단위 테스트를 쓴다(T3). tester 는 **정답지와 공격 케이스**를 맡는다. 네트워크를 쓰는 테스트는 없다 — fetch·DNS lookup 전부 주입.

- [x] F18 fixture 동등성 테스트 (2026-12-12 — 메인이 파서 이식과 함께 작성, 12쌍 + 개수 확인 1건) — `features/link-preview/server/parser/parser.fixtures.test.ts`: `__fixtures__/*.html` 전부를 읽어 첫 줄 `fixture-url` 로 `parseLinkPreview` 실행, `*.expected.json` 과 `JSON.parse(JSON.stringify(result))` 비교. fixture 가 늘면 자동 포함(파일 글롭). 정답 갱신은 `decisions/link-preview.md` 결정 번호를 커밋 메시지에 / 커밋: `test(link-preview): 파서 fixture 동등성 12쌍` / FEATURES: F18
- [ ] F18 fixture 추가 — 결정 3 에서 고치는 결함마다 **결함을 드러내는 최소 fixture** 가 없으면 추가(예: `@graph` 는 있음, microdata `content` 는 `price-data-attribute` 가 있음, `원` 소실은 쇼핑몰 4종. 없는 것: 가격 범위 단독, 유럽식 콤마 + 통화 코드, `application/xhtml+xml`, 상대 URL 의 `<base href>`). `collect.mjs` 로 기존 파서 출력을 먼저 고정(기존 동작 기록) → 고친 뒤 정답 갱신 / 커밋: `test(link-preview): fixture 추가 — {이름}` / FEATURES: F18
- [x] (2026-12-12 — `safe-fetch/bypass.test.ts` 125건 전부 통과, 구현 결함 없음. S1 밖 특수 범위 7건은 `it.todo` + security-reviewer-todo) F11 SSRF 공격 케이스 표 — `shared/lib/safe-fetch/*.test.ts` 에 migrator 단위와 별도 파일로 "우회 시도" 모음: 10진·16진·8진 IP(`2130706433`·`0x7f000001`·`0177.0.0.1`), IPv4-mapped IPv6(`[::ffff:127.0.0.1]`), IPv6 축약·대괄호 변형, `localhost.`·대문자, userinfo `@` 트릭(`http://public@127.0.0.1`), DNS 가 공개 IP + 사설 IP 둘을 돌려주는 경우, 리다이렉트 2hop 뒤 사설, `Location` 이 상대 경로·`//host`·`file:`·`ftp:`, 포트 `:22`·`:6379`, 메타데이터 `169.254.169.254`, 길이 상한 직전·직후, `Content-Length` 거짓(실제 본문이 더 큼), 느린 응답(타임아웃 경계). 전부 **차단**이 정답, 공개 URL 몇 개는 허용 / 커밋: `test(link-preview): safe-fetch 우회 시도 모음` / FEATURES: F11
- [x] (2026-12-13, `d9a7602` — 사용자 결정: E2E 는 401·차단 400·형식 400 의 3건, 200 은 단위·통합. 로컬 허용 플래그는 두지 않음(S9). decisions/testing.md T13) F11·F18 E2E — 로그인(`signInAs`) 뒤 `POST /api/link-previews` 로 E2E 서버 자신의 공개 페이지(`http://localhost:3002/ko` — 로컬 호스트는 차단 대상이라 **E2E 에서만 허용할 방법이 결정 1 에 필요**: `LINKLET_E2E=1` 일 때 로컬 허용 vs E2E 는 API 통합 테스트로만) → 200 `{ data }`, 비로그인 401, 사설 URL 400 / 커밋: `test(link-preview): link-previews API E2E` / FEATURES: F11·F18 (결정에 따라 생략 가능)
- [x] (2026-12-12 — migrator 단위에서 이미 작성: 서비스 한도+1 → 429·`Retry-After`(`service.test.ts`·`route.test.ts`), Postgres 카운터 통합(`rate-limiter.integration.test.ts`), Better Auth 429·행 생성 통합(`auth-rate-limit.integration.test.ts`). 별도 커밋 없음) F12 429 스키마 테스트 — 결정 4 결과에 따라: 코드 측 제한이 있으면 한도+1 요청에서 429 `{ error: { code: 'RATE_LIMITED' } }` + `Retry-After` / Better Auth DB 저장은 `/api/auth/*` 에 창 안 연속 요청 → 429 와 `rateLimit` 행 생성 통합 / 커밋: `test(link-preview): 요청 빈도 제한 429` / FEATURES: F12
- [x] (2026-12-12 — 전체 98.24/95.52/98.14/99.08, 미달 없음. 파서 폴더를 T4 대상에 추가. 대상 밖 `server/rate-limiter.ts` 는 임시 측정 83/50/100/100 — 분기는 도달 불가 방어 코드) Phase 3 커버리지 — `shared/lib/safe-fetch`·`features/link-preview` 는 T4 대상(80%). `pnpm test:coverage` 수치와 미달 파일 보고 (커밋 없음)
- [x] (2026-12-13, `d9a7602` — 위 F11·F18 E2E 와 같은 작업. 세션 주입 → 400 `not_allowed` 로 세션·Postgres 빈도 제한 경로 확인) `POST /api/link-previews` 실제 세션 경로 확인(2026-12-12) — 라우트 테스트는 `getRequester` 를 mock 했다. E2E 세션 주입(testing T13)으로 로그인 200 / 비로그인 401 한 쌍. 외부 요청 대상은 로컬 fixture 서버가 필요한데 safe-fetch 는 사설 IP 를 막고 우회가 없다(S9) → 차단 주소 400 까지만 E2E 로 볼지 사용자 결정
- [x] (2026-12-12, `12b7fbf` — 사용자 결정: 예산 3초. 커버리지 실행 3회 통과) 파서 시간 예산 테스트가 커버리지 계측에서 불안정(2026-12-12 메인 발견) — `parser/time-budget.test.ts` 의 `형제 요소 2만 개` 가 `pnpm test:coverage`(CI `quality` 잡) 에서 1011~1097ms 로 1000ms 예산을 넘는다(5회 중 4회). `pnpm test` 는 통과. 0067421(예산 테스트 도입)부터 있었고 H5 연결 전·후 같다. 선택: 예산을 넉넉히(예: 3초 — 고치기 전 수치가 12~20초라 회귀는 여전히 잡힌다) / 시간 예산 테스트를 커버리지 실행에서 제외 / 입력 축소 — push 전 사용자 결정 / 커밋: `test(link-preview): 파서 시간 예산 커버리지 실행 안정화`
- [x] (2026-12-13, `3e061b0` T14 · `060d3a7` 길이 상한 경계 · `0ff8dc4` budget project · `ac0630f` bounded-load timeout · `38e64a0` CI 단계 — 사용자: 분리안) (2026-12-13 메인 발견 — PR #32 CI, 결정 필요) 시간 예산이 CI 커버리지 실행에서 다시 불안정 — 문서만 바꾼 PR #32 의 `quality` 가 3회 연속 실패: `서식 요소 재구성으로 불어나는 요소 2MB` 4373·4749·3125ms(예산 3000), `형제 요소 2만 개` 3174ms, `bounded-load.test.ts` 서식 요소 재구성 깊이 테스트가 5초 timeout. 같은 날 PR #31·#33 은 통과. 로컬(11코어) 커버리지 실행에서는 1230ms·675ms·962ms — `ubuntu-latest` 러너 + 계측 + 파일 병렬에서 3~5배 느려진다. 선택: 시간 예산 테스트를 커버리지 실행에서 빼고 계측 없는 별도 CI 단계로 / 예산을 더 늘림 / 입력 축소 — 사용자 결정 / 커밋: `test(link-preview): 시간 예산 테스트 CI 안정화`

## Phase 4 — 핵심 흐름

migrator 쪽(메인) 서버 작업이 API 마다 통합 테스트를 같이 쓴다(T3). tester 는 **엔드포인트를 가로지르는 표와 우회 시도**, 화면이 생긴 뒤의 E2E 를 맡는다.
선행: 위 Phase 2 후속 "E2E 서버 env 외부 키 비우기" 는 **첫 쓰기 E2E 전**에 끝낸다(사용자 결정 2026-11-28).

- [x] (2027-01-01 `7a9c4ef`) 권한 행렬 — 위시리스트·아이템 엔드포인트 전부 × 요청자(비로그인 · 차단 사용자 · 타인 — 대상 비공개/공개 · 소유자 · 관리자) → authorization P1~P5 의 기대 상태 코드를 **한 파일의 표**로. 새 API 가 생기면 행을 추가하지 않으면 실패하게(`src/openapi` 의 paths 와 표의 키 비교) / 커밋: `test(wishlist): 엔드포인트 권한 행렬` / FEATURES: F13·F17·F19·F21·F22 (M1 IDOR)
- [x] (2027-01-01 `148de02`) 남용 방지 상한 우회 시도(F39) — 상한-1 에서 병렬 생성·병렬 아이템 추가(정확히 상한까지만 성공), 첫 아이템 포함 생성으로 아이템 상한 우회, 삭제 직후 추가 경합 / 커밋: `test(wishlist): 남용 방지 상한 우회 시도` / FEATURES: F39 **동등성 확인**(단위·통합 부분)
- [x] (2027-01-01 `61cc5c8`) 응답에 개인정보 없음 — 위시리스트·아이템 응답 본문 전부에 `email`·`name`·`user` 키가 없다(함정 3 — 공유 페이지 Phase 5 전에 소유자 응답부터) / 커밋: `test(wishlist): 응답에 개인정보 없음`
- [ ] E2E — **화면이 생긴 뒤**(사용자 화면 작업 순서에 맞춘다), FEATURES "동등성 확인 방법" 그대로 기능마다 커밋 하나: F13 4상태(에러는 `page.route` 로 API 실패 주입) · F14 로그인 → 링크 → 생성 → 공유 링크 복사 3분 이내 · F15 비공개 전환(공유 페이지 404 는 Phase 5 공유 페이지 뒤) · F16 카테고리 미선택 생성·3개 언어 표시(키 노출 없음) · F17 편집·삭제 모달 키보드 · F19 링크 → 미리보기 → 추가(미리보기 200 은 E2E 에서 못 만든다 — link-preview E2E 주석, 실패 경로로 이름만 적어 담기) · F21 각 동작 + 연타 1회 · F22 마우스·키보드 재정렬 후 새로고침 유지 / FEATURES: 각 행
- [ ] 기준선 대응 — Phase 0 `test(wishlist): 기존 앱 핵심 흐름 기준선 E2E` 의 시나리오를 v2 에서 같은 의도로 통과(경로·문구 차이는 대응표로) — mvp-todo Phase 4 마지막 줄 / FEATURES: F13–F17·F19·F21
- [x] (2027-01-01 — 전체 98.17/95.41/98.87/99.37, 미달 없음. F20 뒤 다시 잰다) Phase 4 커버리지 — `features/wishlist` T4 대상(80%). `pnpm test:coverage` 수치와 미달 파일 보고(커밋 없음)
