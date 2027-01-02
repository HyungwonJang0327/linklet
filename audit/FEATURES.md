# FEATURES — 리뉴얼 완료 판정표

- 기준: `audit/FEATURES-before.md`(리뉴얼 전 기능 목록) + 1단계 인터뷰(`worklog/2026-09-27.md`) + `INTENT.md`
- 전략: 병행 재구축(`decisions/renewal-strategy.md`) — `v2/` 에 이식, 교체 시점에 기존 코드 일괄 제거
- 처분
  - **유지**: 같은 입력에 같은 결과
  - **개선**: 같은 목적, 감사에서 나온 결함을 고친 결과 (바뀌는 동작은 이유 열에 근거)
  - **재설계**: 동작·UX가 의도적으로 바뀜 (새 동작 기준으로 확인)
  - **삭제**: v2로 옮기지 않음. 영향 범위와 대체 여부를 적음. "언젠가"는 todo에 보관
  - **신규**: 기존에 없던 것
- 이식 순서: 숫자가 작을수록 먼저. 같은 숫자는 순서 무관. 다른 기능이 기대는 기반(환경·DB·레이아웃·에러·인증)을 앞에 둔다
- 동등성 확인: `E2E:` Playwright 시나리오 / `단위:` Vitest / `수동:` 체크 절차. 테스트 이름은 이식 시 확정
- 상태: `미착수` → `이식 중` → `이식 완료` → `동등성 확인` → (교체 후) `기존 제거`. `/parity` 가 갱신한다
- ⚠ **확정 필요** 표시 행은 표 아래 질문의 답에 따라 처분이 정해진다

## 기반

