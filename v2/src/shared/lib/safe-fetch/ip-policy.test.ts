import { describe, expect, it } from 'vitest'

import { isBlockedIp } from './ip-policy'

// decisions/link-preview.md 안건 1 S1 — 범위마다 경계값(첫 주소·끝 주소는 차단, 바로 바깥은 허용).
// 우회 시도 모음(진수 표기·리다이렉트 등)은 tester 의 별도 파일에서 다룬다.

describe('isBlockedIp — IPv4 차단 범위 경계', () => {
  // [범위, 첫 주소, 끝 주소, 바로 앞(허용 | null), 바로 뒤(허용 | null)] — null 은 이웃 범위도 차단이라 허용 검사를 하지 않는다
  const ranges: ReadonlyArray<readonly [string, string, string, string | null, string | null]> = [
    ['0.0.0.0/8', '0.0.0.0', '0.255.255.255', null, '1.0.0.0'],
    ['10.0.0.0/8', '10.0.0.0', '10.255.255.255', '9.255.255.255', '11.0.0.0'],
    ['100.64.0.0/10', '100.64.0.0', '100.127.255.255', '100.63.255.255', '100.128.0.0'],
    ['127.0.0.0/8', '127.0.0.0', '127.255.255.255', '126.255.255.255', '128.0.0.0'],
    ['169.254.0.0/16', '169.254.0.0', '169.254.255.255', '169.253.255.255', '169.255.0.0'],
    ['172.16.0.0/12', '172.16.0.0', '172.31.255.255', '172.15.255.255', '172.32.0.0'],
    ['192.0.0.0/24', '192.0.0.0', '192.0.0.255', '191.255.255.255', '192.0.1.0'],
    ['192.168.0.0/16', '192.168.0.0', '192.168.255.255', '192.167.255.255', '192.169.0.0'],
    ['198.18.0.0/15', '198.18.0.0', '198.19.255.255', '198.17.255.255', '198.20.0.0'],
    ['224.0.0.0/4', '224.0.0.0', '239.255.255.255', '223.255.255.255', null],
    ['240.0.0.0/4', '240.0.0.0', '255.255.255.255', null, null],
  ]

  it.each(ranges)('%s — 첫 주소·끝 주소 차단, 바깥 허용', (_range, first, last, before, after) => {
    expect(isBlockedIp(first)).toBe(true)
    expect(isBlockedIp(last)).toBe(true)
    if (before !== null) expect(isBlockedIp(before)).toBe(false)
    if (after !== null) expect(isBlockedIp(after)).toBe(false)
  })

  it('클라우드 메타데이터 주소 169.254.169.254 차단', () => {
    expect(isBlockedIp('169.254.169.254')).toBe(true)
  })

  it('공개 주소 허용', () => {
    for (const address of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '211.249.220.24']) {
      expect(isBlockedIp(address)).toBe(false)
    }
  })
})

describe('isBlockedIp — IPv6 차단 범위 경계', () => {
  it('::/128 미지정 · ::1/128 루프백 차단', () => {
    expect(isBlockedIp('::')).toBe(true)
    expect(isBlockedIp('::1')).toBe(true)
    expect(isBlockedIp('0:0:0:0:0:0:0:1')).toBe(true)
  })

  it('64:ff9b::/96 NAT64 — 범위 안 차단, 바깥 허용', () => {
    expect(isBlockedIp('64:ff9b::')).toBe(true)
    expect(isBlockedIp('64:ff9b::ffff:ffff')).toBe(true)
    expect(isBlockedIp('64:ff9b::7f00:1')).toBe(true)
    expect(isBlockedIp('64:ff9a:ffff:ffff:ffff:ffff:ffff:ffff')).toBe(false)
    expect(isBlockedIp('64:ff9b:0:0:0:1:0:0')).toBe(false)
  })

  it('fc00::/7 ULA — 범위 안 차단, 바깥 허용', () => {
    expect(isBlockedIp('fc00::')).toBe(true)
    expect(isBlockedIp('fd12:3456:789a::1')).toBe(true)
    expect(isBlockedIp('fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')).toBe(true)
    expect(isBlockedIp('fbff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')).toBe(false)
    expect(isBlockedIp('fe00::')).toBe(false)
  })

  it('fe80::/10 링크로컬 — 범위 안 차단, 앞쪽 바깥 허용', () => {
    expect(isBlockedIp('fe80::')).toBe(true)
    expect(isBlockedIp('fe80::1')).toBe(true)
    expect(isBlockedIp('febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff')).toBe(true)
    expect(isBlockedIp('fe7f:ffff:ffff:ffff:ffff:ffff:ffff:ffff')).toBe(false)
  })

  it('ff00::/8 멀티캐스트 차단', () => {
    expect(isBlockedIp('ff00::')).toBe(true)
    expect(isBlockedIp('ff02::1')).toBe(true)
    expect(isBlockedIp('ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')).toBe(true)
  })

  it('공개 주소 허용 · 대소문자 무관', () => {
    expect(isBlockedIp('2001:4860:4860::8888')).toBe(false)
    expect(isBlockedIp('2606:4700:4700::1111')).toBe(false)
    expect(isBlockedIp('FE80::1')).toBe(true)
    expect(isBlockedIp('FD00::1')).toBe(true)
  })
})

describe('isBlockedIp — IPv4-mapped IPv6 는 IPv4 규칙으로', () => {
  it('점 표기·16진 표기 모두 차단', () => {
    for (const address of [
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::FFFF:7F00:1',
      '0:0:0:0:0:ffff:7f00:1',
      '::ffff:10.0.0.1',
      '::ffff:192.168.0.1',
      '::ffff:169.254.169.254',
      '::ffff:0.0.0.0',
    ]) {
      expect(isBlockedIp(address)).toBe(true)
    }
  })

  it('공개 IPv4 를 담은 mapped 주소는 허용', () => {
    expect(isBlockedIp('::ffff:8.8.8.8')).toBe(false)
    expect(isBlockedIp('::ffff:808:808')).toBe(false)
  })
})

describe('isBlockedIp — IP 가 아닌 입력은 차단', () => {
  it.each([
    ['빈 문자열', ''],
    ['호스트명', 'example.com'],
    ['localhost', 'localhost'],
    ['대괄호 IPv6', '[::1]'],
    ['뒤 공백', '8.8.8.8 '],
    ['앞 공백', ' 8.8.8.8'],
    ['16진 표기', '0x7f000001'],
    ['10진 정수 표기', '2130706433'],
    ['8진·0 패딩', '0177.0.0.1'],
    ['축약 IPv4', '127.1'],
    ['포트 포함', '8.8.8.8:80'],
    ['CIDR', '8.8.8.0/24'],
  ])('%s', (_name, input) => {
    expect(isBlockedIp(input)).toBe(true)
  })

  it('zone ID 가 붙으면 범위와 무관하게 차단', () => {
    expect(isBlockedIp('fe80::1%eth0')).toBe(true)
    expect(isBlockedIp('2001:4860:4860::8888%eth0')).toBe(true)
  })
})
