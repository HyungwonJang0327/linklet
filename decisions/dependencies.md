# 의존성 추가 기준 (v2)

## 결정

새 의존성은 아래 다섯 가지를 확인하고, 이 문서의 목록에 한 줄로 기록한 뒤에만 추가한다. 기록 없는 추가는 금지(CLAUDE.md 금지 목록).

1. **직접 구현 비용**: 직접 만들면 반나절 이상 걸린다
2. **유지보수 상태**: 최근 6개월 안에 릴리스, 안정(정식) 버전
3. **번들 영향**: 클라이언트 번들에 들어가면 gzip 크기를 확인하고 기록 (공유 페이지 성능 지표)
4. **라이선스**: MIT·Apache-2.0·BSD·ISC 등 허용 라이선스
5. **비용**: 무료 (유료 서비스 SDK는 무료 플랜 한도를 함께 기록)

## 목록

| 패키지 | 용도 | 근거 결정 | 클라이언트 번들 | 라이선스 | 추가일 |
|---|---|---|---|---|---|
| next | 프레임워크 | tech-stack | 런타임 | MIT | 2026-09-28 |
| react · react-dom | UI | tech-stack | 런타임 | MIT | 2026-09-28 |
| tailwindcss · @tailwindcss/postcss | 스타일 | tech-stack | 빌드 시 CSS만 | MIT | 2026-09-28 |
| typescript · @types/node · @types/react · @types/react-dom | 타입 | tech-stack | ✗ | Apache-2.0 / MIT | 2026-09-28 |
| eslint · eslint-config-next | 린트 (jsx-a11y·import 플러그인 포함) | tech-stack | ✗ | MIT | 2026-09-28 |
| prettier · eslint-config-prettier | 포맷 | tech-stack (킥오프 고정) | ✗ | MIT | 2026-09-28 |
| vitest · @vitest/coverage-v8 | 단위·통합 테스트, 커버리지 | testing | ✗ | MIT | 2026-09-28 |
| @playwright/test | E2E | testing | ✗ | Apache-2.0 | 2026-09-28 |
| lucide-react | 아이콘 (heroicons 대신 하나만) | tech-stack 갱신 | 사용 아이콘만(트리 셰이킹) — 설치 시 크기 기록 | ISC | 결정 2026-09-28, 설치는 첫 UI |
| zod 4.6.7 | 입력 검증 — **`zod/mini` 만 import** (classic `zod` 는 64개 로케일·JSON Schema 변환기를 끌고 와 92KB gzip, mini 는 같은 스키마 5.5KB — esbuild 측정 2026-11-12). 공유 스키마·서버 모두 mini 하나. classic import 는 ESLint `no-restricted-imports` 로 금지(F07) | api-response 입력 검증 | 폼 스키마 공유 시 포함 — 5.5KB gzip | MIT | 2026-11-12 |
| server-only 0.0.1 | 서버 전용 모듈 표시(`import 'server-only'`) | CLAUDE.md §4 타입 | ✗ (클라이언트에서 import 하면 빌드 에러가 목적) | MIT | 2026-11-12 — 기준 2(6개월 내 릴리스) 예외: 2022-09 이후 변경 없음, Vercel 공식·내용 한 줄·Next 문서 권장 |
| prisma 7.10.0 (dev) | Prisma CLI — generate·migrate. `latest` 태그가 8.0 RC 라 버전 고정 | tech-stack | ✗ | Apache-2.0 | 2026-11-14 |
| @prisma/client 7.10.0 | ORM 런타임 (`prisma-client` 생성기, Rust 엔진 없음) | tech-stack, db-migration | ✗ (`server/db.ts` 만 import, server-only) | Apache-2.0 | 2026-11-14 |
| @prisma/adapter-pg 7.10.0 | driver adapter — 로컬·CI·Neon 모두 TCP 하나 (`adapter-neon` 기각: 로컬 Docker 에 wsproxy 없이 못 붙음 — tech-stack 2026-11-14). 전이 의존 `pg 8.23.1`(MIT)·`@types/pg`·`postgres-array`(MIT)·`@prisma/driver-adapter-utils`(Apache-2.0) | tech-stack | ✗ | Apache-2.0 | 2026-11-14 |
| @sentry/nextjs 11.16.0 | 에러 모니터링(F06, error-handling E5). Error Monitoring 만 — 트레이싱·리플레이·피드백 통합 없음, `bundleSizeOptimizations` 로 트레이싱·리플레이·debug 문 트리 셰이킹(Turbopack 에서 적용 확인: 클라이언트 청크에 pageload·idleTimeout 문자열 없음). 빌드 플러그인은 `next.config.ts` 의 `withSentryConfig`(telemetry 끔, 소스맵 업로드는 `SENTRY_AUTH_TOKEN` 있을 때만). 전이 의존: @sentry/core·browser·node·react·opentelemetry·vercel-edge + OpenTelemetry 계측 패키지들 | tech-stack, error-handling E5 | **+64 KB gzip** (정적 청크 합 185→249 KB, 2026-11-23 더미 env 빌드 측정) — 공유 페이지 포함 모든 페이지에 실린다. 에러 전용 SDK 로는 이 크기가 바닥(Sentry 공식 errors-only ~25 KB + Next 래퍼·React 통합). 더 줄이려면 지연 로드(초기 에러 유실)뿐 — 기각 | MIT | 2026-11-23 |
| better-auth 1.7.27 | 인증(F08~F10·F32·F33, tech-stack) — Google 로그인·DB 세션·admin 플러그인. Prisma 어댑터는 `better-auth/adapters/prisma` 로 import(`@better-auth/prisma-adapter` 1.7.27 은 better-auth 의 **직접 의존**이라 별도 설치 없음 — `pnpm view better-auth dependencies` 2026-11-23). 텔레메트리는 설정으로 끈다. 전이 의존: @better-auth/core·utils·telemetry·{prisma,kysely,drizzle,mongo,memory}-adapter, better-call, kysely, jose, @noble/hashes·ciphers, @better-fetch/fetch, nanostores, defu, zod ^4(classic — 서버 번들에만. 클라이언트는 `better-auth/react` 만 import, zod/mini 규칙은 앱 코드에만 적용) | tech-stack, F08 | **+14.5 KB gzip** — `better-auth/react`(createAuthClient·useSession·signIn.social·signOut) 청크 13.4 KB, 정적 청크 합 249→264 KB(2026-11-23 더미 env 빌드 측정). 기존 앱 next-auth/react 와 같은 역할 | MIT | 2026-11-23 |
| undici 7.x (`seven` 태그, 결정 시점 7.30.2) | safe-fetch 의 **접속 IP 고정**(`Agent({ connect: { lookup } })` — 검사한 주소로만 붙어 DNS 재바인딩을 막는다)·`connectTimeout`·자체 `fetch`(link-preview S3·S4·S6). Node 24 내장 undici(7.29.1) 는 `node:undici` 로 import 할 수 없어 패키지가 필요. `latest` 는 8.14.0 이지만 **Node 내장과 같은 메이저 7** 로 고정(fetch·Agent 상호 운용 위험 회피, Node 가 내장을 올리면 함께 올린다). 7.x 는 유지보수 중(7.30.2 2026-11-27 갱신), `engines >=22.19.0`, 의존성 없음 — 레지스트리 확인 2026-11-29 | link-preview S3 | ✗ (`shared/lib/safe-fetch` server-only) | MIT | 결정 2026-11-29, 설치는 F11 fetch 본체 |
| cheerio ^1.2.0 | URL 메타데이터 파서(F18) — 기존 파서(1.1.2)와 같은 라이브러리·기본 진입점(parse5) 으로 셀렉터 40여 개를 그대로 이식, fixture 12쌍 동등성. DOM 질의만 쓰고 `fromURL`·`loadBuffer`·`stringStream` 은 금지(네트워크·인코딩은 safe-fetch). `@types/cheerio` 불필요(자체 타입). 전이 의존 11개(parse5·htmlparser2·domhandler·domutils·dom-serializer·cheerio-select·encoding-sniffer·whatwg-mimetype·parse5-*·undici ^7.19 — safe-fetch 의 undici 7 과 같은 메이저) — 레지스트리 확인 2026-11-29 | link-preview H1~H4 | ✗ (`features/link-preview/server/parser` server-only) | MIT | 결정 2026-11-29, 설치는 F18 파서 이식 |
| parse5-htmlparser2-tree-adapter ^7.1.0 | 파서 깊이·형제 상한(link-preview H5) — cheerio 가 원래 쓰는 트리 어댑터를 감싸 `load(html, { treeAdapter })` 로 넘긴다. **cheerio 1.2.0 의 전이 의존과 같은 버전**(lockfile 에 이미 있음, 새로 내려받는 코드 없음)을 pnpm 이 import 할 수 있게 직접 선언만 한다. `latest` 는 8.0.2(parse5 8 용)지만 cheerio 와 노드 타입이 어긋나지 않게 **메이저 7 고정**, cheerio 가 올리면 함께 올린다. 기준 2(6개월 내 릴리스) 예외: 7.1.0 은 2024-10 릴리스 — 이미 cheerio 를 통해 설치·실행되는 코드라 위험 증가 없음. 의존: parse5 ^7·domhandler ^5 — 레지스트리 확인 2026-12-12 | link-preview H5 | ✗ (`features/link-preview/server/parser` server-only) | MIT | 2026-12-12 |
| parse5 7.3.0 **패치** (`v2/patches/parse5@7.3.0.patch`, `pnpm-workspace.yaml` `patchedDependencies`) | 새 패키지 아님 — cheerio 전이 의존의 토크나이저 속성 이름 중복 검사를 parse5 8.1.1 의 수정(65번째 새 이름부터 Set)으로 바꾼다. ESM·CJS `dist/tokenizer/index.js` 두 파일, 동작 변화 없음(중복은 처음 값). cheerio 가 parse5 ^8.1.1 로 올라가면 패치 삭제 | link-preview H5 보강(⑩) | ✗ | MIT(원본 그대로) | 2026-12-13 |
| zod-openapi 6.0.3 (dev) | API 명세서(OpenAPI 3.1) 생성 — Zod 스키마로 `createDocument`(api-spec D1). `zod/mini` 스키마로 동작 실측(2026-12-13, README 에는 mini 언급 없음 — 내부가 `zod/v4/core`). 문서 조립 모듈·테스트에서만 import — 앱 런타임·클라이언트 번들에 없음(내부에서 classic `zod/v4` 를 import 하지만 번들 밖). 전이 의존 없음 | api-spec | ✗ | MIT | 2026-12-13 |
| swagger-ui-dist 5.36.0 (dev) | 개발 전용 `/dev/api-docs` 의 Swagger UI 정적 파일(api-spec D4) — Route Handler 가 허용 목록의 파일(`swagger-ui.css`·`swagger-ui-bundle.js`)만 서빙, 운영 404, CDN 없음. 13.4 MB(설치 크기, 번들 아님) | api-spec | ✗ | Apache-2.0 | 2026-12-13 |
| @aws-sdk/client-s3 ^3.1200.0 | Cloudflare R2 올리기·지우기(F20) — S3 호환 API. `server/r2-storage.ts` 에서만 import. R2 지원 표에 없는 기본 체크섬은 끈다(`WHEN_REQUIRED`). 설치 4.1 MB, lockfile 패키지 25개 추가. 대안 `aws4fetch`(65 KB)는 2024-08 이후 릴리스가 없어 기준 2 미달 — 레지스트리 확인 2027-01-02 | tech-stack, image-upload | ✗ (server-only) | Apache-2.0 | 2027-01-02 |
| @tanstack/react-query ^5.109.0 | 서버 상태(F13~) — 기능 훅에서만 쓰고 요청은 `shared/lib/fetch-client` 로 한다. 전이 의존 @tanstack/query-core | tech-stack, architecture A2 | 10.6KB gzip (Provider·query·infinite·mutation) | MIT | 2027-01-02 |
| @radix-ui/react-dialog 1.3.x | 모달(F17) — `shared/ui` Dialog 하나로 감싸 쓴다. 포커스 가두기·Esc·포커스 복귀 | CLAUDE.md §4-3 | 20.1KB gzip | MIT | 결정 2027-01-02, 설치는 F17 |
| @dnd-kit/core 6.3.1 · @dnd-kit/sortable 10.0.0 · @dnd-kit/utilities | 아이템 순서 변경(F22) — 마우스·터치·키보드, 격자 배치. 정렬 컴포넌트 하나에서만 import 한다(교체하기 쉽게). **기준 2(6개월 내 릴리스) 예외**: 2024-12 이후 릴리스가 없지만 키보드 정렬·격자 배치가 들어 있고 대안이 더 불리하다(아래 기각). React 19 는 peer 범위상 허용, 실제 동작은 F22 에서 확인 | FEATURES F22 | 14.7KB gzip | MIT | 결정 2027-01-02, 설치는 F22 |

