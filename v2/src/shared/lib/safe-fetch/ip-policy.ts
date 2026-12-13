import 'server-only'

import { BlockList, isIP } from 'node:net'

// safe-fetch IP 정책 — 서버가 접속해도 되는 주소인지 판정하는 순수 함수.
// 근거: decisions/link-preview.md 안건 1 S1 (AUDIT H2 — 호스트명·정규식 검사는 IPv6·mapped·진수 표기에 뚫렸다).
// 차단 범위는 이 파일 한 곳에만 둔다. 범위를 바꾸면 ip-policy.test.ts 의 경계값도 같이 바꾼다.

type IpFamily = 'ipv4' | 'ipv6'

/** [네트워크 주소, 프리픽스 길이, 설명] — 설명은 문서용이고 응답·로그에 내보내지 않는다(S10: 차단 이유 비공개) */
const BLOCKED_IPV4: ReadonlyArray<readonly [string, number, string]> = [
  ['0.0.0.0', 8, '현재 네트워크'],
  ['10.0.0.0', 8, '사설'],
  ['100.64.0.0', 10, 'CGNAT'],
  ['127.0.0.0', 8, '루프백'],
  ['169.254.0.0', 16, '링크로컬·클라우드 메타데이터'],
  ['172.16.0.0', 12, '사설'],
  ['192.0.0.0', 24, 'IETF 프로토콜 할당'],
  ['192.88.99.0', 24, '6to4 릴레이(폐기)'],
  ['192.168.0.0', 16, '사설'],
  ['198.18.0.0', 15, '벤치마크'],
  ['224.0.0.0', 4, '멀티캐스트'],
  ['240.0.0.0', 4, '예약·브로드캐스트'],
]

const BLOCKED_IPV6: ReadonlyArray<readonly [string, number, string]> = [
  ['::', 128, '미지정'],
  ['::1', 128, '루프백'],
  // 아래 "IPv4 를 품은 주소" 들은 전환 게이트웨이가 있는 망에서 내부 IPv4 로 이어질 수 있다. 정상 쇼핑몰이 쓸 이유가 없어 범위째 막는다
  ['::', 96, 'IPv4-compatible(폐기) — ::127.0.0.1'],
  ['::ffff:0:0:0', 96, 'IPv4-translated(SIIT) — ::ffff:0:7f00:1'],
  ['64:ff9b::', 96, 'NAT64'],
  ['64:ff9b:1::', 48, '로컬 NAT64'],
  ['100::', 64, 'discard'],
  ['2001::', 32, 'Teredo'],
  ['2002::', 16, '6to4 — 2002:7f00:1:: 은 127.0.0.1 내장'],
  ['fec0::', 10, 'site-local(폐기)'],
  ['fc00::', 7, 'ULA'],
  ['fe80::', 10, '링크로컬'],
  ['ff00::', 8, '멀티캐스트'],
]

const blockList = new BlockList()
for (const [network, prefix] of BLOCKED_IPV4) blockList.addSubnet(network, prefix, 'ipv4')
for (const [network, prefix] of BLOCKED_IPV6) blockList.addSubnet(network, prefix, 'ipv6')

/**
 * 접속을 막아야 하는 주소면 true.
 *
 * - 입력은 **숫자 IP 문자열**(대괄호 없는 IPv4·IPv6)이어야 한다. IP 가 아니면 true — 모르는 입력은 막는다.
 *   `BlockList.check` 는 IP 가 아닌 문자열에 throw 하지 않고 false 를 돌려주므로 여기서 먼저 걸러야 한다.
 * - IPv4-mapped IPv6(`::ffff:127.0.0.1`·`::ffff:7f00:1`)는 IPv4 규칙으로 판정된다(BlockList 동작, S1 사실 ①).
 * - zone ID(`fe80::1%eth0`)가 붙은 주소는 범위와 무관하게 막는다 — 외부 URL 에 나올 이유가 없다.
 */
export function isBlockedIp(address: string): boolean {
  if (address.includes('%')) return true

  const version = isIP(address)
  if (version === 0) return true

  const family: IpFamily = version === 4 ? 'ipv4' : 'ipv6'
  return blockList.check(address, family)
}
