# Linklet v2

리뉴얼 중인 새 앱. 프로젝트 설명·설계·실행 방법은 루트 [README.md](../README.md)와 [CLAUDE.md](../CLAUDE.md)를 본다.

## 로컬 DB (Docker Postgres)

`docker-compose.yml` — 개발용 `db` 와 통합 테스트용 `db-test` 두 서비스. 근거: `decisions/testing.md` T5, `decisions/db-migration.md` M3.

```bash
pnpm db:up            # db + db-test 기동, healthy 까지 대기 (docker compose up -d --wait)
pnpm db:down          # 컨테이너 정리. dev 데이터(named volume)는 남는다
pnpm db:down:clean    # 컨테이너 + 볼륨 삭제 — dev DB 초기화
pnpm db:test:up       # 테스트 DB 만 기동 (CI 가 아닌 로컬에서 통합 테스트만 돌릴 때)
pnpm db:test:down     # 테스트 DB 만 정리 (tmpfs 라 데이터도 사라진다)
```

| 서비스    | 컨테이너              | 호스트 포트       | DB 명              | 데이터                           |
| --------- | --------------------- | ----------------- | ------------------ | -------------------------------- |
| `db`      | `linklet-v2-db`       | `127.0.0.1:5433`  | `linklet_dev`      | named volume (유지)              |
| `db-test` | `linklet-v2-db-test`  | `127.0.0.1:5434`  | `linklet_test`     | tmpfs (내려가면 소멸)            |
| 기준선    | `linklet-baseline-db` | `127.0.0.1:54329` | `linklet_baseline` | tmpfs — `e2e/baseline/README.md` |

- 사용자·비밀번호는 둘 다 `linklet` / `linklet` — **로컬 더미 고정값**(시크릿 아님). 5432 는 다른 로컬 Postgres 와 충돌할 수 있어 피했다
- 포트 충돌 시 `LINKLET_DEV_DB_PORT`·`LINKLET_TEST_DB_PORT` 환경변수로 덮어쓴다. compose 는 `v2/.env` 를 `${}` 치환에만 읽으며 다른 키는 참조하지 않는다
- 이미지는 `postgres:17-alpine` — Neon 기본 메이저(17)·기준선 컨테이너와 동일. 프로젝트명 `linklet-v2` 로 기준선(`linklet-baseline`)과 컨테이너·네트워크·볼륨이 분리되어 동시에 떠도 겹치지 않는다
- `.env.local` 접속 문자열은 `.env.example` 의 주석 예시를 쓴다. 로컬은 풀링 구분이 없어 `DATABASE_URL` 과 `DATABASE_URL_UNPOOLED` 가 같은 값
- **운영·dev(Neon) 접속 문자열을 이 compose 나 로컬 스크립트에 절대 넣지 않는다.** 마이그레이션은 로컬 Docker → CI → dev → 운영 순서이며 운영 적용은 사용자가 직접(M3)
- CI 는 GitHub Actions service container(T5) 를 쓰므로 compose 를 읽지 않는다
- **테스트는 `vitest.setup.ts` 가 `DATABASE_URL`·`DATABASE_URL_UNPOOLED` 를 `5434/linklet_test` 로 덮는다**(T10, 별도 `TEST_DATABASE_URL` 없음). 덮기 전 값이 로컬 호스트가 아니면 즉시 실패(값 미출력). `src/server/db.integration.test.ts` 는 5434 에 TCP 접속이 안 되면 skip — 돌리려면 `pnpm db:test:up`
- **테스트는 세 project 로 돈다**(testing T11·T14): `unit`(통합·시간 예산 제외, 파일 병렬) / `integration`(`*.integration.test.ts` 만, 파일 직렬 — beforeEach TRUNCATE 가 서로 간섭하지 않게) / `budget`(`time-budget.test.ts` — 실행 시간 상한, 커버리지 계측 없이). `pnpm test` 는 셋 다, `pnpm test:coverage` 는 unit·integration, `pnpm test:budget` 은 budget 만. 하나만 돌리려면 `pnpm vitest run --project integration`
- **테스트 DB 마이그레이션은 `vitest.global-setup.mts` 가 자동 적용한다** — `pnpm test` 시작 때 5434 에 TCP 로 닿으면 `prisma migrate deploy` 를 테스트 DB 로 실행(메인 프로세스 1회). 닿지 않으면 한 줄 안내만 남기고 통합 테스트는 skip(CI 는 `LINKLET_REQUIRE_TEST_DB=1` 이라 skip 대신 실패 — service container 가 깨진 채 통과하지 않게). 접속 문자열 조립은 `prisma/lib/test-db-url.mts` 하나를 setup·globalSetup 이 공유한다(두 컨텍스트가 env 를 공유하지 않기 때문)
- Prisma CLI(`prisma.config.ts`)는 `.env` 를 자동 로드하지 않아 `.env.local` → `.env` 순서로 직접 읽는다(셸 값 우선). 생성 클라이언트 `src/generated/prisma` 는 커밋하지 않고 `pnpm db:generate`(install 뒤 `postinstall` 포함)로 만든다
- "테스트마다 깨끗한 DB"(T5)는 컨테이너가 아니라 테스트 setup 의 책임이다 (마이그레이션 적용 후 테이블 비우기 — F02 통합 테스트에서 확정)