화면 의존성 크기는 esbuild 번들(minify, React 제외) 측정이다(2027-01-02).

설치됨: undici ^7.30.5(F11, 2026-12-12), cheerio ^1.2.0(F18, 2026-12-12), parse5-htmlparser2-tree-adapter ^7.1.0(link-preview H5, 2026-12-12)

로컬 도구(패키지 아님): gitleaks 8.30.1 (brew) — pre-commit 훅. CI는 gitleaks/gitleaks-action@v3 (개인 계정 리포는 라이선스 불필요).

## 이유

- 리뉴얼 전 아이콘 라이브러리 2벌(heroicons·lucide), `@types/cheerio` 처럼 불필요한 패키지, 설치만 되고 쓰이지 않는 jsdom·Testing Library — 추가 기준이 없었다
- 무료 티어 예산과 공유 페이지 성능 목표가 있어 크기·비용을 확인해야 한다

## 기각된 대안

- **classic `zod` 그대로** (2026-11-12, 사용자: zod/mini 추천안) — 익숙한 체이닝 API지만 클라이언트 92KB gzip. **서버 classic + 공유 스키마만 mini** — API 두 벌이 섞여 리뷰 부담·실수 위험

- **드래그 정렬** (2027-01-02, 사용자: A안): `@dnd-kit/react` 0.5.4 — 개발은 활발하지만 1.0 전이라 API 가 바뀔 수 있고 38.0KB. `@atlaskit/pragmatic-drag-and-drop` 4.0.2 — 6.8KB 로 가장 작지만 키보드 정렬을 직접 만들어야 한다
- **모달** (2027-01-02): `@base-ui/react` 1.10.0 — 24.2KB, 바꿀 만한 이점이 없다

