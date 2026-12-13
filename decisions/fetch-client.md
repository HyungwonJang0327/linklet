# fetch 클라이언트 (v2)

클라이언트(브라우저)가 우리 API(`app/api/*`)를 부르는 공통 모듈 `shared/lib/fetch-client.ts` 의 규칙이다.
서버 응답 규약(`api-response.md`)·에러 코드 표(`error-handling.md` E1·E2)·429 클라이언트 계약(`link-preview.md` R6)과 한 쌍이다.
기능 훅(TanStack Query, F13~)은 이 모듈로만 요청한다 — 컴포넌트에서 raw `fetch` 금지(CLAUDE.md 함정 16).

## 결정

| # | 항목 | 결정 |
|---|---|---|
| C1 | 실패 표현 | 실패는 전부 **에러 클래스 `ApiClientError` 를 throw** 한다. 필드: `code`(C2)·`status`(HTTP 상태, 응답이 없으면 `null`)·`details`(우리 스키마의 `details` 그대로, 없으면 `undefined`)·`retryAfterSeconds`(C4). `message` 는 개발자용 고정 문구 — 화면에 쓰지 않는다(E3) |
| C2 | 클라이언트 전용 코드 | `ClientErrorCode = ErrorCode \| 'NETWORK' \| 'UNKNOWN'` 을 **fetch-client 에만** 둔다. 서버 코드 표(`ERROR_CODE_TABLE`)에는 넣지 않는다 — 서버가 `AppError('NETWORK')` 를 던질 길을 만들지 않는다. 재시도: `NETWORK` ✓, `UNKNOWN` ✗, 나머지는 E1 표 그대로. 사용자 문구 `errors.NETWORK` 는 사전 3개에 추가(`errors.UNKNOWN` 은 이미 있다) |
| C3 | 응답 없음 | `fetch()` 가 `TypeError` 로 reject 하면 `NETWORK`. 단 요청의 `signal` 이 이미 abort 됐으면 **원래 에러를 그대로 다시 throw** 한다(취소는 실패가 아니다 — TanStack Query 가 취소로 처리). `navigator.onLine` 은 보지 않는다 |
| C4 | 우리 스키마가 아닌 실패 응답 | 2xx 가 아닌 응답에서: ① 본문이 `{ error: { code } }` 이고 `code` 가 `ErrorCode` 면 그 코드 ② 그 밖(본문 없음·HTML·JSON 아님·모르는 코드 문자열)은 상태로 — **429 → `RATE_LIMITED`**(R6), **5xx → `INTERNAL`**, 나머지 → `UNKNOWN`. `Retry-After` 헤더는 초(정수)·HTTP 날짜 둘 다 읽어 1 이상의 정수 초로(`retryAfterSeconds`), 없거나 읽을 수 없으면 `undefined` |
| C5 | 성공 응답 반환형 | **본문 봉투를 그대로 반환**한다 — `{ data }` / `{ data, nextCursor }`(api-response R1·R3). `204` 는 `null`. 2xx 인데 JSON 이 아니거나 `data` 키가 없으면 `UNKNOWN` 으로 throw. `data` 내용은 런타임 검증하지 않는다(우리 서버 응답, 타입은 서버와 공유) |
| C6 | 요청 범위 | 경로 타입 `` `/api/${string}` `` — 같은 출처의 우리 API 만. `/api/auth/*` 는 Better Auth 클라이언트 SDK 가 부르므로 대상이 아니다(api-response 예외). 본문이 있으면 `JSON.stringify` + `Content-Type: application/json`, `Accept: application/json`. 쿠키는 기본값(`same-origin`). **기본 시간 제한 없음** — 취소는 호출자가 넘기는 `signal`(TanStack Query) |

응답 봉투 타입(`ApiDataBody`·`ApiListBody`)은 서버 전용 `api-response.ts` 에서 `api-error.ts`(클라이언트 겸용)로 옮겨 서버 헬퍼와 클라이언트가 같은 타입을 쓴다.

## 이유

