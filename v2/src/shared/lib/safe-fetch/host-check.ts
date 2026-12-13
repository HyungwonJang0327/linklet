import 'server-only'

import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'

import { isBlockedIp } from './ip-policy'

// safe-fetch URL·호스트 검사 — 요청을 보내기 전에 "이 URL 로 접속해도 되는가" 를 판정한다.
// 근거: decisions/link-preview.md 안건 1 S2(프로토콜·userinfo·호스트명·포트) · S3(DNS 해석 결과 전부 검사).
// 리다이렉트 hop 마다 다시 호출된다(S4). 네트워크는 lookup 하나뿐이고 주입할 수 있어 테스트는 DNS 없이 돈다.
// DNS 없이 판정할 수 있는 부분(checkUrlRules)은 따로 내보낸다 — 미리보기 imageUrl 검사가 같은 규칙을 쓴다(P10 보강).

export type ResolvedAddress = { readonly address: string; readonly family: 4 | 6 }

/** `dns.promises.lookup(hostname, { all: true })` 와 같은 모양 — 테스트에서 주입한다 */
export type HostLookup = (
  hostname: string,
  options: { all: true },
) => Promise<ReadonlyArray<{ address: string; family: number }>>

/**
 * 어느 규칙에 걸려 막혔는지 — **서버 로그 전용**이다. 응답에 넣지 않는다(S10·L6 — 내부망 탐지 힌트).
 * 차단된 IP·범위 값은 담지 않는다. 값을 바꾸면 decisions/link-preview.md L6 도 같이 바꾼다.
 * - `invalid-url`: URL 로 해석할 수 없음·빈 라벨 같은 깨진 호스트 이름
 * - `scheme` · `userinfo` · `port`: S2
 * - `host-name`: `localhost`·`.local`·`.internal`·`.arpa` (S2)
 * - `ip-literal`: URL 에 적힌 숫자 IP 가 S1 범위
 * - `resolved-ip`: DNS 가 돌려준 주소 중 하나가 S1 범위 (S3)
 */
export type BlockRule =
  'invalid-url' | 'scheme' | 'userinfo' | 'port' | 'host-name' | 'ip-literal' | 'resolved-ip'

/**
 * - `blocked`: 정책상 접속하지 않는다. `rule` 은 서버 로그용(S10·L6)
 * - `unresolved`: DNS 가 주소를 주지 않았다(없는 도메인·해석 실패). 정책 위반이 아니라 대상 쪽 실패
 */
export type HostCheckResult =
  | {
      readonly ok: true
      readonly url: URL
      /** 검사를 통과한 주소 전부 — fetch 는 이 주소로만 접속한다(S3 접속 고정) */
      readonly addresses: ReadonlyArray<ResolvedAddress>
    }
  | { readonly ok: false; readonly reason: 'blocked'; readonly rule: BlockRule }
  | { readonly ok: false; readonly reason: 'unresolved' }

/**
 * DNS 없이 내린 판정. 통과하면 검사용 호스트 이름(IPv6 는 대괄호 없이, 후행 점 제거)과
 * 숫자 IP 여부(`ipFamily` — 이름이면 null)를 준다. 막혔으면 `rule` 은 서버 로그용(S10·L6)
 */
export type UrlRuleResult =
  | {
      readonly ok: true
      readonly url: URL
      readonly hostname: string
      readonly ipFamily: 4 | 6 | null
    }
  | { readonly ok: false; readonly rule: Exclude<BlockRule, 'resolved-ip'> }

const ALLOWED_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:'])
/** `URL.port` 는 스킴 기본 포트면 빈 문자열이다 */
const ALLOWED_PORTS: ReadonlySet<string> = new Set(['', '80', '443'])
/** 이 이름 자체와 그 하위 이름을 전부 거부한다 */
const BLOCKED_HOST_SUFFIXES: ReadonlyArray<string> = ['localhost', 'local', 'internal', 'arpa']

/** `dns.promises.lookup` 은 오버로드라 옵션을 고정한 함수로 감싼다 — OS `getaddrinfo`, 주소 전부 */
const systemLookup: HostLookup = (hostname) => dnsLookup(hostname, { all: true })

const UNRESOLVED: HostCheckResult = { ok: false, reason: 'unresolved' }

