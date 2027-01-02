# mvp todo — Phase 로드맵

> 규칙은 `todo/README.md`. 역할별 세부 항목은 `{역할}-todo.md`, 사용자 작업은 `user-todo.md`.
> 이식 순서의 근거는 `audit/FEATURES.md` "순서" 열. Phase는 그 순서를 묶은 것이다.

## 운영 원칙

- **세분화 시점**: Phase 0·1은 역할별 todo에 커밋 단위로 적었다. Phase 2 이후는 여기에 FEATURES 행 단위로 두고, **이전 Phase 완료 시** 역할별 todo로 옮겨 커밋 단위로 쪼갠다(옮긴 뒤 여기서는 체크박스를 뺀 요약만 남긴다)
- **Phase 완료 조건(공통)**: 해당 FEATURES 행 상태가 `이식 완료` 이상 + develop CI 통과 + `/log`. 첫 배포(Phase 5) 이후에는 프리뷰 배포까지 성공
- **배포 가능한 상태 유지**(INTENT 제약): 기존 앱은 교체 전까지 운영 중이므로, v2는 "main CI가 항상 초록"을 배포 가능 상태로 본다
- **진행 방식**: 시간 날 때마다 진행. 기간·목표일은 산정하지 않는다 (`decisions/roadmap.md`)

| Phase | 내용 | FEATURES |
|---|---|---|
| 0 | 준비 — 기준선 E2E·파서 정답 fixture·UI 리디자인 시안·디자인 토큰 | — |
| 1 | 기반 | F01–F07, I01 |
| 2 | 인증 | F08–F10 |
| 3 | 링크 미리보기 | F11, F12, F18 |
| 4 | 핵심 흐름 | F13–F17, F19–F22, F39 |
| 5 | 공유 + 첫 배포 | F23–F26 |
| 6 | 꾸미기·설정 | F27–F32 |
| 7 | 관리자 | F33–F37 |
| 8 | 교체 | — (완료 기준 1·9) |

## Phase 0 — 준비

이식의 정답지를 먼저 만든다. 기존 앱(루트) 코드는 수정하지 않는다. 커밋 단위 항목은 역할별 todo에만 적는다(체크는 그쪽에서).

- [x] 기준선 E2E 실행 환경 결정 (2026-10-04, bddcbb5 — 로컬 Docker 전용 컨테이너 + db push, testing T8) — 기존 앱을 어떤 DB로 띄울지(로컬 Docker Postgres에 기존 스키마 적용 방식 / dev DB 읽기 전용 시나리오만). tester 규칙상 dev·운영 DB에 테스트 금지, 기존 마이그레이션은 드리프트(H5)로 그대로 재현 안 됨 → `/decide`
  - 완료 조건: `decisions/testing.md` 에 기준선 E2E 환경 추가 / 커밋: `docs(decisions): 기준선 E2E 실행 환경 결정` / 담당: 메인
- [x] 기준선 E2E 3건 + 파서 정답 fixture → `tester-todo.md` Phase 0 (2026-11-10 — 스크립트·project·E2E 31건·fixture 12쌍 전부 완료)
- [x] 디자인 검토(방향·핵심 화면·토큰 대비) → `designer-todo.md` Phase 0 (2026-11-08, 4건 모두 완료)

### UI 리디자인 (담당: 메인, `decisions/roadmap.md`)

시안은 `design/mockups/` 정적 HTML. 외부 스크립트 없이 열리게, 색·간격은 CSS 변수(토큰 후보)로만 쓴다.

- [x] 시각 방향 후보 시안 3개 (2026-11-08, bd5a657 — designer 검토 완료, 추천 A. 사용자 선택은 다음 항목) — 같은 화면 2개(공유 페이지·내 위시리스트 목록)를 방향별로. 세 안 모두 `decisions/roadmap.md` UX 원칙(직관성, UX로 유명한 서비스들의 장점)을 지키고 시각 무드(색·타이포·밀도)만 다르게. 방향마다 무드 한 줄·색·타이포
  - 완료 조건: `design/mockups/direction-{a,b,c}.html` + `design/README.md`(보는 법), designer 대비 검토 후 사용자 선택 / 커밋: `docs(design): 시각 방향 후보 시안 3개 추가`
- [x] 선택한 방향 기록 (2026-11-08 — B 깨끗한 캔버스, `decisions/design-direction.md`)
  - 완료 조건: `decisions/design-direction.md` (선택·이유·기각안) / 커밋: `docs(decisions): UI 시각 방향 결정`
