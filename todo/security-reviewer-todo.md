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

- [ ] F11 safe-fetch · F18 파서 · F12 요청 빈도 제한 · `POST /api/link-previews` — SSRF(DNS→IP·리다이렉트 재검사·크기·시간·og:image), 요청 빈도 제한 DB 저장 (mvp-todo Phase 3 마지막 항목)
  - 완료 조건: 지적 목록 반환 (커밋 없음)
  - 검토 때 판단할 것(2026-12-12 F11 IP 정책 구현 중 발견, 메인): link-preview S1 목록에 없는 IPv6 범위 2개 — `fec0::/10`(폐기된 사이트로컬), `::/96`(폐기된 IPv4-compatible, 예: `::127.0.0.1` 은 지금 **허용**으로 판정된다). 실제 경로가 잡히는 환경은 드물지만 S1 에 행을 추가할지 — 추가하면 `ip-policy.ts` 2줄 + 경계값 테스트
- [ ] (Phase 3 검토에 포함) `shared/lib/log-format` 허용 목록에 `host` 추가(2026-12-12, link-preview 안건 5) — 호스트명 모양 검사·마스킹이 충분한지, 서비스 로그에 사용자 식별자가 같은 줄에 없는지 확인
  - (해결 2026-12-12 — S1 갱신·`ip-policy.ts` 추가, 검토 때는 목록이 충분한지만 확인) 추가 실측(2026-12-12 tester 우회 시도 모음): S1 밖이라 지금 **허용**되는 범위 — IPv4-compatible `::/96`(`::127.0.0.1`·`::a9fe:a9fe`), 6to4 `2002::/16`(`2002:7f00:1::` = 127.0.0.1 내장), Teredo `2001::/32`, 로컬 NAT64 `64:ff9b:1::/48`, IPv4-translated `::ffff:0:0/96`, `fec0::/10`, `100::/64`, `192.88.99.0/24`. 전환 게이트웨이가 있는 망에서만 내부 IPv4 로 이어진다(Vercel 함수의 IPv6 송신 경로 여부 확인 필요). 막기로 하면 S1 갱신 → `ip-policy.ts` 목록 추가 → `bypass.test.ts` 의 `it.todo` 7건을 실제 테스트로