## API 명세서 (`pnpm openapi`)

- `src/openapi/document.ts` 가 요청(`features/{x}/schema.ts`)·응답(`dto.ts`) Zod 스키마로 OpenAPI 3.1 문서를 조립하고, `v2/openapi.json` 에 커밋한다(`decisions/api-spec.md`)
- 스키마·API 를 바꿨으면 `pnpm openapi` 로 파일을 갱신한다. 갱신하지 않으면 `src/openapi/document.test.ts`(파일 스냅숏)가, 새 `route.ts` 를 문서에 넣지 않으면 `routes.test.ts` 가 실패한다. CI 는 갱신하지 않고 실패만 한다
- 보기: `pnpm dev` 뒤 http://localhost:3000/dev/api-docs (Swagger UI, CDN 없음). **운영 빌드(`next start`·Vercel)에서는 404** — E2E `api-docs.spec.ts` 가 고정
- `openapi.json` 은 생성물이라 Prettier 대상에서 뺐다(`.prettierignore`)

## E2E (`pnpm test:e2e`)

근거: `decisions/testing.md` T12(CI 별도 잡)·T13(E2E 서버 DB = 통합 테스트 DB 재사용, 사용자 결정 2026-11-24). Playwright 가 `pnpm build && pnpm start -p 3002` 로 production 빌드를 띄우고(`playwright.config.ts` webServer), 서버는 **통합 테스트와 같은 로컬 Docker 테스트 DB**(`127.0.0.1:5434/linklet_test`)에 붙는다.

```bash
pnpm db:test:up && pnpm test:e2e   # 테스트 DB 선행 — 닿지 않으면 globalSetup 이 실패한다(skip 없음)
```

- **`pnpm test` 와 동시에 돌리지 않는다** — 통합 테스트는 `beforeEach` 에서 같은 DB 를 TRUNCATE 하므로 E2E 시드 행이 사라진다. 차례로 돌린다
- `e2e/global-setup.ts` 가 테스트 전 1회: 로컬 가드 → TCP 프로브 → `prisma migrate deploy`(`prisma/lib/test-db-migrate.mts`, Vitest 와 공유) → E2E 사용자 2명·세션 2개 upsert(`e2e/seed-e2e-users.mts`, 고정 UUID 라 멱등). 접속 문자열은 출력하지 않는다
- **로그인 상태 만들기**: 테스트에서 `await signInAs(context, 'user' | 'admin')`(`e2e/helpers/session.ts`) 을 `page.goto` 전에 부른다 — 시드 세션 토큰으로 서명 쿠키를 계산해 컨텍스트에 넣는다. Google 로그인은 자동화하지 않는다. `request` fixture 는 컨텍스트 쿠키를 공유하지 않으므로 API 는 `context.request` 로 부른다
- 서버 env(더미 인증 키·`LINKLET_E2E=1`·테스트 DB)는 config 에 고정 — 세션 쿠키 서명에 쓰는 `BETTER_AUTH_SECRET` 은 `e2e/helpers/e2e-env.ts` 하나를 config 와 헬퍼가 함께 import 한다. production 빌드가 TLS 없는 로컬 DB 에 붙는 것은 `server/db-config.ts` 의 로컬 호스트 예외
- CI 는 `e2e` 잡에 quality 와 같은 Postgres service container 를 둔다(러너가 달라 컨테이너를 공유하지 않는다). 기준선 E2E(`pnpm test:e2e:baseline`)는 자기 컨테이너를 쓰고 이 globalSetup 을 돌리지 않는다(`e2e/baseline/README.md`)

## 마이그레이션 (`pnpm db:migrate`)