- TanStack Query 는 query 함수가 throw 하거나 reject 해야 실패로 본다. `fetch` 는 4xx·5xx 로 reject 하지 않으므로 직접 throw 해야 한다 — https://tanstack.com/query/v5/docs/framework/react/guides/query-functions (2026-12-13 확인)
- `fetch()` 는 응답이 없을 때(연결 없음 등) `TypeError`, `AbortSignal` 로 취소되면 `AbortError` 로 reject 한다. 4xx·5xx 상태로는 reject 하지 않는다 — https://developer.mozilla.org/en-US/docs/Web/API/Window/fetch (2026-12-13 확인). 브라우저마다 `TypeError` 메시지가 달라(`Failed to fetch`·`Load failed` 등) 메시지 비교는 쓰지 않는다
- TanStack Query 는 query 함수에 `signal` 을 넘기고, 쿼리가 오래되거나 비활성이 되면 그 신호를 abort 한다 — https://tanstack.com/query/v5/docs/framework/react/guides/query-cancellation (2026-12-13 확인). 취소를 `NETWORK` 로 바꾸면 화면에 잘못된 에러가 뜬다
- `Retry-After = HTTP-date / delay-seconds` — RFC 9110 §10.2.3 https://www.rfc-editor.org/rfc/rfc9110#field.retry-after
- 사용자가 "네트워크 불안정과 서버 불안정을 구분" 하길 원했다(2026-11-23 질문) → 응답 없음은 `NETWORK`(인터넷 연결 확인 안내), 서버 5xx 는 `INTERNAL`
- Vercel 게이트웨이의 502·504 를 `UPSTREAM_FAILED` 로 바꾸면 링크 미리보기가 아닌 화면에서도 "링크 정보를 불러오지 못했어요" 가 뜬다 — 상태로 코드를 거꾸로 찾지 않고 5xx 는 일반 문구(`INTERNAL`)로
- 봉투를 그대로 돌려주면 함수 하나로 목록 커서(`nextCursor`)까지 처리한다
- 경로를 `/api/` 로 묶으면 외부 주소로 요청이 나갈 일을 타입으로 막고, `TypeError` 가 개발자 실수(잘못된 URL)에서 나올 여지도 줄어든다

## 기각된 대안

- C1: 결과 타입 `{ ok, error }` 반환 — 훅마다 다시 throw 하는 코드가 생긴다(E2 에서 `Result` 를 기각한 이유와 같다)
- C2: 서버 코드 표에 `NETWORK` 추가 — 표가 하나로 끝나지만 서버가 낼 수 없는 코드가 섞이고 `AppError('NETWORK')` 가 가능해진다
- C3: 요청 전에 `navigator.onLine === false` 면 바로 `NETWORK` — `onLine` 이 참이어도 실제로는 연결이 안 되는 경우가 많고, 판정 지점이 둘이 된다
- C4: 상태 코드로 E1 표를 거꾸로 찾기(502 → `UPSTREAM_FAILED` 등) — 위 이유. 모르는 4xx 를 `INTERNAL` 로 — 재시도해도 소용없는 요청을 재시도하게 된다
- C5: `data` 만 반환 + 목록용 함수 따로 — 함수가 둘. `data` 를 Zod 로 다시 검증 — 번들 크기·스키마 이중화, 우리 서버 응답이라 이득이 작다
- C6: 아무 URL 허용 — 외부 주소 호출은 이 앱의 클라이언트에 필요 없다. 기본 시간 제한 — 취소는 TanStack Query 가 맡고, 값을 정할 근거가 아직 없다

## 확장 지점

- 새 서버 에러 코드는 E1 표에 추가하면 C4 ①로 자동 처리된다. 새 클라이언트 전용 코드는 `ClientErrorCode` + 사전 `errors.{CODE}` + `shared/i18n/keys.ts`
- 시간 제한이 필요해지면 호출자가 `AbortSignal.any([signal, AbortSignal.timeout(ms)])` 를 넘기거나 fetch-client 에 기본값을 둔다 — 이때 시간 초과(`TimeoutError`)를 어떤 코드로 볼지 같이 정한다
- 재시도 정책(TanStack Query `retry`)은 F13 에서 `isRetryable`(C2 표)을 따른다

## 결정일

2026-12-13

## 갱신 이력

- 2026-12-13 최초 결정 (사용자: C1~C6 추천대로, i18n L9 (c) 범위를 `ERROR_CODES` ∪ `NETWORK` ∪ `UNKNOWN` 으로 넓힘)