- 자유 추가 — 현재 상태의 원인
- 번들 크기 상한(숫자) 고정 — 이 규모에서는 기록·확인으로 충분

## 확장 지점

새 패키지는 위 목록에 한 줄 추가한다.

## 결정일

2026-09-27

## 갱신 이력

- 2026-09-27 최초 결정 (사용자: 추천대로)
- 2026-11-14 prisma·@prisma/client·@prisma/adapter-pg 7.10.0 추가 (F02). 어댑터는 neon → pg (tech-stack 변경 참조)
- 2026-11-29 undici 7.x 결정 (link-preview 안건 1 S3, 설치는 F11)
- 2026-11-29 cheerio ^1.2.0 결정 (link-preview 안건 2, 설치는 F18)
- 2026-12-12 parse5-htmlparser2-tree-adapter ^7.1.0 추가 (link-preview H5, cheerio 전이 의존의 직접 선언)
- 2026-12-13 parse5 7.3.0 패치 추가 (link-preview H5 보강, 사용자: 추천안 B) — 의존성 패치도 이 목록에 한 줄로 기록한다
- 2026-12-13 zod-openapi·swagger-ui-dist (dev) 추가 — API 명세서(api-spec, 사용자: 추천대로)
- 2027-01-02 화면 의존성 — @tanstack/react-query·@radix-ui/react-dialog·@dnd-kit 기존 버전 결정 (사용자: 추천대로, 정렬은 A안)