근거: `decisions/db-migration.md` M1(생성은 `migrate dev` 로만)·M2(`down.sql` 동봉)·M3(운영 적용은 사용자 직접). 스크립트는 `scripts/db-migrate.mts` — Node 24 가 `.mts` 를 직접 실행한다(타입 스트리핑, 새 의존성 없음).

```bash
pnpm db:migrate add_wishlist            # 스키마를 고친 뒤: down.sql 생성 → prisma migrate dev --name add_wishlist → 새 폴더에 down.sql 저장
pnpm db:migrate add_view --create-only  # 적용하지 않고 폴더만 만든다 — migration.sql·down.sql 양쪽을 손으로 고친 뒤 `pnpm exec prisma migrate dev` 로 적용
```

- 이름은 snake_case(`a-z0-9_`). 결과는 `prisma/migrations/{타임스탬프}_{이름}/migration.sql` + `down.sql`, 둘 다 커밋한다
- 래퍼 끝에 `prisma generate` 를 명시 실행한다 — Prisma 7.10 의 `migrate dev` 는 generate 를 돌리지 않는다(`--skip-generate` 플래그 없음, 실측 2026-11-15). `--create-only` 도 스키마는 이미 바뀐 상태라 같이 돌린다. 테스트의 globalSetup 은 `migrate deploy` 만 하므로 스키마를 고친 뒤에는 항상 `pnpm db:migrate`(또는 `pnpm db:generate`)를 거친다
- `down.sql` 은 `prisma migrate diff --from-schema prisma/schema.prisma --to-migrations prisma/migrations --script` 의 출력 — "새 스키마 → 직전 마이그레이션까지의 상태" 로 되돌리는 SQL. **`migrate dev` 전에** 떠야 하므로 순서를 스크립트가 고정한다
  - 첫 마이그레이션(`migration_lock.toml` 이 아직 없음)은 `--to-migrations` 가 실패해 `--to-empty` 로 비교한다(7.10 실측 2026-11-14)
  - 스키마 변화가 없으면 멈춘다. 빈 마이그레이션이 필요하면 `--create-only` — `down.sql` 은 `-- This is an empty migration.` 자리표시자
- **섀도 DB**: `migrate dev` 는 로컬 `linklet` 이 superuser 라 임시 섀도 DB 를 스스로 만들고 지운다(설정 불필요). 반면 `migrate diff --to-migrations` 는 `datasource.shadowDatabaseUrl` 이 없으면 거부하므로, 스크립트가 같은 서버에 `linklet_shadow_{시각}` DB 를 `CREATE` 해 `LINKLET_SHADOW_DATABASE_URL` 로 `prisma.config.ts` 에 넘기고 끝나면 `DROP` 한다. 이 변수는 사람이 `.env` 에 둘 키가 아니다
- 되돌리기(로컬 확인 절차, 실측): `pnpm exec prisma db execute --file prisma/migrations/{폴더}/down.sql` → `_prisma_migrations` 에서 그 행 삭제(`echo "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '{폴더}';" | pnpm exec prisma db execute --stdin`) → `pnpm exec prisma migrate dev`(또는 `migrate deploy`)로 다시 적용. `migrate resolve --rolled-back` 은 **실패 상태**의 마이그레이션에만 쓴다
- **이력**: 첫 마이그레이션 `20261114005504_init`(위시리스트·아이템·공지·문의 + User 최소, FEATURES F02)은 `pnpm db:migrate init` 으로 생성했다 — `--to-empty` 경로, 로컬 dev DB 에서 up → down.sql → `migrate deploy` 재적용까지 확인(2026-11-14). 인증 테이블은 F08 에서 추가한다
- **테스트 DB**: 마이그레이션 적용은 `pnpm test` 의 globalSetup 이 자동으로 한다(위 "로컬 DB" 절). 손으로 적용할 일은 없다 — tmpfs 라 `pnpm db:test:down` 뒤 다시 올리면 빈 DB 로 시작하고 다음 `pnpm test` 가 다시 적용한다

## 시드 (`pnpm db:seed`)

근거: `decisions/db-migration.md` 시드 행(운영에는 실행하지 않는다)·`decisions/data-model.md`. 스크립트는 `prisma/seed.mts` — `prisma.config.ts` 의 `migrations.seed` 가 가리키고, Prisma 7 은 `prisma db seed` 로만 시드를 돌린다(`migrate dev`·`reset` 뒤 자동 시드 없음).

