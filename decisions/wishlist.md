# 위시리스트·아이템 — 입력·생성·상한·응답·아이템 API (v2)

Phase 4 핵심 흐름(FEATURES F13–F17·F19·F21·F22·F39)의 서버 규칙. 데이터 모델은 `data-model.md` D4·D5, 권한은 `authorization.md` P1~P5,
응답 형태는 `api-response.md`(상태 코드 R10), 경로는 `url-design.md`, 카테고리는 `category.md`. 시안: `design/mockups/create-flow.html`·`wishlists-states.html`·`wishlist-detail.html`.

## 결정

### 입력 규칙

| # | 항목 | 결정 |
|---|---|---|
| W1 | 위시리스트 제목 | 필수, **1~30자** (시안 "30자까지"). 앞뒤 공백 제거 뒤 센다 |
| W2 | 길이 세는 단위 | **코드 포인트**(이모지 1자) — 링크 미리보기 DTO 상한(link-preview P13)과 같은 단위라 미리보기 값을 그대로 저장해도 어긋나지 않는다. Zod `maxLength`(UTF-16) 대신 공용 검사 하나(`shared/lib`) |
| W3 | 나머지 필드 | 위시리스트 `description` 0~500(빈 문자열 → `null`). 아이템 `title` 필수 1~200, `description` 0~1000, `siteName` 0~100(빈 문자열 → `null`). `productUrl` 필수 `httpUrl`(http(s)·2048). `imageUrl` 선택 `httpUrl` + 서버에서 `checkUrlRules`(userinfo·포트·이름 접미사·내부 숫자 IP — link-preview 안건 3 M-3 후속, server-only 라 서비스에서). `price` 0 이상·소수 2자리까지·정수부 12자리까지(`Decimal(14,2)`) Decimal 문자열, `currency` ISO 4217 대문자 3자 — `price` 가 없으면 `currency` 를 받지 않는다(data-model D5) |
| W4 | 링크 저장 모양 | `productUrl`·`imageUrl` 은 **표준 형태(`new URL(x).href` — 퍼센트 인코딩·퓨니코드)로 바꿔 저장**한다. 바꾼 뒤 2048 자를 넘으면 400 `VALIDATION_FAILED`. 화면은 링크 원문 대신 사이트명·호스트를 보여 준다 |

### 생성

| # | 항목 | 결정 |
|---|---|---|
| W5 | 첫 아이템 | `POST /api/wishlists` 가 선택 `item` **1개**를 받아 위시리스트와 **같은 트랜잭션**으로 만든다(시안 2/3 "이 상품 담고 만들기"). 아이템 스키마는 `POST .../items` 와 같은 것을 쓴다. 서버가 미리보기를 다시 가져오지 않는다 — 클라이언트가 보낸 값을 W3 로 검사해 저장 |
| W6 | 생성 입력 | `{ title, item? }` 만. 설명·카테고리·공개 여부는 생성 때 묻지 않고(시안, category.md) 상세의 `PATCH` 로 바꾼다. `isPublic` 은 기본 true(F15), `category` 는 `null` |
| W7 | 생성 응답 | **`201 Created`** + `Location: /api/wishlists/{id}` + `{ data: 상세 DTO }`(완성 화면이 `shareId` 를 쓴다) — api-response R10 |

### 남용 방지 상한 (F39)

| # | 항목 | 결정 |
|---|---|---|
| W8 | 값·위치 | 위시리스트 **20**개/사용자, 아이템 **100**개/위시리스트(Q7). 상수는 `features/wishlist/limits.ts` 한 곳 — 서버 검사와 화면 안내가 같이 쓴다 |
| W9 | 동시 요청 | **트랜잭션 안에서 부모 행을 잠근 뒤 센다** — 위시리스트 생성은 `users` 행, 아이템 추가는 `wishlists` 행을 `SELECT … FOR UPDATE`(Prisma 대화형 트랜잭션 + 태그드 `$queryRaw`). 같은 부모에 대한 요청만 줄을 서고, 재시도는 없다 |
| W10 | 초과 응답 | `422 LIMIT_REACHED`, `details` 없음 — 어느 상한인지는 요청 경로로 정해진다(생성 → 위시리스트, 아이템 추가 → 아이템). 생성 + 첫 아이템은 아이템 1개라 아이템 상한에 걸리지 않는다 |

### 응답

| # | 항목 | 결정 |
|---|---|---|
| W11 | 목록 DTO | `id · title · category · isPublic · shareId · itemCount · updatedAt` (시안 목록 카드). 아이템·이미지는 넣지 않는다 |
| W12 | 목록 정렬 | 최근 수정순(`updatedAt desc`, 같으면 `id desc`) — 기존과 같다 |
| W13 | 수정 시각 | 아이템 추가·수정·삭제·일괄 삭제·순서 변경도 위시리스트 `updatedAt` 을 올린다(같은 트랜잭션). 방금 손댄 위시리스트가 목록 맨 위로 |
| W14 | 상세 DTO | 위시리스트 필드(`id · title · description · category · isPublic · shareId · createdAt · updatedAt`) + `items` 전부를 순서대로(R2 — 상한 100 이라 페이지 없음) |
| W15 | 아이템 DTO | `id · title · description · productUrl · imageUrl · siteName · price · currency · isReceived · createdAt · updatedAt`. `position` 은 내보내지 않는다(배열 순서가 순서). `userId`·사용자 정보는 어떤 DTO 에도 없다(함정 3) |

### 아이템 API

