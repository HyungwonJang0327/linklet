import 'server-only'

import { type BlockRule, checkHost, type HostLookup } from './host-check'
import { pinnedFetch, type PinnedFetch, type PinnedResponse } from './pinned-fetch'
import { decodeHtml, isHtmlContentType, readBodyCapped } from './read-html'

// safe-fetch — 사용자가 준 URL 의 HTML 을 서버에서 안전하게 가져온다. 외부 URL 요청은 이 함수로만 한다(CLAUDE.md 함정 2).
// 근거: decisions/link-preview.md 안건 1 S1~S10 (AUDIT H2 SSRF).
// 흐름: hop 마다 [host-check: URL 규칙 → DNS → IP 정책] → [검사한 주소로 고정 접속] → 3xx 면 Location 으로 처음부터 다시.

export { type BlockRule, checkUrlRules, type UrlRuleResult } from './host-check'

export const MAX_REDIRECTS = 3
export const TOTAL_TIMEOUT_MS = 8_000

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])

/** 기존 앱이 보내던 헤더(S8). `Accept-Encoding`·`Connection` 은 undici 가 스스로 정한다 */
const REQUEST_HEADERS: Readonly<Record<string, string>> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,ko;q=0.8',
  'Upgrade-Insecure-Requests': '1',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Cache-Control': 'no-cache',
}

/**
 * - `blocked`: 정책상 접속하지 않았다(처음 URL 이든 리다이렉트 대상이든). 어느 규칙인지(`rule`)·몇 번째 hop 인지(`hop`)는
 *   서버 로그 전용이다 — 응답에 넣지 않는다(S10·L6)
 * - `redirect-limit`: 리다이렉트가 MAX_REDIRECTS 를 넘었다
 * - `timeout`: 전체 시간 상한
 * - `too-large`: 예약(S5 — 지금은 상한에서 잘라 성공으로 돌려주므로 발생하지 않는다)
 * - `unsupported-type`: HTML 이 아니다
 * - `upstream`: 대상 쪽 실패 — 없는 도메인, 접속 실패, 2xx 가 아닌 응답(`status`), 깨진 리다이렉트
 */
export type SafeFetchFailureReason =
  'blocked' | 'redirect-limit' | 'timeout' | 'too-large' | 'unsupported-type' | 'upstream'

export type SafeFetchResult =
  | {
      readonly ok: true
      /** 리다이렉트를 따라간 뒤의 최종 URL — 상대 경로 해석 기준 */
      readonly finalUrl: string
      readonly html: string
      /** 본문이 크기 상한에서 잘렸다 */
      readonly truncated: boolean
    }
  | {
      readonly ok: false
      readonly reason: 'blocked'
      readonly rule: BlockRule
      /** 0 은 처음 URL, 1 이상은 몇 번째 리다이렉트 대상에서 막혔는지 */
      readonly hop: number
    }
  | {
      readonly ok: false
      readonly reason: Exclude<SafeFetchFailureReason, 'blocked'>
      readonly status?: number
    }

export type SafeFetchDeps = {
  readonly fetch?: PinnedFetch
  readonly lookup?: HostLookup
  /** 전체 시간 상한(ms). 테스트에서 짧게 줄인다 */
  readonly timeoutMs?: number
}

const fail = (
  reason: Exclude<SafeFetchFailureReason, 'blocked'>,
  status?: number,
): SafeFetchResult => (status === undefined ? { ok: false, reason } : { ok: false, reason, status })

/** signal 이 끊기면 같이 reject 된다 — DNS lookup 처럼 신호를 받지 않는 작업에 쓴다 */
function withAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    if (signal.aborted) {
      onAbort()
      return
    }
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

function resolveLocation(location: string | null, base: URL): URL | null {
  if (location === null || location.trim() === '') return null
  try {
    return new URL(location, base)
  } catch {
    return null
  }
}

/**
 * URL 의 HTML 을 가져온다. **throw 하지 않고** 분류된 결과를 돌려준다 — 서비스가 AppError 로 바꾼다
 * (`blocked` → 400 VALIDATION_FAILED, 나머지 → 502 UPSTREAM_FAILED).
 */
export async function safeFetchHtml(
  input: string | URL,
  deps: SafeFetchDeps = {},
): Promise<SafeFetchResult> {
  const fetchPinned = deps.fetch ?? pinnedFetch
  // 신호 하나를 모든 hop 에 넘긴다 — 상한은 hop 합산이다(S6). 재시도는 없다
  const signal = AbortSignal.timeout(deps.timeoutMs ?? TOTAL_TIMEOUT_MS)

  let target: string | URL = input
  let redirects = 0
  let response: PinnedResponse | null = null

  try {
    for (;;) {
      const check = await withAbort(checkHost(target, { lookup: deps.lookup }), signal)
      if (!check.ok) {
        return check.reason === 'blocked'
          ? { ok: false, reason: 'blocked', rule: check.rule, hop: redirects }
          : fail('upstream')
      }

      response = await fetchPinned(check.url, {
        addresses: check.addresses,
        signal,
        headers: REQUEST_HEADERS,
      })

      if (REDIRECT_STATUSES.has(response.status)) {
        if (redirects >= MAX_REDIRECTS) return fail('redirect-limit')
        const next = resolveLocation(response.headers.get('location'), check.url)
        if (next === null) return fail('upstream')
        await response.close()
        response = null
        redirects += 1
        // 다음 hop 은 프로토콜·호스트·포트·DNS·IP 검사를 처음부터 다시 받는다(S4)
        target = next
        continue
      }

      if (response.status < 200 || response.status > 299) return fail('upstream', response.status)

      const contentType = response.headers.get('content-type')
      if (!isHtmlContentType(contentType)) return fail('unsupported-type')

      const { bytes, truncated } = await readBodyCapped(response.body, signal)
      return { ok: true, finalUrl: check.url.href, html: decodeHtml(bytes, contentType), truncated }
    }
  } catch {
    // 접속 실패·TLS 오류·중간에 끊긴 본문 — 원인은 호출자에게 주지 않는다(내부 메시지 노출 방지)
    return fail(signal.aborted ? 'timeout' : 'upstream')
  } finally {
    await response?.close().catch(() => undefined)
  }
}