const ruleBlocked = (rule: Exclude<BlockRule, 'resolved-ip'>): UrlRuleResult => ({
  ok: false,
  rule,
})

function parseUrl(input: string | URL): URL | null {
  if (input instanceof URL) return input
  try {
    return new URL(input)
  } catch {
    return null
  }
}

/**
 * URL 의 호스트를 검사용 이름으로 바꾼다. 쓸 수 없는 이름이면 null.
 * `new URL()` 이 이미 소문자화·퓨니코드·IPv4 진수 표기 정규화(`0x7f000001` → `127.0.0.1`)를 끝낸 값을 받는다.
 */
function normalizeHostname(urlHostname: string): string | null {
  // IPv6 는 대괄호로 싸여 온다
  if (urlHostname.startsWith('[') && urlHostname.endsWith(']')) return urlHostname.slice(1, -1)

  // 후행 점(루트) 하나는 같은 호스트다 — `localhost.` 로 이름 규칙을 피하지 못하게 떼고 본다
  const hostname = urlHostname.endsWith('.') ? urlHostname.slice(0, -1) : urlHostname
  // 빈 이름·빈 라벨(`a..b`, `localhost..`)은 정상 호스트명이 아니다
  if (hostname === '' || hostname.split('.').includes('')) return null
  return hostname
}

function hasBlockedSuffix(hostname: string): boolean {
  return BLOCKED_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
  )
}

/**
 * DNS 없이 판정할 수 있는 규칙만 본다 — S2(프로토콜·userinfo·포트·호스트 이름) + 숫자 IP 면 S1.
 * 이름 호스트가 어느 주소로 풀리는지는 보지 않는다. 서버가 접속할 때는 반드시 `checkHost`(S3 포함)를 쓴다.
 */
export function checkUrlRules(input: string | URL): UrlRuleResult {
  const url = parseUrl(input)
  if (url === null) return ruleBlocked('invalid-url')
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) return ruleBlocked('scheme')
  if (url.username !== '' || url.password !== '') return ruleBlocked('userinfo')
  if (!ALLOWED_PORTS.has(url.port)) return ruleBlocked('port')

  const hostname = normalizeHostname(url.hostname)
  if (hostname === null) return ruleBlocked('invalid-url')

  // 숫자 IP 는 DNS 를 거치지 않고 바로 판정한다
  const version = isIP(hostname)
  if (version !== 0) {
    if (isBlockedIp(hostname)) return ruleBlocked('ip-literal')
    return { ok: true, url, hostname, ipFamily: version === 4 ? 4 : 6 }
  }

  if (hasBlockedSuffix(hostname)) return ruleBlocked('host-name')
  return { ok: true, url, hostname, ipFamily: null }
}

/**
 * URL 이 safe-fetch 정책을 통과하는지 검사하고, 통과하면 접속할 주소 목록을 돌려준다.
 * throw 하지 않는다 — lookup 실패도 결과(`unresolved`)로 돌려준다.
 */
export async function checkHost(
  input: string | URL,
  deps: { lookup?: HostLookup } = {},
): Promise<HostCheckResult> {
  const rules = checkUrlRules(input)
  if (!rules.ok) return { ok: false, reason: 'blocked', rule: rules.rule }
  const { url, hostname, ipFamily } = rules
  // 숫자 IP 는 이미 판정이 끝났다 — 그 주소 하나로 접속한다
  if (ipFamily !== null) {
    return { ok: true, url, addresses: [{ address: hostname, family: ipFamily }] }
  }

  const lookup = deps.lookup ?? systemLookup
  let resolved: ReadonlyArray<{ address: string; family: number }>
  try {
    resolved = await lookup(hostname, { all: true })
  } catch {
    return UNRESOLVED
  }
  if (resolved.length === 0) return UNRESOLVED

  // 하나라도 막힌 주소면 전체를 막는다 — 공개 주소와 사설 주소를 같이 돌려주는 DNS 로 우회하지 못하게
  const addresses: ResolvedAddress[] = []
  for (const { address, family } of resolved) {
    if (isBlockedIp(address)) return { ok: false, reason: 'blocked', rule: 'resolved-ip' }
    addresses.push({ address, family: family === 6 ? 6 : 4 })
  }
  return { ok: true, url, addresses }
}