- [x] 핵심 화면 시안 (2026-11-08, `3a12817`~`317a08a` 시안 6개 + 공통 토큰·스타일, `1921caa`·`2ac786a` designer 2차 검토 반영) — 랜딩·로그인, 내 위시리스트 목록(로딩·비어 있음·에러·정상), 생성 3분 흐름, 상세(아이템 추가), 공유 페이지(프리셋 2개 이상), 라이트·다크
  - 완료 조건: `design/mockups/*.html`, designer 흐름·접근성 검토 반영, 카테고리·설정 메뉴 구조가 시안 안에 들어감 / 커밋: 화면별 `docs(design): {화면} 시안 추가`
- [x] 시안에서 디자인 토큰 추출·결정 (2026-11-08 — `decisions/design-tokens.md`, 출시 스킨 3종)
  - 완료 조건: `decisions/design-tokens.md` (색 라이트·다크·간격·반경·그림자·타이포, 대비 4.5:1 검증표, **스킨 표 — 기본 B + 후보 A·C, 출시 스킨 수 확정**, `decisions/app-skin.md`) / 커밋: `docs(decisions): 디자인 토큰 체계 결정`

## Phase 1 — 기반 (F01–F07, I01)

순서: 공통 응답·환경 → DB → 화면 뼈대 → 에러 화면. 커밋 단위는 `migrator-todo.md`·`tester-todo.md` Phase 1. 아래는 요약이며 체크는 역할별 todo에서 한다.

- Docker Postgres 로컬·CI 환경 (`v2/docker-compose.yml`, CI service container) — T5
- F07 API 응답·에러 헬퍼 + `AppError` (zod 설치 포함)
- F01 환경변수 스키마 `shared/config/env.ts`
- I01 헬스 체크 (`/api/health`, 실패 시 일반 문구)
- F02 Prisma 7.10.0 + 첫 마이그레이션(위시리스트·아이템·공지·문의 — 인증 테이블은 F08 마이그레이션) + `down.sql` 스크립트 + 시드(환경 가드)
  - 선행 결정: id 생성 방식(cuid2 / UUID v7), `down.sql` 생성 명령 (planning 미결)
- 디자인 토큰 `@theme` 적용 (`decisions/design-tokens.md` 기준) — 이후 모든 화면은 `design/mockups/` 시안 기준
- F04 i18n 사전 3개 + 타입 안전 `t()` + 키 집합 테스트
- F03 root layout `<html lang>` + `[locale]` 레이아웃
- F05 `proxy.ts` Accept-Language 리다이렉트 (`ko/en/ja`)
- F06 `not-found`·`error`·`global-error` + Sentry (사용자: Sentry DSN 발급 선행) — Sentry 요구(2026-11-12): `captureException` 전에 `beforeSend` 로 `exception.values[].value`·breadcrumbs·request 에 `redact()` 적용, `sendDefaultPii: false`, console 통합 끔(이중 전송)
- CI에 E2E 단계 추가 (Playwright 브라우저 설치, Docker Postgres) — 완료 기준 5의 틀

## Phase 2 — 인증 (F08–F10)

- [x] F08 Better Auth + Prisma 어댑터, Google 로그인·로그아웃, 인증 테이블 마이그레이션 (2026-11-23 동등성 확인 — `migrator-todo.md` Phase 2, 사용자 로컬 Google 로그인·로그아웃 확인)
  - env·로그 요구(security-reviewer 2026-11-12): `BETTER_AUTH_SECRET` minLength 32, `BETTER_AUTH_URL` origin == `NEXT_PUBLIC_APP_URL` origin 교차 검증, **production 이면 `NEXT_PUBLIC_APP_URL`·`BETTER_AUTH_URL`·`R2_PUBLIC_BASE_URL` https 강제**(Better Auth 는 https 일 때만 Secure 쿠키), Better Auth `logger` 옵션을 우리 `logger` 로 연결(기본 로거가 에러 객체·요청 정보를 찍는지 확인), `generateId: false`(db-migration M5)
- [x] F10 권한 판정 계층 (2026-11-23 동등성 확인 — 판정표 단위 24건, `decisions/authorization.md`. 관리자 콘텐츠 제재 화면·API 는 F40 후보로 migrator-todo)
- [x] F09 라우트 보호 (2026-11-23 이식 완료 — 구간 layout 서버 판정, 제자리 401·403, `authInterrupts`. 2026-11-25 동등성 확인 — 세션 주입 E2E 6건 `5e0bf53`)
- [x] E2E 세션 주입 헬퍼 (2026-11-25, tester `fd93e39`~`c20bd32` — testing T13: E2E 서버를 통합 테스트 DB 에 연결, globalSetup 시드(user·admin), `signInAs` 서명 쿠키, F08·F09 E2E +9, CI e2e 잡 service container. 전제 `affa4e8` TLS 가드 로컬 예외)
- [x] security-reviewer 검토 (2026-11-28 — Critical·High 없음, Medium 1·Low 5·Info 5. 반영 `d4a0330` impersonation 끔(authorization P8) · `5c36d2e` 배포 운영 `LINKLET_E2E` 거부 · `c73c207` 공개 더미 시크릿 거부 · `1311716` 서버 getSession disableRefresh · `b3606fd` ESLint 시드 패턴 · `c5e1509` DSN https. 이전 요구(11-12·11-15) 전부 반영 확인. tester 후속 2건은 tester-todo, F40 메모는 migrator-todo)