```bash
pnpm db:up && pnpm db:seed   # 로컬 dev DB(5433)에 개발용 더미 데이터. 다시 돌려도 행이 늘지 않는다(고정 UUID upsert)
```

- 내용: 더미 사용자 1(`dev@linklet.test`, 예약 도메인) · 위시리스트 3(카테고리·공개 여부 혼합, 공유 ID `seedbirthday`·`seedsomeday1`·`seedprivate1` 고정) · 아이템 6(KRW·USD·JPY·EUR·가격 없음, 받음 혼합) · 공지 2(공개 고정 1·비공개 1) · 문의 1. 실제 사람·실제 상품 링크 없음(`example.com`)
- 멱등: 모든 행을 고정 UUID(`00000000-0000-7000-8000-…`)로 upsert — 손으로 바꾼 시드 행은 시드 상태로 돌아오고, 개발 중 만든 다른 행은 건드리지 않는다
- 가드(우회 없음): `NODE_ENV=production` · `DATABASE_URL_UNPOOLED` 미설정 · 호스트가 로컬이 아니면 연결 시도 없이 종료. `LINKLET_ALLOW_REMOTE_DB` 는 읽지 않는다. `prisma db seed` 는 DB 명령이라 `prisma.config.ts` 의 가드도 먼저 거친다(이중). 출력은 키 이름·판정·행 수만
- 테스트는 이 시드에 의존하지 않는다 — 통합 테스트는 자기 fixture 를 만들고 `beforeEach` 에서 `src/server/test-db.ts` 의 `resetTestDatabase` 로 비운다(T5)
- `src/server/db.ts` 밖에서 `new PrismaClient` 를 쓰는 유일한 곳이다(CLAUDE.md 함정 6 의 CLI 시드 예외 — 사용자 결정 2026-11-15). 앱 코드에서 import 하지 않는다

### 접속 문자열 환경 가드

판정은 `prisma/lib/local-db.mts` 하나 — 호스트가 `127.0.0.1`·`localhost`·`[::1]` 이면 로컬, 해석 불가·그 외는 전부 비로컬. 메시지에 값(호스트·비밀번호)은 절대 넣지 않는다.

| 진입점                                      | 검사 대상                                             | 비로컬이면                                                                                                                                                                                            | 우회                                                                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `prisma.config.ts` (Prisma CLI 전체)        | `DATABASE_URL_UNPOOLED`·`LINKLET_SHADOW_DATABASE_URL` | DB 에 붙는 명령(`migrate`·`db`·`studio`·그 외 전부)에서 throw. `generate`·`validate`·`format`·`version` 은 검사하지 않는다(Vercel·CI 의 `postinstall: prisma generate` 가 운영 env 와 함께 돌기 때문) | 셸에서 `LINKLET_ALLOW_REMOTE_DB=1 pnpm exec prisma migrate deploy` — `.env` 파일 값은 인정하지 않는다(env 로드 전에 읽음). dev·운영 적용은 이 방식으로 사용자가 직접(M3) |
| `pnpm db:migrate`                           | `DATABASE_URL_UNPOOLED`                               | 미설정·비로컬 모두 거부                                                                                                                                                                               | **없음** — 운영에 `migrate dev` 를 돌릴 일은 없다                                                                                                                        |
| `pnpm db:seed` (`prisma/seed.mts`)          | `DATABASE_URL_UNPOOLED`·`NODE_ENV`                    | 미설정·비로컬·production 모두 거부(연결 시도 없음)                                                                                                                                                    | **없음** — `LINKLET_ALLOW_REMOTE_DB` 를 읽지 않는다. `db seed` 는 CLI 가드도 먼저 거친다                                                                                 |
| `vitest.setup.ts`·`vitest.global-setup.mts` | `DATABASE_URL`·`DATABASE_URL_UNPOOLED` (덮기 전 값)   | 즉시 실패                                                                                                                                                                                             | 없음                                                                                                                                                                     |

CI service container 는 `127.0.0.1` 이라 모두 통과한다.

### 왜 profile 이 아니라 서비스 이름으로 고르는가

`db-test` 를 compose profile 로 두면 `docker compose down` 이 profile 서비스를 건드리지 않아(`--profile` 을 매번 붙여야 함) 테스트 컨테이너가 남는다. 두 서비스를 모두 기본 서비스로 두고, 테스트 DB 만 필요할 때는 `up db-test` / `rm -sfv db-test` 처럼 서비스 이름으로 고른다. `db:up`·`db:down` 한 쌍이 항상 전체를 다루므로 고아 컨테이너가 생기지 않는다.
