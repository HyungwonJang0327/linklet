import 'server-only'

import * as Sentry from '@sentry/nextjs'

import {
  dropIntegrations,
  scrubBreadcrumb,
  scrubEvent,
  SENTRY_DATA_COLLECTION,
} from '@/shared/lib/sentry-scrub'

// Node 런타임 Sentry.init 옵션 — sentry.server.config.ts 가 검증된 env 로 부르고, 테스트가 같은 옵션으로 SDK 동작을 고정한다.
// 근거: decisions/error-handling.md E5(트레이싱 없음·개인정보 수집 끔), decisions/link-preview.md 안건 5 L2
//
// 외부 요청 두 가지를 끈다 (security-reviewer 2026-12-12 M-1, 사용자 결정 2026-12-13 — 2026-12-13 실측):
// - 추적 헤더: 트레이싱을 꺼도 SDK 는 모든 외부 요청에 `sentry-trace`·`baggage`(Sentry 공개 키·environment·trace ID)를 붙인다.
//   safe-fetch 가 부르는 쇼핑몰이 그 값을 받는다. 전파할 우리 쪽 서비스가 없으므로 `tracePropagationTargets: []` 로 전부 끈다
// - 나가는 요청 breadcrumb: NodeFetch(undici)·Http(node:http) 통합이 요청 URL(쿼리 제거, 경로 포함)을 breadcrumb 으로 남겨
//   뒤따르는 에러 이벤트에 사용자 내부 ID 와 함께 실린다(L2 위반). 두 통합을 `breadcrumbs: false` 로 바꿔 끼운다.
//   Http 는 `@sentry/nextjs` 가 기본으로 `disableIncomingRequestSpans: true` 로 넣는다 — 그 값은 그대로 둔다(2026-12-13 보강)

type NodeInitOptions = NonNullable<Parameters<typeof Sentry.init>[0]>
type Integrations = Extract<
  NonNullable<NodeInitOptions['integrations']>,
  (...args: never[]) => unknown
>

const REPLACED = new Set(['NodeFetch', 'Http'])

const integrations: Integrations = (defaults) => [
  ...dropIntegrations(defaults).filter((integration) => !REPLACED.has(integration.name)),
  Sentry.nativeNodeFetchIntegration({ breadcrumbs: false }),
  Sentry.httpIntegration({ disableIncomingRequestSpans: true, breadcrumbs: false }),
]

export function serverSentryOptions(dsn: string | undefined, environment: string): NodeInitOptions {
  return {
    dsn,
    environment,
    dataCollection: SENTRY_DATA_COLLECTION,
    integrations,
    tracePropagationTargets: [],
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  }
}