## Phase 3 — 링크 미리보기 (F11, F12, F18)

커밋 단위는 `migrator-todo.md`·`tester-todo.md` Phase 3(2026-11-28 세분화). 순서: 결정(`decisions/link-preview.md` — safe-fetch 정책·HTML 파서 라이브러리·기존 파서 결함 16개 처리·F12 코드 측 범위) → F11 → F18 → 스키마·서비스·API → F12 → security-reviewer.

- [x] 결정 — `decisions/link-preview.md` 4건 (/decide, 사용자) (안건 1·2 2026-11-29, 안건 3·4 2026-12-12)
- [x] F11 `shared/lib/safe-fetch` (2026-12-12, `e4f7740`~`e7a00db` + 우회 모음 `740ea00`·`3fb921d` — 동등성 확인) (DNS→IP 검사, 리다이렉트 재검사, 크기·시간 제한) — 3커밋(IP 정책·호스트 검사·fetch 본체) + tester 우회 시도 모음
- [x] F18 파서 이식 (2026-12-12, `9b609ea` 이식 + 결함 수정·가격 변환 — 동등성 확인) — Phase 0 fixture로 동등성. 이식 → 결함 수정(코드 + 정답 갱신 쌍) → 가격 숫자·통화 변환(data-model D5)
- [x] F12 요청 빈도 제한 (2026-12-12, `ddfa131` Better Auth DB 저장 + `7a5f8ac` 사용자별 429 — 동등성 확인. WAF 는 첫 배포 때) (Vercel WAF는 첫 배포 때, 코드 측은 Better Auth 내장 + 429 스키마) — Better Auth 기본은 **메모리 저장**이라 Vercel 서버리스에서 사실상 무효(인스턴스별, AUDIT M4 유형). `rateLimit.storage: 'database'` + rateLimit 테이블 마이그레이션 필수 (security-reviewer 2026-11-28 Info 7)
- [x] `POST /api/link-previews` (로그인 필요) (2026-12-12, `508f979`)
- [x] security-reviewer 검토 (2026-12-12, `8897d14` — Critical 0·High 1·Medium 3·Low 6. H-1 해결, 파서 메모리 증폭 해결 `128adaf`. 남은 조치는 security-reviewer-todo)
- [x] (2026-12-13 — M-1 `7d2f3ce`·`35d0833` · M-2 `4c053ce`·`af87a05`·`3b86f37` · M-3 `9fd6257`·`7a49b7f` · L-1 `4e0dcee`·`52832ca`·`b15e918` · L-2 `1352c2d` · L6 `b3dffa3`·`0c72d77`·`86c1f42`. 상세는 security-reviewer-todo) Phase 3 보안 지적 조치 — 이번 브랜치 범위 M-1~M-3·L-1·L-2·L6 차단 규칙 로그(사용자 결정 2026-12-12), L-3~L-6 은 해당 시점으로 미룸

## Phase 4 — 핵심 흐름 (F13–F17, F19–F22, F39)

커밋 단위는 `migrator-todo.md`(서버 — 메인)·`user-todo.md`(화면·훅 — 사용자)·`tester-todo.md`·`security-reviewer-todo.md` Phase 4(2026-12-13 세분화). 순서: 결정 → 기능 폴더(스키마·DTO·상한) → API(목록 → 생성 → 상세·수정·삭제 → 아이템 추가·수정·삭제·일괄 삭제·순서) → security-reviewer → F20(결정 + R2 준비 뒤). 화면은 API 가 생기는 대로 사용자가 붙이고, E2E 는 화면 뒤.