| # | 항목 | 결정 |
|---|---|---|
| W16 | 일괄 삭제 | `POST /api/wishlists/{id}/item-deletions` 본문 `{ itemIds }` → `204`. 한 트랜잭션으로 **전부 지우거나 전부 거부** — 이 위시리스트에 없는(타인·다른 위시리스트·이미 지운) 아이템이 하나라도 있으면 `409 CONFLICT`. 중복·빈 배열·100 초과·형식 오류는 `400` |
| W17 | 순서 변경 | `PUT /api/wishlists/{id}/items/order` 본문 `{ itemIds }` → `204`. `itemIds` 는 **지금 아이템 전체와 정확히 같은 집합**이어야 한다 — 다르면 `409 CONFLICT`(다른 탭의 추가·삭제, 타인 아이템 섞기 모두 같은 응답 — 화면은 새로고침 안내). 중복·형식 오류는 `400` |
| W18 | 새 아이템 자리 | **맨 앞** — `position = (지금 최소값) - 1`(음수 허용, 정수). W9 의 잠금 안에서 정한다 |
| W19 | 경로 id 형식 | 경로의 `{id}` 가 UUID 가 아니면 **`404 NOT_FOUND`** — 없는 리소스와 같은 응답(P5 의 존재 숨김과 일관) |

## 이유

- 생성 + 첫 아이템을 한 트랜잭션(W5)으로 하면 3분 흐름에서 요청이 한 번이고, 실패해도 빈 위시리스트가 남지 않는다. 1개만 받으므로 기존 `productLinks`(최대 10, 비트랜잭션 — AUDIT M2)의 상한 우회 경로가 생기지 않는다
- 부모 행 잠금(W9)은 같은 사용자·같은 위시리스트 요청만 줄 세워 다른 사용자에게 영향이 없고, 재시도 루프가 필요 없다. 빈도 제한(`server/rate-limiter.ts`)이 이미 태그드 `$queryRaw` 를 쓴다
- 코드 포인트(W2)·표준 형태 링크(W4)는 링크 미리보기 결과를 손대지 않고 저장할 수 있게 링크 미리보기 규칙(P13)과 맞춘 것
- 순서 변경·일괄 삭제를 "정확히 같은 집합 / 전부 아니면 전무"(W16·W17)로 두면 IDOR(AUDIT M1 — 다른 위시리스트 아이템 순서 변경)를 별도 검사 없이 막고, 타인 아이템이 있는지도 응답에서 드러나지 않는다
- 일괄 삭제를 `POST …/item-deletions`(W16)로 한 이유: RFC 9110 은 `DELETE` 요청 본문의 의미를 정하지 않는다(중간 장치가 버릴 수 있다). 경로가 명사라 동사 경로 금지(url-design)와도 맞는다

## 기각된 대안

- 제목 1~50자·2~100자(기존) — 시안 문구·카드 길이와 어긋난다
- UTF-16 길이(Zod 기본) — 화면 글자 수·미리보기 상한과 어긋난다
- 링크 원문 저장 — 같은 링크가 다른 문자열이 되고 미리보기 결과와 모양이 섞인다
- 생성 뒤 아이템 따로 요청 — 두 번째 실패 시 빈 위시리스트가 남는다 / 링크 여러 개(기존) — 서버가 링크마다 외부 요청, 시안과 다름
- 생성 입력에 설명·카테고리·공개 여부 — 지금 화면이 쓰지 않는 입력
- advisory lock — 해시 충돌 시 남의 요청과 줄을 선다 / Serializable + 재시도(P2034) — 재시도 루프, 부하 시 실패 증가 / 잠금 없는 "세고 추가"(기존) — 동시 요청에서 상한 초과(F39 "경쟁 조건 해결")
- `LIMIT_REACHED` 의 `details` 에 상한 종류 — `details` 는 검증 실패 필드 용도(E1)
- 목록에 대표 이미지 — 시안에 없다
- 아이템 변경이 수정 시각을 바꾸지 않음 — 담아도 목록 순서가 그대로
- `DELETE …/items` + 본문 / 화면이 한 개씩 반복(기존) — 위 이유, 부분 실패
- 순서 변경 부분 목록 허용 — 결과 예측이 어렵고 타인 아이템 검사를 따로 둬야 한다
- 새 아이템 맨 끝 — 아이템이 많으면 방금 담은 것이 화면 아래(취향 문제에 가까워 사용자 선택)
- 경로 id 형식 오류 400 — 존재 숨김과 응답이 갈린다

## 확장 지점

- 상한 값을 바꾸면 `limits.ts` 한 곳 + FEATURES F39·planning. 요금제(someday)가 생기면 상수 → 사용자별 값으로
- 생성 화면에 설명·카테고리 칸이 생기면 W6 입력을 선택 필드로 넓힌다(스키마는 `PATCH` 것을 재사용)
- 목록 카드에 사진이 들어가면 W11 에 대표 이미지 필드 추가(쿼리 비용 확인)
- 순서 값이 정수 범위에 가까워지면(새 아이템 맨 앞을 수십억 번) 재번호 — 상한 100 이라 실제로는 생기지 않는다
- 공유 페이지(Phase 5)의 공개 DTO 는 W14·W15 에서 고른 공개용 select 로 따로 둔다(R8, 함정 3)

## 결정일

2026-12-13

## 갱신 이력

- 2026-12-13 최초 결정 (사용자: 5건 전부 추천대로, "POST 성공 시 201 같은 HTTP 표준 권장 코드는 준수" → api-response R10)
