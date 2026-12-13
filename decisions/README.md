# decisions — "왜 그렇게 정했나"

## 규칙

- 주제별 `kebab-case.md` 파일 하나. 같은 주제는 같은 파일에 누적한다
- 항목 구성: **결정 / 이유 / 기각된 대안 / 확장 지점 / 결정일 / 갱신 이력**
- 기존 결정과 충돌하는 새 결정은 덮어쓰지 않는다. 새 결정을 추가하고 **"결정 변경 확인 필요"** 로 표시한 뒤 사용자 확인을 받는다
- 확정된 결론의 목록은 `planning.md` 핵심 결정 표에 한 줄로 반영한다 (중복 서술 금지 — 맥락은 여기, 목록은 planning)
- 라이브러리·외부 서비스 사실은 출처 URL과 확인 날짜를 함께 적는다

## 목록

| 파일 | 주제 |
|---|---|
| [renewal-strategy.md](renewal-strategy.md) | 리뉴얼 전략 — 병행 재구축 `v2/` |
| [branch-strategy.md](branch-strategy.md) | 브랜치 — 기능 → `develop` PR, 릴리스 때만 `develop` → `main`, 기본 브랜치 `develop` |
| [tech-stack.md](tech-stack.md) | v2 기술 스택, 무료 한도 |
| [architecture.md](architecture.md) | 아키텍처·폴더 구조·import 경계 |
| [error-handling.md](error-handling.md) | 에러 응답 스키마·실패 구분·문구·경계·로그 |
| [authorization.md](authorization.md) | 권한 판정 — 요청자·판정 함수 5종·관리자는 제재만·차단 세션·타인 리소스 403/404 |
| [link-preview.md](link-preview.md) | 링크 미리보기 — safe-fetch 정책(차단 IP·호스트·포트·IP 고정·리다이렉트·크기·시간·인코딩), HTML 파서, 파서 결함 처리, F12 범위 |
| [fetch-client.md](fetch-client.md) | 클라이언트 fetch — 실패 throw·클라이언트 전용 코드 `NETWORK`·`UNKNOWN`·비스키마 응답 매핑·봉투 반환·`/api/` 경로만 |
| [wishlist.md](wishlist.md) | 위시리스트·아이템 — 입력 규칙(제목 30자·코드 포인트·링크 표준 형태), 생성 + 첫 아이템 한 트랜잭션, 상한 20·100 부모 행 잠금, 목록·상세·아이템 DTO, 일괄 삭제·순서 변경(이 위시리스트에 없는 id 는 409, 일괄 삭제만 경고 로그) |
| [api-spec.md](api-spec.md) | API 명세서 — Zod → zod-openapi 로 `openapi.json`(커밋·스냅숏 테스트), 응답 DTO 도 Zod, 개발 전용 Swagger UI(운영 404), route ↔ 문서 경로 일치 테스트 |
| [api-response.md](api-response.md) | 정상 응답 형태·페이지네이션·공유 ID·입력 검증 |
| [testing.md](testing.md) | 테스트 기준선·커버리지 대상·테스트 DB |
| [db-migration.md](db-migration.md) | 마이그레이션 생성·되돌리기·적용 순서·CLI 접속 가드 |
| [data-model.md](data-model.md) | 첫 마이그레이션 범위·공통 규칙·모델별 필드 |
| [url-design.md](url-design.md) | 페이지·API 경로, 언어 코드, 하위 호환 |
| [i18n.md](i18n.md) | 언어 3개, TS 사전·타입 안전 `t()`, 플레이스홀더·복수형·enum 키 매핑 |
| [dependencies.md](dependencies.md) | 의존성 추가 기준과 기록 |
| [roadmap.md](roadmap.md) | Phase 구성·투입 시간·첫 배포 시점 |
