# security-reviewer todo

> 규칙은 `todo/README.md`. Phase 전체는 `mvp-todo.md`. Phase 2 이후는 Phase 1 완료 시 세분화한다.
> 에이전트 정의: `.claude/agents/security-reviewer.md`

## Phase 0

(없음)

## Phase 1

- [x] F07 응답 헬퍼 — 내부 에러 메시지·스택 노출 경로 없음 (H8) (2026-11-12 — 조건부 통과 → high 1·medium 3 반영 완료, 로거 요구사항은 migrator F01 항목으로 이관)
  - 완료 조건: 지적 목록 반환 (커밋 없음)
- [x] F01 환경변수·로거 — 시크릿 값 출력, 클라이언트 번들에 서버 변수 혼입, 로그 개인정보 (2026-11-12 — 조건부 통과 → medium 3·low 4 반영, https 강제는 F08·Neon 호스트 마스킹은 F02 로 이관)
  - 완료 조건: 지적 목록 반환 (커밋 없음)
- [ ] F02 시드 환경 가드 — 원격·운영 DB 접속 시 즉시 종료 (H12)
  - 완료 조건: 지적 목록 반환 (커밋 없음)

## Phase 2

- [x] F08·F09·F10 인증·권한·세션 + TLS 가드 로컬 예외(testing T13) + E2E 세션 주입 인프라 (2026-11-28 — Critical·High 없음, Medium 1(impersonation 기본 노출 → P8 끔)·Low 5·Info 5, 이전 요구 11-12·11-15 전부 반영 확인. 쿠키 속성·cookieCache·로그아웃 세션 삭제·CSRF origin 검사·role 상승 경로·판정표·layout 우회 라우트·TLS 로컬 예외 변형 23종·더미 시크릿 운영 유입 경로·로그 PII 확인. 미확인: 운영 Set-Cookie 실측, 서버리스 rate limit 실측 — mvp-todo 첫 배포 항목)
  - 완료 조건: 지적 목록 반환 (커밋 없음)

## Phase 3

- [x] (2026-12-12 검토 완료 — Critical 0 · High 1 · Medium 3 · Low 6. SSRF 흐름·S10·SQL·CSRF·로그·시크릿은 문제 없음. 조치는 아래 "Phase 3 검토 지적" 에서 사용자 결정) F11 safe-fetch · F18 파서 · F12 요청 빈도 제한 · `POST /api/link-previews` — SSRF(DNS→IP·리다이렉트 재검사·크기·시간·og:image), 요청 빈도 제한 DB 저장 (mvp-todo Phase 3 마지막 항목)
  - 완료 조건: 지적 목록 반환 (커밋 없음)
  - 검토 때 판단할 것(2026-12-12 F11 IP 정책 구현 중 발견, 메인): link-preview S1 목록에 없는 IPv6 범위 2개 — `fec0::/10`(폐기된 사이트로컬), `::/96`(폐기된 IPv4-compatible, 예: `::127.0.0.1` 은 지금 **허용**으로 판정된다). 실제 경로가 잡히는 환경은 드물지만 S1 에 행을 추가할지 — 추가하면 `ip-policy.ts` 2줄 + 경계값 테스트
- [x] (2026-12-12 — 문제 없음: 문자 집합·253자·redact·JSON 직렬화로 로그 주입 불가, 사용자 식별자 같은 줄에 없음) (Phase 3 검토에 포함) `shared/lib/log-format` 허용 목록에 `host` 추가(2026-12-12, link-preview 안건 5) — 호스트명 모양 검사·마스킹이 충분한지, 서비스 로그에 사용자 식별자가 같은 줄에 없는지 확인
  - (해결 2026-12-12 — S1 갱신·`ip-policy.ts` 추가, 검토 때는 목록이 충분한지만 확인) 추가 실측(2026-12-12 tester 우회 시도 모음): S1 밖이라 지금 **허용**되는 범위 — IPv4-compatible `::/96`(`::127.0.0.1`·`::a9fe:a9fe`), 6to4 `2002::/16`(`2002:7f00:1::` = 127.0.0.1 내장), Teredo `2001::/32`, 로컬 NAT64 `64:ff9b:1::/48`, IPv4-translated `::ffff:0:0/96`, `fec0::/10`, `100::/64`, `192.88.99.0/24`. 전환 게이트웨이가 있는 망에서만 내부 IPv4 로 이어진다(Vercel 함수의 IPv6 송신 경로 여부 확인 필요). 막기로 하면 S1 갱신 → `ip-policy.ts` 목록 추가 → `bypass.test.ts` 의 `it.todo` 7건을 실제 테스트로

