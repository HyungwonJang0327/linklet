// 공개 리포(PUBLIC)에 들어 있는 더미 Better Auth 시크릿 — 시크릿이 아니다. 로컬 운영 빌드 E2E(e2e/helpers/e2e-env.ts)·단위 테스트(vitest.setup.ts)·
// CI 빌드(.github/workflows/v2-ci.yml)가 env 스키마(BETTER_AUTH_SECRET 32자 이상)를 통과하려고 쓴다.
// 공개된 값이라 배포 운영에 복사되면 누구나 서명 쿠키를 위조할 수 있다 → env.ts 가 배포 운영(production + 비로컬 호스트)에서 이 값들을 거부한다
// (security-reviewer 2026-11-28 Low 4, 사용자 결정 2026-11-28). 새 더미 값을 만들면 여기에 추가한다. 실제 값은 `openssl rand -base64 32`.
// server-only 가 아니다 — e2e·vitest.setup 이 import 한다. 상수만 두고 env 는 읽지 않는다.

export const E2E_DUMMY_BETTER_AUTH_SECRET = 'e2e-only-better-auth-secret-not-a-real-secret'
export const TEST_DUMMY_BETTER_AUTH_SECRET = 'test-only-better-auth-secret-not-a-real-secret'
/** CI 빌드 더미 — yml 은 import 를 못 하므로 문자열이 중복된다. dummy-secrets.test.ts 가 yml 의 값이 이 목록에 있는지 확인한다 */
export const CI_BUILD_DUMMY_BETTER_AUTH_SECRET =
  'ci-build-only-better-auth-secret-not-a-real-secret'

export const KNOWN_DUMMY_SECRETS: ReadonlySet<string> = new Set([
  E2E_DUMMY_BETTER_AUTH_SECRET,
  TEST_DUMMY_BETTER_AUTH_SECRET,
  CI_BUILD_DUMMY_BETTER_AUTH_SECRET,
])
