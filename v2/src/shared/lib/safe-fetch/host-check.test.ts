import { describe, expect, it, vi } from 'vitest'

import { type BlockRule, checkHost, checkUrlRules, type HostLookup } from './host-check'

// decisions/link-preview.md 안건 1 S2·S3. lookup 을 주입해 네트워크 없이 돈다.

const PUBLIC_V4 = { address: '93.184.216.34', family: 4 }
const PUBLIC_V6 = { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 }

const lookupReturning = (addresses: ReadonlyArray<{ address: string; family: number }>) =>
  vi.fn<HostLookup>(async () => addresses)

/** 호출되면 안 되는 자리에 넣는다 */
const lookupNeverCalled = () =>
  vi.fn<HostLookup>(async () => {
    throw new Error('lookup must not be called')
  })

/** 막힌 결과 — `rule` 은 서버 로그용(S10·L6) */
const blocked = (rule: BlockRule) => ({ ok: false, reason: 'blocked', rule })
const UNRESOLVED = { ok: false, reason: 'unresolved' }

describe('checkHost — URL 규칙 (S2)', () => {
  it.each([
    ['URL 이 아님', 'not a url', 'invalid-url'],
    ['빈 문자열', '', 'invalid-url'],
    ['스킴 없음', 'example.com/path', 'invalid-url'],
    ['ftp', 'ftp://example.com/file', 'scheme'],
    ['file', 'file:///etc/passwd', 'scheme'],
    ['javascript', 'javascript:alert(1)', 'scheme'],
    ['data', 'data:text/html,<p>x</p>', 'scheme'],
    ['userinfo 사용자', 'https://user@example.com/', 'userinfo'],
    ['userinfo 사용자·비밀번호', 'https://user:pass@example.com/', 'userinfo'],
    ['userinfo 로 호스트 위장', 'http://example.com@127.0.0.1/', 'userinfo'],
    ['포트 8080', 'http://example.com:8080/', 'port'],
    ['포트 22', 'http://example.com:22/', 'port'],
    ['포트 6379', 'http://example.com:6379/', 'port'],
    ['포트 0', 'http://example.com:0/', 'port'],
    ['빈 라벨', 'http://example..com/', 'invalid-url'],
    ['점만', 'http://./', 'invalid-url'],
    ['후행 점 둘', 'http://example.com../', 'invalid-url'],
  ] satisfies ReadonlyArray<[string, string, BlockRule]>)(
    '%s → blocked(%s), DNS 를 묻지 않는다',
    async (_name, input, rule) => {
      const lookup = lookupNeverCalled()
      expect(await checkHost(input, { lookup })).toEqual(blocked(rule))
      expect(lookup).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['http 기본 포트', 'http://example.com/a?b=1'],
    ['https 기본 포트', 'https://example.com/'],
    ['http 에 :80 명시', 'http://example.com:80/'],
    ['https 에 :443 명시', 'https://example.com:443/'],
    ['https 에 :80', 'https://example.com:80/'],
    ['http 에 :443', 'http://example.com:443/'],
  ])('%s → 허용', async (_name, input) => {
    const result = await checkHost(input, { lookup: lookupReturning([PUBLIC_V4]) })
    expect(result.ok).toBe(true)
  })

  it('URL 객체도 받는다 (리다이렉트 hop)', async () => {
    const url = new URL('/next', 'https://example.com/start')
    const result = await checkHost(url, { lookup: lookupReturning([PUBLIC_V4]) })
    expect(result).toEqual({ ok: true, url, addresses: [PUBLIC_V4] })
  })
})