### Phase 3 검토 지적 (2026-12-12, 조치는 사용자 결정)

- [x] (해결 2026-12-12 — (a)(b) 정규식 선형화 + 시간 예산 테스트, `maxDuration = 15`. (c) link-preview H5: parse5 트리 어댑터를 감싸 깊이 256·foster parenting 형제 1000 에서 멈추고 앞부분만 질의(`parser/bounded-load.ts`). 2MB 공격 패턴 14종 + 무작위 950 패턴 최악 1.3초(선형). 측정 중 `insertBefore`·`insertTextBefore` 의 형제 `indexOf` 제곱도 발견해 같이 막음) **H-1 파서 CPU 고갈** — 8초 상한은 네트워크에만 걸리고 파싱은 동기·무제한. (a) `parser/price-format.ts` `replace(/[.,]+$/, '')` O(n²) — `1` + 쉼표 6만 자 + `1` 에 1.8초(메인 재현 1834ms) (b) `parser/srcset.ts` `replace(/,+$/, '')` 같은 패턴 — 4만 자 0.6초 (c) 깊은 중첩 HTML — 1.6만 겹 3.2초(메인 재현), parse5·cheerio 에 깊이 제한 없음. 2MB 면 분 단위. 조치: 정규식 2건 선형화(구현 결함) + 파싱 시간·깊이 상한(결정 필요 — worker 시간 예산 / 깊이 제한 / 입력 축소) + `route.ts` `maxDuration`
- [x] (해결 2026-12-12, `8514adc`·`128adaf` — 사용자 결정 노드 10만: link-preview H5 에 요소·주석 노드 수 상한. `<dd><b>` 2MB 가 요소 10만 개·힙 약 85MB·파싱 50ms, 2MB 패턴 11종 1초 안) (추가 2026-12-12, 메인이 H-1 (c) 측정 중 발견) **파서 메모리 증폭** — 서식 요소 재구성으로 2MB 입력이 요소 150만 개가 된다. `<dd><b>` 반복 2MB 에 힙 **1.19GB**(Node 24, `--expose-gc` 측정), 시간은 약 1초(선형). 함수 메모리(Vercel)를 넘기면 인스턴스가 죽는다. H5 어댑터에 요소 수 상한(예: 10만 — 실제 페이지는 수천)을 더하면 같은 방식으로 막힌다 — 상한 값·추가 여부 사용자 결정

조치 범위(사용자 결정 2026-12-12): **이번 브랜치 = M-1·M-2·M-3·L-1·L-2 + 차단 규칙 로그(link-preview L6, 결정 변경 확인 후)**. L-3~L-6 은 표시한 시점에.