| ID | 기능 | 현재 위치 | 처분 | 이유 | 순서 | 동등성 확인 방법 | 상태 |
|---|---|---|---|---|---|---|---|
| F01 | 환경변수 스키마 검증 | scripts/check-env.js (predeploy만) | 재설계 | 부팅 시 검증 없음, 비밀값 앞 10자 출력(규약 위반) | 1 | 단위: 필수 키 누락 시 부팅 실패, 출력에 값 없음 | 동등성 확인 (2026-11-22 — `shared/config/env.ts`·`env.client.ts`·`env-failure.ts`·`instrumentation.ts`(9bb7615, 2026-11-12). `env.test.ts`·`env.client.test.ts`: 필수 키 누락 시 부팅 실패, 모든 값에 UUID 토큰을 넣고 출력에 없음을 고정, production 교차 검증(https·sslmode). security-reviewer 검토 반영 11-12) |
| F02 | DB 스키마·마이그레이션·시드 | prisma/ | 재설계 | 마이그레이션 드리프트(H5), 두 PrismaClient(H6), FK 인덱스 없음, `price` String, 상태값 표기 불일치. 데이터 폐기 가능 | 1 | 수동: 빈 DB에 마이그레이션 up → down → up 성공, 시드 실행 후 앱 기동 | 동등성 확인 (2026-11-15 — up→down→up: worklog 11-14 `init` 2사이클 / 시드 후 `pnpm dev` 기동: worklog 11-15 사용자 확인. 인증 테이블은 F08 에서 추가) |
| F03 | 공통 레이아웃·root layout | app/layout.tsx, [locale]/layout.tsx, app/w/layout.tsx | 재설계 | root layout에 `<html>` 없음, root layout 이중 구조, 공유 페이지 `lang` 없음 | 2 | E2E: 모든 주요 경로에 `<html lang>` 존재, 헤더·본문 렌더 | 이식 완료 (2026-11-18 — `app/[locale]/layout.tsx` 가 root(A6), `e2e/layout.spec.ts` 5건: `/ko`·`/en`·`/ja` lang·헤더·본문·title, `/xx` 404. 공유 페이지 root(`app/w/layout.tsx`)는 F23 때 — 그 뒤 동등성 확인) |
| F04 | i18n (3개 언어, 사전, `t()`) | lib/i18n/ | 개선 | 키 타입 안전성 없음, 키 누락 시 키 문자열 노출(`wishlist.categories.GENERAL`), `t() \|\| '한국어'` fallback 40곳이 죽은 코드 | 2 | 단위: 3개 사전 키 집합 동일, 코드에서 쓰는 키가 전부 사전에 존재 | 동등성 확인 (2026-11-17 — 키 집합: `satisfies` 타입 + 런타임 평탄화 비교 / 코드의 키: `t()` 인자가 `DictionaryKey` 라 없는 키는 컴파일 에러(`@ts-expect-error` 고정, 옛 키 `wishlist.categories.GENERAL` 거부). 플레이스홀더 집합 3언어 동일 테스트 추가. 초기 키는 기반(errors·common·metadata)만 — `decisions/i18n.md` L7, 화면 키는 기능별 추가. 첫 소비자는 F03) |
| F05 | 언어 경로·루트 리다이렉트 | app/page.tsx, `[locale]` | 개선 | `/` 가 무조건 `/kr`. Accept-Language 반영. 코드 `kr/jp`→**`ko/ja`** 전환(`decisions/url-design.md` U3) | 2 | E2E: `/` 요청 시 브라우저 언어 경로로 이동, 미지원 언어는 기본 언어 | 동등성 확인 (2026-11-18 — `e2e/locale-redirect.spec.ts` 9건: ja→`/ja`, en-US→`/en`, fr→`/ko`, 헤더 없음→`/ko`, 쿼리 보존, `Vary`, `/ko` 200, `/login` 404(H1), 브라우저 `ja-JP` → `/ja`. 코드 `kr/jp` 는 `ko` 로 떨어짐을 단위 테스트로 고정) |
| F06 | 404·500·에러 경계 | 없음 | 신규 | H7. 현재 프레임워크 기본 흰 화면 | 3 | E2E: 없는 경로 → 앱 테마 404, 렌더 에러 → 에러 경계 화면 | 동등성 확인 (2026-11-19 — `e2e/error-boundaries.spec.ts` 11건: 매치 안 되는 URL 5경로 → 404 + 앱 테마 세 언어 `global-not-found`, `notFound()` → 언어별 `[locale]/not-found`, 렌더 에러 → 500 + `[locale]/error` 문구·다시 시도, 본문에 내부 메시지 없음. `/{locale}/없는-경로` 의 세 언어 화면은 designer UX 검토 대기. Sentry 연결 2026-11-23 `e16364a`~`0a54cf6`: 수동 확인 — 로컬 운영 빌드 렌더 에러가 Sentry Issues 에 도착, 이벤트 스크럽은 `sentry-scrub.test.ts` 13건) |
| F07 | API 응답·에러 스키마 + 헬퍼 | app/api/** (6종 이상) | 재설계 | H8, 내부 에러 메시지 노출(`details: error.message`) | 3 | 단위: 헬퍼가 스키마대로만 응답, 예상 못한 에러는 일반 문구 | 동등성 확인 (2026-11-22 — `shared/lib/api-error.ts`·`api-response.ts`(0e93f66)·`server/api-handler.ts`(3cf3799, 2026-11-12). 단위 90건(env 포함 5 파일): 헬퍼가 `{data}`·`{data,nextCursor}`·`{error}` 만, `AppError(code, details?)` 고정 message, 예상 못한 예외는 `500 INTERNAL` 일반 문구 + 로그. E1 message 인자 제거 사용자 결정 11-12) |
| F08 | Google 로그인·로그아웃 | lib/auth-config.ts, [locale]/login, api/auth/[...nextauth] | 개선 | NextAuth v4 유지보수 모드·audit critical, `pages.signIn: '/login'` 404(실측). 라이브러리 교체(5단계) | 4 | 수동: 실제 Google 로그인·로그아웃. E2E: 테스트용 세션 주입 후 로그인 상태 화면 | 동등성 확인 (2026-11-23 `4e7da7d`~`6489a12` — better-auth 1.7.27, `server/auth.ts`·`/api/auth/[...all]`·`features/auth`·`/{locale}/login`·Topbar AuthMenu. 통합 4건(어댑터·UUID v7·Cascade), E2E 7건(로그인 페이지 세 언어·?error·Topbar 링크·/api/auth). 수동: 사용자 로컬 `pnpm dev` 에서 Google 로그인 → 랜딩 로그아웃 버튼 → 로그아웃 → get-session null 확인(worklog 11-23). 세션 주입 E2E 3건 2026-11-25 `a6be68a` — Topbar 로그아웃 버튼·get-session 시드 id·위조 쿠키 null). security-reviewer Phase 2 검토 2026-11-28 통과(Critical·High 없음) — impersonation 끔 `d4a0330`, 서버 getSession disableRefresh `1311716`, 배포 운영 더미 시크릿·`LINKLET_E2E` 거부 `5c36d2e`·`c73c207` |
| F09 | 라우트 보호 | middleware.ts, components/auth/auth-guard.tsx | 개선 | 미들웨어는 쿠키 존재만 확인, 관리자 권한은 클라이언트에서만 확인 → **구간 layout 서버 판정, 비로그인 제자리 401(로그인 안내, 로그인 뒤 원래 경로), 비관리자 403** (사용자 결정 2026-11-23, `decisions/authorization.md` P7) | 4 | E2E: 비로그인으로 보호 화면 접근 → 401 로그인 안내, 일반 사용자로 관리자 접근 → 403 | 동등성 확인 (2026-11-23 `38f337f`~`af2a409` — `(app)/layout`·`admin/layout`·`unauthorized.tsx`·`forbidden.tsx`·`getRequester`, `authInterrupts` 플래그, 로그인 페이지는 로그인 상태면 랜딩. E2E 9건(세 언어 × 보호 2경로 401·위조 쿠키·내부 문구 없음·공개 화면 200). 2026-11-25 `5e0bf53` 세션 주입 E2E 6건: 일반 사용자 `/admin/e2e/probe` 403(URL 유지·안내·홈 링크)·`/e2e/protected` 200·`/login` → 랜딩, 관리자 통과 2건·`/login` → 랜딩). security-reviewer 2026-11-28 통과 — 보호는 폴더 배치 규약(authorization 확장 지점 주의) |
| F10 | 인증·권한 계층 | lib/auth-helpers.ts + admin 라우트 인라인 체크 | 개선 | 체크 방식 이원화(M5), IDOR(M1) | 4 | 단위: 본인·타인·관리자·비로그인별 판정 결과 표 | 동등성 확인 (2026-11-23 `443bb85`·`302cfe8` — `features/auth/server/authorization.ts` 순수 함수(toRequester·requireUser/Admin/Owner/OwnerOrAdmin·canView), 판정표 단위 24건(요청자 4종 × 동작 6종 + 차단·기한). 결정 `decisions/authorization.md`: 관리자는 제재(삭제·차단)만, 차단 세션은 비로그인, 타인 비공개 404·공개 403. 서비스 적용은 F13 부터). security-reviewer 2026-11-28 통과 — P8 impersonation 끔·P9 차단은 플러그인 API 로만 추가 |
| F11 | 외부 URL 안전 fetch (SSRF 방어) | lib/services/url-metadata.ts, api/metadata, s3-upload.ts | 재설계 | H2 — DNS·IP 검사 없음, 리다이렉트 추종, IPv6 미차단, og:image 무검사 다운로드 | 5 | 단위: 사설 IP·링크로컬·IPv6·리다이렉트 우회·크기 초과 차단, 공개 URL 허용 | 동등성 확인 (2026-12-12 `e4f7740`·`d6b628b`·fetch 본체 — `v2/src/shared/lib/safe-fetch/` 단위 189건: 사설 IP·링크로컬·IPv6·mapped·진수 표기 차단, 리다이렉트 hop 재검사, 공개 URL 허용. 크기 초과는 차단이 아니라 2 MB 에서 잘라 파싱(link-preview S5). tester 우회 시도 모음·security-reviewer 검토는 Phase 3 별도 항목) |
| F12 | 요청 빈도 제한 | lib/rate-limit.ts | 개선 | 인메모리라 서버리스에서 무효(M4). 무료 티어 저장소는 5단계 결정 | 5 | 단위: 한도 초과 시 429 + 에러 스키마 | 동등성 확인 (2026-12-12 — `/api/link-previews` 사용자당 60초 20회 Postgres 카운터 `7a5f8ac`: 429 `RATE_LIMITED` + `Retry-After`. `/api/auth/*` 는 Better Auth DB 저장 `ddfa131`. WAF 규칙은 첫 배포 때 사용자 — link-preview R7) |

## 위시리스트·아이템

| ID | 기능 | 현재 위치 | 처분 | 이유 | 순서 | 동등성 확인 방법 | 상태 |
|---|---|---|---|---|---|---|---|
| F13 | 내 위시리스트 목록 | settings/wishlists, GET /api/wishlists | 개선 | 훅·raw fetch 이원화(M6). 4상태 본보기 화면으로 삼는다 | 6 | E2E: 로딩·비어 있음·에러·정상 4상태, 본인 것만 보임 | 이식 중 (2026-12-31 — 서버 `GET /api/wishlists` 완료: 본인 것만·비로그인 401 통합·E2E. 화면 4상태 E2E 는 화면 뒤) |
| F14 | 위시리스트 생성 | settings/wishlists/create, POST /api/wishlists | 재설계 | 캐주얼 3분 흐름(완료 기준 10), 생성 시 아이템 한도 우회·비트랜잭션(M2) | 7 | E2E: 로그인 → 링크 붙여 넣기 → 생성 → 공유 링크 복사 3분 이내 | 이식 중 (2026-12-31 — 서버 `POST /api/wishlists` 완료: 첫 아이템 같은 트랜잭션·통합. 3분 흐름 E2E 는 화면 뒤) |
| F15 | 공개 설정·기본값 | Wishlist.isPublic | 개선 | 스키마 기본 공개 vs API 기본 비공개 불일치 → **기본 공개(링크 아는 사람만 열람, 목록·검색 노출 없음)** (Q2) | 7 | E2E: 새 위시리스트는 공유 링크로 열림, 비공개 전환 시 공유 페이지 404 | 이식 중 (2026-12-31 — 서버: 생성 시 기본 공개. `PATCH` 로 전환, 비공개 404 는 공유 페이지 뒤) |
| F16 | 카테고리 | WishlistCategory enum 10종 | 재설계 | 인터뷰: 축소 → **계기 3종 `birthday`·`occasion`·`someday` 선택 입력, 미선택은 `null`·칩 없음, 생성 흐름에서는 묻지 않음** (Q3, 2026-11-08 `decisions/category.md`) | 7 | E2E: 카테고리 미선택 생성 가능, 선택 시 3개 언어로 표시(키 노출 없음) | 이식 중 (2026-12-31 — 서버: 카테고리 3종 enum·미선택 null 생성. 3개 언어 표시는 화면 뒤) |
| F17 | 위시리스트 편집·삭제 | [id]/page.tsx, edit-wishlist-dialog, PUT/DELETE /api/wishlists/[id] | 개선 | 710줄 페이지 분해, 직접 만든 모달 접근성(H9), 삭제는 native confirm | 8 | E2E: 제목·설명 수정 반영, 삭제 확인 모달(키보드) 후 목록에서 사라짐 | 이식 중 (2026-12-31 — 서버 `GET·PATCH·DELETE /api/wishlists/{id}` 완료: P5 권한 표 통합·E2E. 편집·삭제 화면 E2E 는 화면 뒤) |
| F18 | URL 메타데이터 파서 | lib/services/url-metadata.ts (파싱부) | 유지 | 가장 많이 쌓인 도메인 노하우(OG·Twitter·JSON-LD 가격·쇼핑몰 셀렉터). 정답 fixture 12쌍 확보(855b4a7, 2026-11-10) — 기존 파서 결함 16개는 `__fixtures__/README.md`, 고칠 항목은 이식 때 결정하고 정답 갱신 | 5 | 단위: HTML fixture 세트에 대해 기존 구현과 같은 결과(제목·이미지·가격·사이트명) | 동등성 확인 (2026-12-12 — `v2/src/features/link-preview/server/parser/` fixture 12쌍 일치. 정답은 결정 안건 3(P1~P7·P9~P15 — P12 는 정답 1개 갱신, P13~P15 는 정답 변화 없음)대로 갱신한 값 기준 — 갱신 내역은 `__fixtures__/README.md` 정답 갱신 현황. P8 빈 결과 처리는 서비스에서) |
| F19 | 아이템 추가 (링크 자동 채움) | add-item-dialog, POST /api/wishlists/[id]/items, /api/metadata | 개선 | 추출→생성 로직 2곳 중복, `/api/metadata` 비로그인 허용(S3 쓰기 유발), productUrl scheme 미검증, 아이템 한도 경쟁 조건 | 9 | E2E: 링크 입력 → 미리보기 → 추가 → 목록 반영. 단위: http(s) 외 scheme 거부 | 이식 중 (2026-12-31 — 서버 `POST /api/wishlists/{id}/items` 완료: http(s) 외 거부·내부 주소 이미지 거부·맨 앞 추가 통합·E2E. 미리보기 → 추가 화면 E2E 는 화면 뒤) |
| F20 | 이미지 업로드·S3 저장 | components/ui/image-upload.tsx, /api/image, s3-upload.ts | 개선 | SVG 허용(M20), 확장자를 파일명에서 취함, 프리뷰 배포가 production 폴더에 업로드, WebP 검사 약함 | 9 | 단위: 허용 MIME·매직바이트·크기, 환경별 폴더(`VERCEL_ENV`). 수동: 아바타 업로드 | 이식 중 (2027-01-02 — 결정 `decisions/image-upload.md`, 형식 판정(단위)·기록 테이블(통합)·저장소 연결(단위, 환경별 폴더, 실제 R2 연결 확인)·`POST /api/uploads`(통합·E2E) ·아이템 연결·파일 정리(통합)·사진 부가 정보 삭제(단위)·보안 검토 완료. 화면 남음) |
| F21 | 아이템 수정·삭제·받음 표시·일괄 삭제 | [id]/page.tsx, edit-item-dialog, /api/items/[id], toggle-complete | 개선 | 진행 중 중복 실행 가드 없음, 낙관적 업데이트 없음, 공유 페이지 갱신 누락(M7) | 10 | E2E: 각 동작 후 상세·공유 페이지 모두 반영, 연타해도 한 번만 처리 | 이식 중 (2026-12-31 — 서버 `PATCH·DELETE /api/items/{id}` 완료: 위시리스트 기준 권한 표(M1)·받음 표시 통합·E2E. 일괄 삭제 `POST /api/wishlists/{id}/item-deletions` 도 완료. 화면은 남음) |
| F22 | 아이템 순서 변경 (드래그·키보드) | sortable-item, [id]/page.tsx, POST .../items/reorder | 개선 | 다른 위시리스트 아이템 순서 변경 가능(M1), 그리드에 세로 정렬 전략(L4) | 11 | E2E: 마우스·키보드로 재정렬 후 새로고침해도 유지. 단위: 타인 아이템 ID 포함 요청 거부 | 이식 중 (2026-12-31 — 서버 `PUT /api/wishlists/{id}/items/order` 완료: 타인 아이템 포함 거부(M1) 통합·E2E. 화면은 남음) |
| F39 | 남용 방지 고정 상한 | lib/constants APP_CONFIG, POST /api/wishlists·items | 개선 | 요금제와 무관한 안전장치로 유지(Q7): **위시리스트 20개, 위시리스트당 아이템 100개**(값은 상수 한 곳). 기존 한도 우회(M2)·경쟁 조건 해결 | 7 | 단위·E2E: 한도 초과 시 에러 스키마 코드로 거부, 생성 시 링크 대량 입력으로도 우회 불가 | 이식 중 (2026-12-31 — 위시리스트 20개: 사용자 행 잠금·동시 요청·422 통합. 아이템 100개: 위시리스트 행 잠금·동시 요청·422 통합. 우회 시도 통과 2027-01-01: 상한-1 동시 요청·여러 아이템 생성·삭제와 추가 경합. 상한 초과 E2E 는 남음) |

## 공유

| ID | 기능 | 현재 위치 | 처분 | 이유 | 순서 | 동등성 확인 방법 | 상태 |
|---|---|---|---|---|---|---|---|
| F23 | 공유 URL 구조 | shareUrl `w/<cuid>` 저장 | 개선 | 신규 링크 `/w/w/<id>` 깨짐(H1) → **위시리스트별 `/w/{shareId}` 유지(PK와 별도인 공유 전용 ID, 재발급 가능 — `decisions/api-response.md` R8), 저장값에 경로 접두사 없음**. 사용자 페이지 `/@이름`은 언젠가 (Q1) | 12 | E2E: 새로 만든 위시리스트의 공유 링크가 열림 | 미착수 |
| F24 | 공개 위시리스트 페이지 | app/w/[shareUrl] | 재설계 | 클라이언트 렌더라 링크 미리보기·`<title>`·`lang` 없음(Lighthouse), 응답에 소유자 이메일(H3), 제목 대비 부족, 봇 차단이 미리보기 크롤러도 막음 | 12 | E2E: 서버 렌더 HTML에 OG 태그·title·lang 존재, 응답·HTML에 이메일 없음, 비공개는 404. 수동: 카카오톡·슬랙 미리보기 | 미착수 |
| F25 | 공유 링크 복사·미리 보기 열기 | [id]/page.tsx:98, wishlist-selector.tsx:163 | 개선 | 이중 prefix 버그 | 12 | E2E: 복사된 링크 = 실제로 열리는 URL | 미착수 |
| F26 | 공유 페이지 방문 분석(GA) | app/w/layout.tsx | 유지 | 무료, 공유 페이지만 | 12 | 수동: GA 실시간에 page_view | 미착수 |

## 꾸미기·설정

| ID | 기능 | 현재 위치 | 처분 | 이유 | 순서 | 동등성 확인 방법 | 상태 |
|---|---|---|---|---|---|---|---|
| F27 | 공유 페이지 꾸미기 | settings/customize, components/customize/*, PUT .../customization | 재설계 | 인터뷰: 축소. 코드 최대 복잡도, JSON 무검증 저장 → **테마 프리셋 6종 + 레이아웃 2종(grid/list) + 강조색 1개 + 소셜 링크**. 배지·masonry·carousel·세부 색 편집 삭제 (Q4) | 13 | E2E: 프리셋 선택 → 공유 페이지에 반영. 단위: 설정 스키마 검증 | 미착수 |
| F28 | 프로필 (이름·소개·아바타) | settings/profile, GET/PUT /api/users | 개선 | 요청 취소·에러 상태 정비 | 14 | E2E: 수정 후 공유 페이지 프로필에 반영 | 미착수 |
| F29 | 화면 설정 | settings/appearance (저장 안 되는 스텁) | 재설계 | 인터뷰: 살림 → **스킨(앱 팔레트, 기본 B) + 모드(라이트·다크·시스템) + 언어** (스킨은 2026-11-08 사용자 요청, `decisions/app-skin.md`). 글자 크기(브라우저 확대로 대체)·컴팩트 모드 삭제 (Q5) | 15 | E2E: 설정 변경 → 새로고침 후 유지, 스킨 변경이 공유 페이지에는 영향 없음 | 미착수 |
| F30 | 사용자 문의 (헬프 센터) | settings/inquiries, /api/inquiries, UserInquiry | 개선 | 에러 상태 없음(catch에서 삼킴), type·priority 입력 미검증, 요청 취소 없음. **`priority`·`category` 필드 제거**(사용자가 자기 문의 우선순위를 매기는 입력은 캐주얼 컨셉·Q6 과 안 맞음 — 2026-11-14 `decisions/data-model.md` D7) | 16 | E2E: 문의 등록 → 내 목록에 표시 → 관리자 답변 후 상태 변경 | 미착수 |
| F31 | 공지사항 열람 | [locale]/notices, GET /api/notices | 유지 | | 17 | E2E: 게시된 공지만 목록에 표시, 고정 공지 상단 | 미착수 |
| F32 | 세션 관리 | api/auth/active-sessions, revoke-all-sessions, cleanup-sessions, 사이드바 "만료 세션 정리" | 재설계 | 인터뷰: 살림. 사용자 UI 없음(API 미호출), 토큰 쿼리스트링, 토큰 앞 8자 응답. 인증 라이브러리 교체에 종속 | 18 | E2E: 내 로그인 기기 목록, "다른 기기 모두 로그아웃" 후 다른 세션 무효 | 미착수 |

## 관리자

| ID | 기능 | 현재 위치 | 처분 | 이유 | 순서 | 동등성 확인 방법 | 상태 |
|---|---|---|---|---|---|---|---|
| F33 | 관리자 접근 제어 | admin layout(클라이언트 체크), `User.isAdmin` | 개선 | 페이지 권한을 서버에서 확인 | 19 | E2E: 일반 사용자 `/admin` 접근 → 차단 | 미착수 |
| F34 | 공지 관리 (CRUD·게시·고정) | admin/notices, /api/admin/notices | 유지 | 공지 유지(인터뷰) | 20 | E2E: 작성·수정·게시·고정·삭제가 사용자 공지 화면에 반영 | 미착수 |
| F35 | 문의 관리 (목록·답변·상태 변경) | admin/inquiries, /api/admin/inquiries | 유지 | 문의 유지(인터뷰) | 20 | E2E: 답변 등록 → 사용자 화면에 답변·상태 표시 | 미착수 |
| F36 | 사용자 목록 (읽기 전용) | admin/users, /api/admin/users | 개선 | 관리자 최소 범위에 포함(Q6). `limit` 상한 없음, 서버 날짜 포맷(규약 위반) | 21 | E2E: 페이지네이션 목록, 날짜는 ISO로 받아 프론트에서 표시 | 미착수 |
| F37 | 대시보드 | admin, admin/analytics, /api/admin/{stats,dashboard,analytics} | 재설계 | **숫자 3개(사용자 수·위시리스트 수·미답변 문의 수)만** (Q6). 서버 한국어 상대시간·admin email 로그(규약 위반) 제거, 통계 화면 삭제 | 21 | E2E: 시드 데이터 기준 세 숫자 일치 | 미착수 |

## 삭제

| ID | 기능 | 현재 위치 | 처분 | 영향 범위 | 대체 |
|---|---|---|---|---|---|
| D01 | 개발용 페이지 | [locale]/components, debug-auth, test-auth | 삭제 | URL 9개(3개 언어), 데이터 없음 | 필요하면 v2에서 개발 환경 전용 |
| D02 | 관리자 목업 화면 | admin/wishlists, content, settings, reports | 삭제 | URL 12개, 하드코딩 데이터 | 없음 |
| D03 | QnA | api/qna, api/admin/qna, QnA 모델 | 삭제 | QnA 테이블(데이터 폐기 가능), 관리자 배지 계산 기준 | F30·F35 사용자 문의로 통일 |
| D04 | 데이터 가져오기 | settings/profile/components/data-import.tsx (주석 처리) | 삭제 | 없음 | 없음 |
| D05 | 조회·클릭 통계 | settings/analytics, api/wishlists/[id]/analytics, viewCount·clickCount | 삭제 (언젠가) | 설정의 "분석" 메뉴, 카운트 컬럼 | todo 언젠가 |
| D06 | 요금제 제한·요금제 페이지 | lib/constants APP_CONFIG, [locale]/pricing | 삭제 (언젠가) | 요금제 구분·요금제 페이지 | todo 언젠가. 남용 방지 고정 상한은 F39로 유지 (Q7) |
| D07 | 알림 설정 | settings/notifications (스텁) | 삭제 (언젠가) | 설정 메뉴 | todo 언젠가 (알림 기능과 함께) |
| D08 | 비로그인 공개 위시리스트 전체 목록 | GET /api/wishlists (userId 없이 호출) | 삭제 | 원래 "데모 모드(로그인 없이 둘러보기)" 의도였으나 UI 미연결(`landing.cta.viewDemo` 문구만 존재), 실사용자 공개 위시리스트 20개를 작성자 이름과 함께 노출. 대안(샘플 공유 페이지·체험 샌드박스) 검토 후 **데모 없음**으로 결정 (Q8) | 없음 |
| D09 | 무인증 아이템 조회 API | GET /api/wishlists/[id]/items | 삭제 | 호출처 없음, IDOR(M1) | 상세 API에 포함 |
| D10 | 무인증 사용자 생성 API | POST /api/users | 삭제 | 호출처 없음, H4 | 인증 라이브러리가 사용자 생성 |
| D11 | 공지 생성 중복 API | POST /api/notices | 삭제 | 호출처 없음 | F34 |
| D12 | 자기 호출 재검증 API | /api/revalidate, lib/revalidation.ts | 삭제 | 공유 페이지가 클라이언트 렌더라 사실상 no-op | F24 서버 렌더 + 변경 시 프레임워크 재검증 직접 호출 |
| D13 | 국가 헤더 주입 | middleware.ts `req.geo` | 삭제 | 읽는 곳 없음, Next 15에서 제거된 API | 없음 |
| D14 | 1회성 데이터 스크립트 | scripts/*.ts | 삭제 (교체 시) | 운영 DB 보호 가드 없음(H12) | F02 시드 스크립트 |
| D15 | 죽은 코드 (약 85개 export) | lib/auth.ts(Kakao), validations/wishlist.ts, styles/, theme/, forms/*, ui/error-boundary 등 | 삭제 (교체 시) | 없음 | 없음 |
| D16 | 에러 로그 (F38) | admin/errors, ErrorLog 모델, lib/utils/error-logger.ts | 삭제 | 기록하는 곳이 없어 데이터 없음, 관리자 메뉴 1개. `decisions/error-handling.md` E6 | Sentry 무료 플랜 + 구조화 로그 (E5) |

## 인프라 (기능 외)

| ID | 기능 | 현재 위치 | 처분 | 이유 | 순서 | 동등성 확인 방법 | 상태 |
|---|---|---|---|---|---|---|---|
| I01 | 헬스 체크 | GET /api/health | 개선 | 실패 시 DB 에러 메시지 노출 | 3 | 단위: 실패 시 일반 문구만 | 동등성 확인 (2026-11-15 — `v2/src/app/api/health/route.test.ts` 5건: 503 본문에 DB 메시지 없음 / 통합 1건 200 / 실기동 curl 200. 실패는 `503 UNAVAILABLE`, 성공 `{data:{status:'ok'}}` 로 형태 변경 — E1·R3) |
| I02 | 시크릿 스캔 | 없음 | 신규 | 사용자 원칙, PUBLIC 리포 | 0 | 수동: pre-commit에서 테스트 시크릿 커밋 차단, CI 실패 확인 | 동등성 확인 (2026-11-22 — `.githooks/pre-commit`(9be6e72) + `secret-scan.yml`(860d773). 수동: 무작위 `ghp_` 토큰 형태를 staged 하고 훅 실행 → `leaks found: 1`, exit 1 로 차단(11-22). AWS 문서 예시 키 `AKIA…EXAMPLE` 은 gitleaks 기본 allowlist 라 통과 — 실제 값은 아니므로 문제 없음. CI 스캔은 PR #10~#20 전부 실행·통과(실제 시크릿을 push 해 실패를 재현하지는 않음) |
| I03 | CI (lint·typecheck·test·E2E) | 없음 | 신규 | 완료 기준 5 | 0 | 수동: PR에서 모든 체크 실행 | 동등성 확인 (2026-12-13 — E2E 잡 추가(`b07600f`, PR #23) 뒤 PR #23~#30 전부에서 `quality`(lint·format·typecheck·test:coverage·build)·`e2e`(Playwright chromium)·`gitleaks` 실행·통과(`gh pr checks`). 이전: 2026-11-22 이식 완료 — `v2-ci.yml`(230c415), PR #10~#20) |

---

## 확정 기록

2026-09-27 사용자 확정. Q1~Q7 추천안 채택, Q8 삭제(데모 모드 미도입). 에러 로그(F38)는 5단계에서 삭제로 결정 → D16.

| # | 결정 |
|---|---|
| Q1 | 공유 URL은 위시리스트별 `/w/{id}` 유지, 버그만 수정. 사용자 페이지 `/@이름` 은 언젠가 |
| Q2 | 새 위시리스트 기본 공개 (링크 아는 사람만 열람, 목록·검색 노출 없음) |
| Q3 | 카테고리 3~4종 선택 입력, 생성 흐름에서는 기본값 |
| Q4 | 꾸미기 = 테마 프리셋 6 + 레이아웃 grid/list + 강조색 1 + 소셜 링크 |
| Q5 | 화면 설정 = 테마(라이트·다크·시스템) + 언어 |
| Q6 | 관리자 = 공지 CRUD + 문의 답변 + 사용자 목록(읽기) + 대시보드 숫자 3개 |
| Q7 | 남용 방지 고정 상한 유지 (위시리스트 20, 아이템 100/위시리스트) |
| Q8 | 비로그인 공개 목록 API 삭제, 데모 모드 미도입 |

## 확정 필요 질문

| # | 질문 | 선택지 | 추천 |
|---|---|---|---|
| Q1 | 공유 URL 구조 (F23) | (a) 위시리스트별 `/w/{id}` 유지 · (b) 사용자 페이지 `/@이름` 하나로 모든 공개 위시리스트 · (c) 이번엔 (a), 사용자 페이지는 언젠가 | **(c)** — 범위를 늘리지 않고 버그만 고침. 사용자 페이지는 핸들 설계·중복 처리가 필요 |
| Q2 | 새 위시리스트 기본 공개 여부 (F15) | (a) 기본 공개(링크 아는 사람만 열람, 검색·목록 노출 없음) · (b) 기본 비공개 | **(a)** — 3분 공유 흐름에서 한 단계 줄임. 목록 노출이 없으니 "링크 = 초대장" |
| Q3 | 카테고리 축소 방식 (F16) | (a) 3~4종 선택 입력(예: 일상·생일·기념일·기타) · (b) 자유 태그 최대 3개 · (c) 제거 | **(a)** — 선택 사항으로 두고 생성 흐름에서는 기본값. 3분 흐름 방해 없음 |
| Q4 | 꾸미기 범위 (F27) | 현재: 프리셋 · 테마 6종 · 레이아웃 4종(grid/list/masonry/carousel) · 색상 편집 · 프로필 배지 6종 · 소셜 링크 8종(미사용) | **테마 프리셋 6종 + 레이아웃 2종(grid/list) + 강조색 1개 + 소셜 링크** 유지. 배지·masonry·carousel·세부 색 편집은 삭제 |
| Q5 | 화면 설정 범위 (F29) | 현재: 테마(라이트·다크·시스템) · 언어 · 글자 크기 · 컴팩트 모드 | **테마 + 언어**만. 라이트 모드는 디자인 토큰 도입(어차피 필요)으로 비용이 작음. 글자 크기는 브라우저 확대로 대체, 컴팩트는 삭제 |
| Q6 | 관리자 최소 범위 (F36·F37) | 공지 CRUD·문의 답변은 확정. 추가로 (a) 사용자 목록(읽기 전용) · (b) 대시보드 숫자 3개(사용자·위시리스트·미답변 문의) | **(a)+(b)** — 문의 응대에 사용자 확인이 필요하고, 대시보드는 숫자만 |
| Q7 | 남용 방지 한도 (D06) | 요금제 제한은 언젠가로 미뤘지만, 한도가 없으면 무료 티어 DB 용량을 한 사람이 채울 수 있음 | **고정 상한만 유지**(예: 위시리스트 20개, 위시리스트당 아이템 100개). 요금제와 무관한 안전장치 |
| Q8 | 비로그인 공개 위시리스트 전체 목록 API (D08) | (a) 삭제 · (b) "둘러보기" 기능으로 유지 | **(a)** — Q2(a)의 "링크 아는 사람만"과 충돌. 둘러보기는 비목표 |
