# API 명세서 — OpenAPI (v2)

우리 API(`app/api/*`, `/api/auth/*` 제외)의 요청·응답 정의를 코드의 Zod 스키마에서 만든 OpenAPI 문서로 둔다.
사용자 요청(2026-12-12): "되도록 Swagger(OpenAPI)로". 응답 형태 규약은 `api-response.md`, 에러는 `error-handling.md` E1.

## 결정

| # | 항목 | 결정 |
|---|---|---|
| D1 | 만드는 방법 | Zod 스키마 → **zod-openapi**(devDependency)의 `createDocument` 로 OpenAPI **3.1** 문서를 만든다. 문서를 조립하는 모듈 하나(경로·메서드·요청·응답·에러 표)에 API 마다 한 항목. 앱 런타임·클라이언트 번들에는 들어가지 않는다(테스트·생성에서만 import) |
| D2 | 응답 스키마 | 응답 DTO 를 **Zod 스키마로** 옮기고 타입은 `z.infer` 로 만든다 — `features/{x}/dto.ts`(공통 봉투·에러는 `shared/lib`). 요청 스키마(`schema.ts`)와 함께 문서의 유일한 출처. 화면 코드는 DTO 타입만 import 한다. 설명은 `z.meta({ description })`, 공통 스키마는 `z.meta({ id })` 로 `components.schemas` 에 한 번 |
| D3 | 결과물·최신 유지 | **`v2/openapi.json` 을 커밋**한다. 단위 테스트가 조립한 문서를 이 파일과 비교한다(Vitest `toMatchFileSnapshot`) — 스키마만 바꾸고 명세를 갱신하지 않으면 CI `quality` 가 실패한다. 갱신은 `pnpm openapi`(스냅숏 갱신 모드로 그 테스트만) |
| D4 | 보는 방법 | **개발 전용 경로 `/dev/api-docs`** — `swagger-ui-dist`(devDependency)의 정적 파일 + `openapi.json` 을 Route Handler 가 서빙한다. **운영(`NODE_ENV=production`, `next start`·Vercel)에서는 404** — 파일을 읽기 전에 막는다. 서빙하는 파일은 허용 목록(이름 고정)만, CDN 없음. E2E(운영 빌드)가 404 를 고정한다 |
| D5 | 범위·빠뜨림 방지 | `app/api/**/route.ts` 가 내보내는 경로·HTTP 메서드와 문서의 `paths` 가 **정확히 같은지** 단위 테스트로 검사한다. `/api/auth/*`(Better Auth SDK 형식, api-response 예외)는 제외. 새 API 는 같은 PR 에서 문서 항목을 추가해야 통과한다 |

- `docs/spec` 의 API 표(A01~A13)는 개요(목적·권한·연결 기능)로 두고, 요청·응답의 세부 정의는 OpenAPI 를 기준으로 한다
- Zod 로 표현할 수 없는 규칙은 문서에서 빠진다 — 예: `httpUrl` 의 "http(s) 만" 은 `format: uri` 로만 나온다(2026-12-13 실측). 필요하면 `z.meta({ description })` 로 적는다

## 이유

- 코드에서 만들면 명세와 구현이 어긋나지 않는다. 손으로 쓰는 YAML 은 어긋나도 알아챌 방법이 없다(리뉴얼 전 `types/index.ts` 드리프트와 같은 문제)
- Zod 4.6.7 의 `toJSONSchema` 는 `zod/mini` 스키마도 변환한다 — 길이 상한·`nullable`·enum·`z.meta()` 설명이 나온다. `target: 'openapi-3.0'` 도 있다 — https://zod.dev/json-schema (2026-12-13 확인)
- zod-openapi 6.0.3(MIT, 0.2 MB, 2026-11-24 갱신, peer `zod ^4`): README 에 `zod/mini` 언급은 없지만 내부가 `zod/v4/core` 타입과 Zod 의 JSON Schema 변환을 쓰고, `zod/mini` 스키마로 `createDocument` 를 돌려 요청·응답·`$ref` 공통 스키마가 나오는 것을 확인했다(2026-12-13, 설치 후 실측). OpenAPI 3.1.x 지원 — https://github.com/samchungy/zod-openapi
- 응답을 Zod 로 두면 같은 스키마로 "실제 응답이 명세와 맞는지" 계약 테스트(testing T1)도 쓸 수 있다
- 커밋한 JSON 은 PR diff 로 API 변경이 보이고, 파일 스냅숏 테스트가 갱신 누락을 CI 에서 막는다
- 운영에는 노출하지 않는다(사용자 2026-12-13: "운영에서는 보이지 않게 막아야지"). 리포가 공개라 내용이 비밀은 아니지만 운영에서 열어 둘 필요가 없다
- swagger-ui-dist 5.36.0(Apache-2.0, 2026-11-23 갱신): 서버가 정적 파일로 서빙하는 배포판 — CDN 없이 동작 — https://github.com/swagger-api/swagger-ui/blob/master/docs/usage/installation.md

## 기각된 대안

- D1: Zod 내장 `toJSONSchema` 만 쓰고 OpenAPI 틀은 직접 조립 — 의존성은 없지만 경로·파라미터·공통 스키마 참조를 직접 짠다(zod-openapi 가 `zod/mini` 에서 막히면 이쪽으로) / `@asteasolutions/zod-to-openapi` 9.2.0 — 일부 기능이 classic Zod 의 `.openapi()` 확장(`extendZodWithOpenApi`)을 요구해 `zod/mini` 만 쓰는 이 리포와 맞지 않는다 / YAML 직접 작성 — 드리프트
- D2: 응답 부분만 손으로 JSON Schema — 출처가 둘이 된다
- D3: 커밋하지 않고 필요할 때 생성 — 리뷰에서 API 변경이 보이지 않고 갱신 누락을 못 잡는다
- D4: 운영에도 공개 — 사용자 기각 / JSON 만 커밋하고 Swagger Editor·편집기 확장으로 보기 — 개발 서버에서 바로 시험할 수 없다 / `swagger-ui-react` — React 컴포넌트판이라 페이지 번들이 무겁다 / Scalar — README 에 UI 스크립트를 CDN 에서 받는지 적혀 있지 않다
- D5: 규칙으로만("API PR 은 명세 갱신") — 빠뜨려도 통과한다

## 확장 지점

- 새 API: `features/{x}/schema.ts`(요청) + `dto.ts`(응답) → 문서 조립 모듈에 항목 하나 → `pnpm openapi` 로 `openapi.json` 갱신
- 계약 테스트(응답이 DTO 스키마를 통과하는지)는 API 마다 통합 테스트에서 붙인다 — F13 부터
- 운영에서도 보여야 하면(외부 연동 등) D4 를 다시 정한다 — 인증 뒤에만 열지 등
- Better Auth 경로를 문서에 넣고 싶으면 Better Auth `openAPI` 플러그인을 따로 검토한다(지금은 범위 밖)

## 결정일

2026-12-13

## 갱신 이력

- 2026-12-13 최초 결정 (사용자: D1~D5 추천대로, "운영에서는 보이지 않게 막아야지")