- [x] (해결 2026-12-13, `7d2f3ce`·`35d0833`·`7189462` — 실측: 헤더·breadcrumb 둘 다 있었다. `tracePropagationTargets: []` + NodeFetch `breadcrumbs: false`, 수신 헤더 테스트 4건) M-1 Sentry 기본 통합(undici 계측)이 safe-fetch 외부 요청에 `sentry-trace`·`baggage` 헤더를 붙이거나 URL 을 breadcrumb 으로 남길 가능성 — **미확인**, 로컬 서버로 수신 헤더를 단정하는 테스트로 확인 필요
- [x] (해결 2026-12-13, `b635924`·`4c053ce`·`af87a05`·`3b86f37` — 사용자: A안. 헤더 명시 + 판정 통합 테스트(운영 모드 공유 버킷 포함) + SDK 경고를 `logger.unexpected` 로 Sentry. 공유 버킷 자체는 SDK 동작이라 남고, 생기면 바로 알림) M-2 Better Auth 가 IP 를 못 구하면 `/sign-in*` 10초 3회를 전 사용자가 공유(로그인 전역 잠금 가능) — `advanced.ipAddress.ipAddressHeaders` 를 코드에 명시할지(R8 은 배포 후 로그 확인뿐)
- [x] (해결 2026-12-13, `33c2a6f`·`9fd6257`·`7a49b7f` — 사용자: A안(DNS 없는 검사). safe-fetch S2+숫자 IP 검사를 `checkUrlRules` 로 분리해 파서가 같이 쓰고, 길이 `HTTP_URL_MAX`. 걸린 후보는 건너뜀. 안건 1 확장 지점에 `next/image` 원격 최적화 금지 — Next 16 최적화 서버는 사설 IP 를 보지만 접속 고정이 없고 URL 을 로그에 남긴다(사실 ⑪). 저장 API 쪽 같은 검사는 migrator-todo) M-3 `imageUrl` 이 내부 주소·userinfo URL 을 그대로 통과(P10 은 스킴만 본다) — `resolveImageUrl` 에 userinfo 거부·숫자 IP `isBlockedIp`·호스트 접미사·2048 상한. F20 에 "이미지는 safe-fetch 변형으로만, `next/image` 원격 패턴 금지" 명시
- [x] (해결 2026-12-13, `db443c9`·`4e0dcee`·`52832ca`·`b15e918` — link-preview P13, 사용자 결정: 제목 200·설명 1000·사이트명 100 에서 자르기만(말줄임은 화면 CSS), 가격 소수부 2자리 반올림, 최종 주소가 2048 자를 넘으면 입력 주소. 단축 URL 은 질문 후 기각. `imageUrl` 은 M-3 에서 2048) L-1 DTO 문자열 길이 상한 없음(title 등 최대 ~2MB, `price` 소수부 무제한)
- [x] (해결 2026-12-13, `3d419ba`·`1352c2d` — link-preview P14, 사용자: 목록 방식. 제어 문자·bidi 제어 12자·ZWSP·WJ·BOM 제거, ZWJ·ZWNJ 유지. 제목·설명·사이트명 전부. `dangerouslySetInnerHTML` 금지는 user-todo) L-2 title·siteName 의 bidi·제로폭·제어 문자 통과 — `cleanText` 에서 제거, 화면은 `dangerouslySetInnerHTML` 금지(사용자 화면 작업에 전달)
- [ ] (미룸 — DNS 지연이 실측될 때 S3 갱신과 함께) L-3 `dns.lookup` 은 libuv 스레드풀·취소 불가 — 느린 DNS 로 인스턴스 지연(추정). c-ares `Resolver` 교체는 S3 갱신 필요
- [ ] (미룸 — 실해 없음, 안건 1 재검토 때) L-4 IPv6 가 차단 목록 방식 — `2000::/3` 밖 미할당 대역 등 허용(실해 없음). "`2000::/3` 만 허용 후 차감" 으로 전환할지
- [x] (해결 2026-12-13, `08581e9`·`03bd648`·`b16a103`·`9003f0e` — error-handling E7, 사용자: 추천대로. 쓰기 메서드 Sec-Fetch-Site·Origin 검사, 두 헤더 없으면 통과) L-5 `createHandler` 에 Origin 검사 없음 — 이 경로는 충분, Phase 4 쓰기 API 전에 방어선으로 넣을지
- [ ] (미룸 — 탈퇴 기능(F32·설정) 구현 때) L-6 `request_rate_limits` 에 탈퇴 후에도 `link-preview:{userId}` 행이 남음 — 탈퇴 처리에서 삭제
- [x] (해결 2026-12-13, `78fcfd3`·`b3dffa3`·`0c72d77`·`86c1f42` — 필드 `rule`(invalid-url·scheme·userinfo·port·host-name·ip-literal·resolved-ip)·`hop`(0 입력 주소, 1~3 리다이렉트 대상). 차단된 IP·범위는 담지 않음, 응답 불변 테스트) 차단 규칙 종류를 서버 로그에(link-preview L6, 사용자 결정 2026-12-12, 결정 변경 확인 2026-12-13 `8ec221c`) — safe-fetch 실패 결과에 내부용 규칙 종류, 서비스 `link_preview.fetch_failed` 줄에 기록, 응답 불변 / 커밋: `feat(link-preview): 차단 규칙 종류를 서버 로그에`
- Info: 400/502 구분은 현재 수용 가능(내부 DNS 를 쓰는 호스팅으로 옮기면 재검토) · 다계정 우회는 WAF(R7) 몫 · 로그 호스트명이 개인 서브도메인이면 사람을 가리킬 수 있음(L1 전제의 한계) · 비표준 포트로 리다이렉트하는 정상 쇼핑몰은 `not_allowed` 로 보임

### 브랜치 PR 전 재검토 (2026-12-13, `8897d14..HEAD` — 조치는 사용자: 추천대로)

