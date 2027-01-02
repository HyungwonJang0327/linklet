# user todo — 사용자가 직접 해야 하는 작업

> 계정·콘솔·운영 설정처럼 에이전트가 하지 않는(또는 할 수 없는) 작업. 끝나면 체크하고 날짜를 적는다.

## 즉시

- [x] **`REVALIDATE_SECRET_TOKEN` 교체** (2026-10-04 확인 — 운영에서 옛 값 401) — 과거 커밋 `2b39a31` 에 토큰 값이 하드코딩되어 공개 이력에 남아 있다 (AUDIT H13). 운영(Vercel Production 환경변수)과 로컬 `.env.*` 모두 새 무작위 값으로 바꾸고 재배포. 교체 후 알려주면 `.gitleaksignore` 에 해당 fingerprint를 추가해 전체 이력 스캔을 통과시킨다
  - 완료 조건: 운영 `/api/revalidate`·`/api/auth/cleanup-sessions` 가 옛 값으로 401/403

## v2 CI 첫 통과 직후

- [x] main 브랜치 보호 켜기 (PR 필수·승인 0명, 필수 체크 `quality`·`gitleaks`, 강제 push·삭제 금지, 관리자 예외 허용) — 사용자 승인 후 `gh api` 로 적용 (2026-10-04, PR #1 병합 `15ef23d`)
- [x] (2026-12-13 적용 — 사용자 요청, `main` 과 같은 설정을 `gh api` 로, 비교 일치 확인) (2026-12-13, decisions/branch-strategy.md 확장 지점) `develop` 브랜치 보호 여부 — 지금은 `main` 만 보호(필수 체크 `quality`·`gitleaks`·`e2e`, PR 필수·승인 0명, 강제 push·삭제 금지, 관리자 예외 허용). `develop` 도 같은 수준으로 할지 정하면 `gh api` 로 적용(사용자 승인 후)

## 기능 이식 시점

- [ ] (F19 미리보기·아이템 화면) 제목·설명·사이트명의 말줄임은 화면에서 CSS 로(`line-clamp`·`text-overflow: ellipsis`) — 서버는 200·1000·100 자에서 자르기만 하고 `…` 를 붙이지 않는다(`LINK_PREVIEW_TEXT_MAX`, decisions/link-preview.md P13, 2026-12-13 사용자 결정)
- [ ] (F19 미리보기·아이템·공유 화면) 미리보기에서 온 제목·설명·사이트명은 React 텍스트 노드로만 넣는다 — `dangerouslySetInnerHTML` 금지. 서버가 bidi·제로폭·제어 문자를 지우지만(decisions/link-preview.md P14) HTML 로 해석하면 그 방어가 무의미해진다(2026-12-13 보안 L-2)
- [ ] (F13 TanStack Query 도입 때) 기능 훅은 `shared/lib/fetch-client` 의 `apiFetch` 로만 요청하고 query 함수의 `signal` 을 넘긴다. 기본 `retry` 는 `isRetryableClientError(error.code)` 로(코드 표 + `NETWORK` ✓·`UNKNOWN` ✗), 에러 문구는 `errorMessageKey(error.code)`, 429 의 `retryAfterSeconds` 는 있으면 안내에 쓴다 — `ApiClientError` 가 아닌 값(취소 등)은 그대로 둔다 (decisions/fetch-client.md, 2026-12-13)
- [ ] (F19 미리보기 훅) 링크 미리보기 요청은 **재시도를 끈다**(`retry: false`) — TanStack Query 기본 3회 재시도가 `UPSTREAM_FAILED`·`RATE_LIMITED` 에 붙으면 같은 쇼핑몰에 반복 요청(기존 결함 14)이 클라이언트에서 다시 생기고, 실패 요청도 빈도 한도(사용자당 60초 20회, R1)를 세서 한도를 3배로 쓴다(리뷰 2026-12-13 Info)
- [ ] (F19 미리보기 화면) `VALIDATION_FAILED` + `not_allowed` 문구는 "입력이 틀렸다"로 읽히지 않게 — 사용자가 공개 주소를 넣었어도 쇼핑몰이 비표준 포트·다른 스킴으로 리다이렉트하면 같은 코드다(link-preview L5, 리뷰 2026-12-13 Info). 예: "이 주소는 미리보기를 가져올 수 없어요. 직접 입력해 주세요"
- [x] (2027-01-02 사용자 실행 — 올리기·공개 주소로 읽기·지우기 통과) `cd v2 && pnpm storage:check` 로 R2 실제 연결 확인 (F20 — 작은 파일을 올리고 읽고 지운다. 값은 출력하지 않는다)
- [x] Cloudflare 계정·R2 버킷 생성, 키 발급 (2027-01-02 — 개발용 `linklet-dev`, 키는 그 버킷 전용, `v2/.env.local` 입력 완료는 사용자 확인)
- [x] Sentry 프로젝트 생성, DSN 발급 (2026-11-23 — 수동 생성, Error Monitoring 만, 리포 연결 안 함, DSN 은 `v2/.env.local`)
- [ ] Sentry 소스맵 업로드 — org·project 슬러그 확인 + Auth Token 발급(scope: project:releases, org:read) → Vercel 운영 env `SENTRY_AUTH_TOKEN` (첫 배포 때. 로컬 `.env.local` 에는 넣지 않는다 — 빌드마다 업로드된다). 그때 GitHub 리포 연결도 함께(의심 커밋)
- [x] Google OAuth 클라이언트에 v2 로컬·운영 리디렉션 URI 추가 (2026-11-23 — 기존 클라이언트 재사용. Better Auth 콜백 `/api/auth/callback/google` 이 기존 NextAuth 와 같은 경로라 추가 등록 없음. `v2/.env.local` 에 GOOGLE_CLIENT_ID·GOOGLE_CLIENT_SECRET 복사, BETTER_AUTH_SECRET 새로 생성)
- [x] v2 로컬에서 실제 Google 로그인·로그아웃 확인 (2026-11-23 완료 — `pnpm dev` → /ko/login → Google → 랜딩 로그아웃 버튼 → 로그아웃 → get-session null. F08 동등성 확인). Vercel 프리뷰 도메인은 첫 배포 때 리디렉션 URI 추가

## Phase 4 화면·훅 (사용자 담당 — 서버는 메인, `migrator-todo.md` Phase 4)

서버 API 가 생길 때마다 메인이 보고에 엔드포인트·에러 코드·DTO 타입·Server Component 용 서비스 함수를 적는다. 위 "기능 이식 시점" 의 F13·F19 항목(재시도·문구·말줄임·`dangerouslySetInnerHTML` 금지)도 여기서 같이.

- [x] (2027-01-02 결정 — TanStack Query 는 설치함. Radix Dialog 는 F17, `@dnd-kit/*` 는 F22 때 `dependencies.md` 의 버전으로 설치) (화면 작업 전, 결정) 화면 의존성 — `decisions/dependencies.md` 행이 먼저 있어야 설치할 수 있다(CLAUDE.md §6). 메인이 /decide 로 표를 만든다: `@tanstack/react-query`(F13), Radix Dialog(F17 — `shared/ui` Dialog 하나), `@dnd-kit/*`(F22 — 키보드 정렬), `lucide-react`(첫 UI — 결정은 있고 설치 때 크기 기록)
- [ ] (결정 2027-01-03 — 항상 목록으로, url-design U5) F13 목록 화면을 만들 때 로그인 뒤 이동을 `/{locale}/wishlists` 로 바꾼다 — `google-sign-in-button.tsx` 의 `callbackURL` 과 이미 로그인한 사용자의 `login/page.tsx` 이동
- [ ] F13 TanStack Query 기반 — `QueryClientProvider`, `features/wishlist/hooks/query-keys.ts` 하나, 목록 화면 4상태(시안 `wishlists-states.html`, CLAUDE.md §4-4 본보기). `EmptyState` heading 레벨(migrator-todo Phase 1 "(낮음)" 항목 — `shared/ui` 라 이쪽)
- [ ] F14·F15 생성 3분 흐름(시안 `create-flow.html`) — 제출 중 중복 실행 막기, 미리보기 실패해도 이름만으로 담기
- [ ] F16 카테고리 값 → 사전 키 매핑 한 곳(함정 11)
- [ ] F17 편집·삭제(Dialog — 포커스 가두기·Esc·포커스 복귀) · F19 아이템 추가 · F21 수정·삭제·받음 표시·일괄 삭제(연타 방지·낙관적 업데이트 여부) · F22 순서 변경(드래그 + 키보드)
- [ ] F20 이미지 업로드 화면 — `POST /api/uploads` 에 파일을 본문 그대로(`Content-Type: image/…`) 보내고, 받은 `url` 을 아이템의 `imageUrl` 로 저장한다. 실패 문구는 `uploadErrorMessageKey(error)`(`@/features/image-upload`). 파일 선택의 `accept` 는 `IMAGE_EXTENSIONS` 의 키, 크기 안내는 `MAX_IMAGE_BYTES`. 이미지를 빼고 저장하면 파일이 지워져 되돌릴 수 없다. 처음 붙일 때 실제 R2 에 올라가는지 확인. 올리기 전에 canvas 로 **방향을 적용해** 다시 그리고 4MB 이하로 줄인다(서버가 부가 정보를 지우면서 회전 정보도 사라진다)(`decisions/image-upload.md`)
- [ ] (F21 화면) 일괄 삭제의 `409 CONFLICT` — `errors.CONFLICT` 문구로 새로고침 유도, 새로고침 뒤에도 다시 409 면 문의 안내(문의 기능 F30 전에는 문구만). 어떤 아이템이 문제인지는 응답에 없다 — 남의 것인지 드러내지 않기 위해(decisions/wishlist.md W16·W20)

## 첫 배포 시점

- [ ] v2용 Neon DB 준비 (기존 프로젝트의 새 브랜치 또는 새 프로젝트) — 무료 한도 확인
- [ ] Vercel 프리뷰 프로젝트(`v2/` 루트) 여부 결정·생성, Node 24 설정, 환경변수 등록
- [ ] 운영용 R2 버킷(`linklet-prod`)·전용 키·공개 도메인 — `r2.dev` 는 개발용이라 운영에는 Cloudflare 에 등록한 도메인이 필요하다
- [ ] 이미지 공개 도메인을 연결하기 전에 메인과 캐시 정책을 정한다 — 지운 사진이 Cloudflare 캐시에 남을 수 있다(image-upload 확장 지점). 도메인은 앱과 다른 호스트로 하고 `X-Content-Type-Options: nosniff` 를 붙인다. Cloudflare 사용량·결제 알림도 켠다
- [ ] Vercel WAF 레이트 리밋 규칙 1개 (`/api/link-previews`) — 조건 `Request Path Equals`, 키 IP, 수치는 코드 측(사용자별 60 초 20 회)보다 느슨하게 (link-preview R7)
- [ ] 첫 배포 직후 로그에 `Rate limiting could not determine a client IP` 경고가 없는지 확인 — 있으면 메인에게 알린다(Better Auth IP 헤더 설정 조정, link-preview R8)
- [ ] 운영 DB 마이그레이션에 `20261212093940_add_rate_limits`(`rate_limits`)·`20261212094450_add_request_rate_limits`(`request_rate_limits` — 없으면 `/api/link-previews` 가 500) 포함 확인 — 없으면 운영에서 `/api/auth/*` 요청이 빈도 제한 조회에서 실패한다. 적용은 사용자가 직접(`prisma migrate deploy`)

## 교체 후

- [ ] 기존 S3 버킷(`linklet-image`) 비우고 삭제, AWS 키 폐기
- [ ] 기존 앱용 환경변수 정리
