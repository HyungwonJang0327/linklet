# 브랜치 전략

## 결정

| # | 항목 | 결정 |
|---|---|---|
| B1 | 통합 브랜치 | **`develop`** — 기능 브랜치는 `develop` 에서 따고 PR 도 `develop` 으로 병합해 확인한다. GitHub 기본 브랜치도 `develop`(PR 기본 대상) |
| B2 | 릴리스 | 최종 릴리스 때만 `develop` → `main` PR. 사용자가 릴리스를 요청할 때 만든다. `main` 은 릴리스된 상태만 담는다 |
| B3 | 기능 브랜치 | 짧게 유지(`feat/`·`fix/`·`docs/`·`chore/`·`ci/`·`test/`·`design/` 접두사, 지금까지와 같음). 장수 renewal 브랜치는 두지 않는다(renewal-strategy 그대로) |
| B4 | CI | `v2-ci`·`secret-scan` 은 모든 PR(대상 무관) + `main`·`develop` push 에서 돈다 |
| B5 | 첫 배포 때 정할 것 | Vercel 운영 배포 브랜치(`main` 예정)와 `develop` 프리뷰 여부, 긴급 수정(hotfix) 흐름(`main` 에서 따서 `main`·`develop` 양쪽 반영 여부), 릴리스 태그 규칙 — Phase 5 첫 배포 전 (todo/mvp-todo) |

전환 기록 (2026-12-13): `develop` 은 2025-12-29(리뉴얼 전) 이후 멈춰 `main` 보다 735 커밋 뒤, `main` 에 없는 커밋 0 → `main`(`ffa0df7`, PR #31 병합)으로 fast-forward push(사용자 승인). GitHub 기본 브랜치 `main` → `develop`(사용자 승인). PR #1~#31 은 `main` 으로 병합됐다 — 이 문서 이전 기록.

## 이유

- 사용자가 원래 써 온 흐름이다 — `develop` 에 병합하며 확인하고, 릴리스 때 `main` 에 반영한다(2026-12-13 사용자). 리뉴얼 문서가 "main 에서 짧은 기능 브랜치" 로 적어 31 개 PR 이 `main` 으로 갔다
- 첫 배포 뒤에는 `main` 병합이 곧 운영 배포가 되므로, 여러 기능을 `develop` 에서 모아 검증한 뒤 시점을 정해 내보낼 수 있다
- 기본 브랜치를 `develop` 으로 두면 PR 을 만들 때 대상을 잘못 고르는 실수가 줄어든다

## 기각된 대안

- `main` + 짧은 기능 브랜치(GitHub flow, 기존 renewal-strategy 운영 방식) — 메인이 추천했으나(배포 전이라 단계가 적다) 사용자 흐름과 다르다
- git-flow 전체(`release/*`·`hotfix/*` 상시 운영) — 1 인 프로젝트에 단계가 과하다. 필요하면 B5 에서 hotfix 만 정한다

## 확장 지점

- `develop` 브랜치 보호(필수 체크 `quality`·`gitleaks`·`e2e`, 강제 push·삭제 금지 — `main` 과 같은 수준)는 사용자 결정(todo/user-todo). 현재 `main` 만 보호, `develop` 은 보호 없음(2026-12-13 확인)
- 릴리스 PR(`develop` → `main`)의 병합 방식(merge commit 권장 — 기능 커밋 이력 유지)은 첫 릴리스 때 확정

## 결정일

2026-12-13

## 갱신 이력

- 2026-12-13 최초 결정 — renewal-strategy "브랜치: main 에서 짧은 기능 브랜치" 를 바꾼다(결정 변경, 사용자 확인: "원래 항상 B 방법으로 진행하고 있었어")