- [x] (2026-12-13) 결정 — `decisions/wishlist.md` 5건(입력 규칙·생성 요청 모양·상한 경쟁 조건·응답 DTO·아이템 API 모양) (/decide, 사용자)
- [x] (2026-12-13 — error-handling E7) 결정 — 쓰기 API Origin 검사(security-reviewer L-5)
- [x] (2027-01-02) 결정 — 화면 의존성(TanStack Query·Radix Dialog·dnd-kit) — `decisions/dependencies.md`
- [x] (2027-01-03) 결정 — 로그인 뒤에는 항상 목록으로(url-design U5)
- [ ] F13 내 위시리스트 목록 — 4상태 본보기, TanStack Query 도입
- [ ] F14·F15·F16·F39 생성 흐름(3분), 기본 공개, 카테고리 기본값, 남용 방지 상한
- [ ] F17 편집·삭제 — `shared/ui` Dialog (Radix — `decisions/dependencies.md` 기록 선행)
- [ ] F19 아이템 추가 (링크 자동 채움)
- [ ] F20 이미지 업로드 R2 (사용자: Cloudflare R2 선행)
- [ ] F21 아이템 수정·삭제·받음 표시·일괄 삭제
- [ ] F22 아이템 순서 변경 (드래그·키보드)
- [ ] 기준선 E2E 대응 시나리오를 v2에서 통과 (동등성 확인)

## Phase 5 — 공유 + 첫 배포 (F23–F26)

- [ ] F23 `shareId` 공유 URL
- [ ] F24 공유 페이지 서버 렌더 + OG 메타 + 공개용 select
- [ ] F25 공유 링크 복사
- [ ] 결정: 503 점검 화면(페이지) 필요 여부 — 지금은 DB 실패 등 렌더 실패가 전부 500 경계(E1: 일반 요청의 DB 실패는 INTERNAL). 점검 화면을 두려면 E1·E4 변경(사용자 질문 2026-11-23). 첫 배포 전 /decide
- [ ] F26 GA
- [ ] 핵심 흐름 E2E(로그인 → 생성 → 아이템 추가 → 공유 열람) CI 통과 — 완료 기준 5
- [ ] 결정: 배포 브랜치·hotfix·릴리스 태그 — Vercel 운영 배포 브랜치(`main` 예정)와 `develop` 프리뷰 여부, 긴급 수정 흐름(`main` 에서 따서 `main`·`develop` 양쪽 반영 여부), 릴리스 태그 규칙. 첫 배포 전 /decide (decisions/branch-strategy.md B5, 2026-12-13)
- [ ] 첫 배포: Vercel 프리뷰(`v2/` 루트) + Neon v2 DB + WAF (사용자 작업 선행)
  - 배포 뒤 수동 확인(security-reviewer 2026-11-28 미확인): 실제 `Set-Cookie` 가 `__Secure-better-auth.session_token; Secure; HttpOnly; SameSite=Lax` 인지, Better Auth rate limit 이 DB 저장으로 동작하는지
  - 배포 뒤 실측(security-reviewer 2026-12-13 재검토 — 추정으로 남은 전제 3건): ① Vercel 이 넘기는 `x-forwarded-for` 가 항상 주소 1개인지(link-preview R8 — 아니면 로그인 빈도 제한이 공유 버킷) ② Vercel 런타임 로그가 콘솔 줄에 붙이는 요청 메타데이터(경로·클라이언트 IP)— 있으면 `link_preview.fetch_failed` 의 host 가 사람과 연결된다(안건 5 L1 전제) ③ 한 함수 인스턴스가 요청을 동시에 처리하는지(파서는 동기라 막히는 범위가 달라진다 — H5)
- [ ] 수동: 카카오톡·슬랙 링크 미리보기 — 완료 기준 2

## Phase 6 — 꾸미기·설정 (F27–F32)

- [ ] F27 테마 프리셋 6 + 레이아웃 2 + 강조색 + 소셜 링크
- [ ] F28 프로필
- [ ] F29 화면 설정 (스킨·모드·언어 — `decisions/app-skin.md`)
- [ ] F30 사용자 문의
- [ ] F31 공지 열람
- [ ] F32 세션 관리
- [ ] 완료 기준 10 측정 (로그인 후 첫 공유 3분)

## Phase 7 — 관리자 (F33–F37)

- [ ] F33 관리자 접근 제어 (서버 확인)
- [ ] F34 공지 관리
- [ ] F35 문의 관리
- [ ] F36 사용자 목록
- [ ] F37 대시보드 숫자 3개

## Phase 8 — 교체

- [ ] `/parity` — 유지·개선 행 전부 `동등성 확인` (완료 기준 1)
- [ ] `/audit` — high 12개 해결 확인 (완료 기준 3), 취약점 0 (완료 기준 4)
- [ ] `/baseline` — `audit/BASELINE-after.md` 전후 비교
- [ ] README 전후 비교·설계 결정 링크 (완료 기준 9)
- [ ] 교체: `v2/` → 루트, 기존 코드 일괄 제거([기존 코드 제거] 커밋 분리), Vercel 운영 프로젝트 전환
- [ ] 사용자: 기존 S3 정리, 기존 환경변수 정리