describe('checkHost — 호스트명 규칙 (S2)', () => {
  it.each([
    ['localhost', 'http://localhost/'],
    ['대문자', 'http://LOCALHOST/'],
    ['후행 점', 'http://localhost./'],
    ['하위 이름', 'http://app.localhost/'],
    ['.local', 'http://printer.local/'],
    ['.internal', 'http://metadata.google.internal/'],
    ['.internal 후행 점', 'http://metadata.google.internal./'],
    ['.arpa', 'http://1.0.0.127.in-addr.arpa/'],
    ['local 한 라벨', 'http://local/'],
  ])('%s → blocked, DNS 를 묻지 않는다', async (_name, input) => {
    const lookup = lookupNeverCalled()
    expect(await checkHost(input, { lookup })).toEqual(blocked('host-name'))
    expect(lookup).not.toHaveBeenCalled()
  })

  it('이름에 금지어가 들어 있어도 접미사가 아니면 DNS 로 판정한다', async () => {
    for (const input of ['https://localhost.example.com/', 'https://mylocal.shop/']) {
      const result = await checkHost(input, { lookup: lookupReturning([PUBLIC_V4]) })
      expect(result.ok).toBe(true)
    }
  })

  it('후행 점은 떼고 해석한다', async () => {
    const lookup = lookupReturning([PUBLIC_V4])
    const result = await checkHost('https://example.com./', { lookup })
    expect(result.ok).toBe(true)
    expect(lookup).toHaveBeenCalledWith('example.com', { all: true })
  })

  it('한글 도메인은 퓨니코드로 해석한다', async () => {
    const lookup = lookupReturning([PUBLIC_V4])
    await checkHost('https://한글.kr/', { lookup })
    expect(lookup).toHaveBeenCalledWith('xn--bj0bj06e.kr', { all: true })
  })
})

describe('checkHost — 숫자 IP 는 DNS 없이 판정 (S2)', () => {
  it.each([
    ['루프백', 'http://127.0.0.1/'],
    ['사설', 'http://10.0.0.5/'],
    ['클라우드 메타데이터', 'http://169.254.169.254/latest/meta-data/'],
    ['16진 표기', 'http://0x7f000001/'],
    ['10진 정수 표기', 'http://2130706433/'],
    ['8진 표기', 'http://0177.0.0.1/'],
    ['축약 표기', 'http://127.1/'],
    ['후행 점', 'http://127.0.0.1./'],
    ['IPv6 루프백', 'http://[::1]/'],
    ['IPv4-mapped IPv6', 'http://[::ffff:127.0.0.1]/'],
    ['IPv6 링크로컬', 'http://[fe80::1]/'],
    ['IPv6 ULA', 'http://[fd00::1]/'],
  ])('%s → blocked', async (_name, input) => {
    const lookup = lookupNeverCalled()
    expect(await checkHost(input, { lookup })).toEqual(blocked('ip-literal'))
    expect(lookup).not.toHaveBeenCalled()
  })

  it('공개 IPv4 → 허용, 주소는 그 IP 하나', async () => {
    const lookup = lookupNeverCalled()
    const result = await checkHost('http://93.184.216.34/', { lookup })
    expect(result).toMatchObject({ ok: true, addresses: [PUBLIC_V4] })
    expect(lookup).not.toHaveBeenCalled()
  })

  it('공개 IPv6 → 허용, 대괄호 없는 주소', async () => {
    const result = await checkHost('http://[2606:4700:4700::1111]/', {
      lookup: lookupNeverCalled(),
    })
    expect(result).toMatchObject({
      ok: true,
      addresses: [{ address: '2606:4700:4700::1111', family: 6 }],
    })
  })
})