- [x] (해결 2026-12-13, `cc9fddd`·`d3fbb60`·`660ef0b` — 사용자: B안) **H-A** parse5 7.3.0 토크나이저 속성 이름 중복 검사가 한 태그 안에서 제곱(트리 전 단계라 H5 상한 밖) — 2MB 단일 태그 약 90초. parse5 8.1.1 의 수정(65번째 새 이름부터 Set)을 `pnpm patch` 로 옮김 → 185ms. 시간 예산 2건 + 중복 속성 의미 테스트 7건. cheerio 가 parse5 ^8.1.1 로 올라가면 패치 삭제(link-preview H5 보강 ⑩, dependencies)
- [x] (해결 2026-12-13, `98b4637`·`62f2fb5`) **L-a** node:http 로 나가는 요청 URL 이 Http 통합 breadcrumb 에 남음 → `httpIntegration({ disableIncomingRequestSpans: true, breadcrumbs: false })`(Next SDK 기본 옵션 유지), 테스트를 node:http 까지(error-handling E5 보강)
- [x] (해결 2026-12-13, `7bafdb9`·`1257c30`) **L-b** P14 목록 밖 보이지 않는 문자 — 한글 채움 4자·소프트 하이픈·U+2061–2064·U+206A–206F·U+FFF9–FFFB·U+180E·태그 문자 추가, 지역 깃발 이모지 안의 태그 문자는 유지. 추가하지 않은 것: U+034F·U+17B4–17B5·U+1D173–1D17A·U+1BCA0–1BCA3(P14 갱신 이력)
- [x] (해결 2026-12-13, `545a9ec`·`1bf2bce`) Info 8 보이지 않는 문자뿐인 제목·설명이 `""` — 후보마다 정리 뒤 고르기(link-preview P15)
- Info(기록만): M-3 우회 변형 39종 중 이름 기반 2종(`localtest.me`·`*.nip.io` 처럼 내부 주소로 풀리는 이름)만 통과 — A안(DNS 없음)에서 받아들인 한계, 서버 쪽 이미지 수신은 `safeFetchBytes` 만(F20 확장 지점). 보는 사람 브라우저가 그 이름으로 자기 LAN 에 요청할 수 있는 점은 P10 보강의 기각 사유와 같다 · L6 규칙 종류가 응답·Sentry·클라이언트로 새는 경로 없음 · `LogFields.rule` 을 `BlockRule` 로 좁히자는 제안은 기각(`log-format` 은 클라이언트도 쓰는 모듈이라 서버 전용 safe-fetch 타입을 가져올 수 없다) · M-2 경고는 인스턴스마다 1회(SDK 설계, 문서대로) · Sentry 테스트 대조군 없음(지금은 실측으로 의미 있음 — SDK 업그레이드 때 다시 확인) · L-1 경계값 정상 · 운영 실측 3건은 mvp-todo 첫 배포


## Phase 4

- [x] (2027-01-01 — develop `9a3e05e`, 높음 0·중간 1·낮음 2·참고 4, 후속은 migrator-todo Phase 4) 위시리스트·아이템 서버 검토(F20 제외, 서버 API 가 다 된 뒤) — 아이템 → 위시리스트 소유 판정이 서비스 한 곳인지(M1 IDOR), 상한 경쟁 조건(F39), 저장 시 `productUrl`·`imageUrl` 검사(Phase 3 M-3 후속), 응답 select(개인정보), 일괄 삭제·순서 변경의 부분 적용, 쓰기 방어선(L-5 결정 반영 상태)
- [x] (2027-01-02 — 높음 0·중간 4·낮음 7·참고 7. 남의 파일을 연결·삭제·덮어쓰는 경로 없음. 조치: M-1 교착 `fe31d01` · M-2 Sentry contexts `217016d` · M-3 부가 정보 삭제 `8f17ae5` · L-1 주소 표기 `6da0caf` · L-2 연결 유지 `3d3fca7` · L-3 사용자 삭제 경로 `ff318ef` · L-6 본문 시간 `5f7716b`. M-4 캐시는 첫 배포 전 결정(user-todo), L-4·L-5·L-7 은 migrator-todo) F20 업로드 검토 — 사진 위치 정보(EXIF)를 서버에서도 지울지(image-upload 확장 지점), MIME·매직바이트·크기·SVG, presigned 를 쓰면 범위·만료·크기 조건, 환경별 키 접두사, 객체 키 추측 가능성, 공개 URL 로 다른 사용자 이미지 덮어쓰기