describe('checkHost — DNS 해석 결과 전부 검사 (S3)', () => {
  it('전부 공개 주소 → 허용, 해석한 주소를 그대로 돌려준다', async () => {
    const result = await checkHost('https://example.com/', {
      lookup: lookupReturning([PUBLIC_V4, PUBLIC_V6]),
    })
    expect(result).toMatchObject({ ok: true, addresses: [PUBLIC_V4, PUBLIC_V6] })
  })

  it.each([
    ['사설 하나만', [{ address: '10.0.0.1', family: 4 }]],
    ['공개 + 사설', [PUBLIC_V4, { address: '192.168.0.10', family: 4 }]],
    ['사설 + 공개', [{ address: '127.0.0.1', family: 4 }, PUBLIC_V4]],
    ['공개 + IPv6 루프백', [PUBLIC_V4, { address: '::1', family: 6 }]],
    ['공개 + mapped 루프백', [PUBLIC_V4, { address: '::ffff:127.0.0.1', family: 6 }]],
    ['공개 + 메타데이터', [PUBLIC_V6, { address: '169.254.169.254', family: 4 }]],
    ['IP 가 아닌 값', [{ address: 'not-an-ip', family: 4 }]],
  ])('%s → blocked', async (_name, addresses) => {
    expect(await checkHost('https://example.com/', { lookup: lookupReturning(addresses) })).toEqual(
      blocked('resolved-ip'),
    )
  })

  it('해석 실패 → unresolved (throw 하지 않는다)', async () => {
    const lookup = vi.fn<HostLookup>(async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })
    })
    expect(await checkHost('https://no-such-host.example/', { lookup })).toEqual(UNRESOLVED)
  })

  it('주소가 0개 → unresolved', async () => {
    expect(await checkHost('https://example.com/', { lookup: lookupReturning([]) })).toEqual(
      UNRESOLVED,
    )
  })

  it('막힌 결과에는 이유 분류와 규칙 종류뿐 — 차단된 IP·범위는 담지 않는다 (S10·L6)', async () => {
    const result = await checkHost('https://example.com/', {
      lookup: lookupReturning([{ address: '10.0.0.1', family: 4 }]),
    })
    expect(Object.keys(result).sort()).toEqual(['ok', 'reason', 'rule'])
    expect(JSON.stringify(result)).not.toContain('10.0.0.1')
  })
})

describe('checkHost — 기본 lookup', () => {
  it('lookup 을 주입하지 않아도 숫자 IP 는 판정한다 (DNS 를 쓰지 않는 경로)', async () => {
    expect(await checkHost('http://127.0.0.1/')).toEqual(blocked('ip-literal'))
    expect((await checkHost('http://93.184.216.34/')).ok).toBe(true)
  })
})

describe('checkUrlRules — DNS 없는 규칙만 (S2 + 숫자 IP 는 S1)', () => {
  it.each([
    ['URL 이 아님', 'not a url', 'invalid-url'],
    ['data', 'data:image/png;base64,AAAA', 'scheme'],
    ['userinfo', 'https://user:pass@example.com/a.jpg', 'userinfo'],
    ['userinfo 로 호스트 위장', 'http://example.com@127.0.0.1/', 'userinfo'],
    ['포트 8080', 'https://example.com:8080/a.jpg', 'port'],
    ['localhost 하위 이름', 'http://app.localhost/a.jpg', 'host-name'],
    ['.internal', 'http://metadata.google.internal/', 'host-name'],
    ['빈 라벨', 'http://example..com/', 'invalid-url'],
    ['사설 IPv4', 'http://192.168.0.1/a.png', 'ip-literal'],
    ['16진 루프백', 'http://0x7f000001/', 'ip-literal'],
    ['IPv6 링크로컬', 'http://[fe80::1]/', 'ip-literal'],
  ] satisfies ReadonlyArray<[string, string, BlockRule]>)(
    '%s → 막는다(%s)',
    (_name, input, rule) => {
      expect(checkUrlRules(input)).toEqual({ ok: false, rule })
    },
  )

  it('이름 호스트는 DNS 를 묻지 않고 통과시킨다 — 후행 점을 뗀 이름, ipFamily null', () => {
    const result = checkUrlRules('https://cdn.example.com./img/a.jpg')
    expect(result).toMatchObject({ ok: true, hostname: 'cdn.example.com', ipFamily: null })
  })

  it('공개 숫자 IP 는 통과, IPv6 는 대괄호 없이', () => {
    expect(checkUrlRules('http://93.184.216.34/a.jpg')).toMatchObject({
      ok: true,
      hostname: '93.184.216.34',
      ipFamily: 4,
    })
    expect(checkUrlRules('http://[2606:4700:4700::1111]/a.jpg')).toMatchObject({
      ok: true,
      hostname: '2606:4700:4700::1111',
      ipFamily: 6,
    })
  })

  it('URL 객체를 받으면 같은 객체를 돌려준다', () => {
    const url = new URL('https://example.com/a.jpg')
    expect(checkUrlRules(url)).toMatchObject({ ok: true, url })
  })
})
