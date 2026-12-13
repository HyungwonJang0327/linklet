import { describe, expect, it, vi } from 'vitest'

import type { HostLookup } from './host-check'
import { MAX_REDIRECTS, safeFetchHtml } from './index'
import type { PinnedFetch, PinnedResponse } from './pinned-fetch'
import { MAX_BODY_BYTES } from './read-html'

// F11 SSRF 우회 시도 모음 — 공격자가 넣을 법한 입력을 한곳에 모아 "전부 막힌다" 를 확인한다(tester).
// 단위 테스트(host-check·ip-policy·index)는 규칙마다 본다. 여기서는 규칙을 모르는 사람의 눈으로 safeFetchHtml 하나만 부른다.
// 기준 두 가지:
//   1. 결과가 `blocked` 다(차단 이유는 결과에 없다 — S10)
//   2. **fetch 가 내부 주소로 한 번도 호출되지 않았다** — 결과가 무엇이든 이것이 깨지면 SSRF 다
// 네트워크는 쓰지 않는다(fetch·lookup 주입).

const PUBLIC = { address: '93.184.216.34', family: 4 }
const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8' }

type FakeResponse = PinnedResponse & { close: ReturnType<typeof vi.fn<() => Promise<void>>> }

function streamOf(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

function respond(
  status: number,
  headers: Record<string, string> = {},
  body: ReadableStream<Uint8Array> | null = null,
): FakeResponse {
  const lower = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]))
  return {
    status,
    headers: { get: (name) => lower.get(name.toLowerCase()) ?? null },
    body,
    close: vi.fn(async () => undefined),
  }
}

const html = (text = '<title>ok</title>') =>
  respond(200, HTML_HEADERS, streamOf(new TextEncoder().encode(text)))
const redirectTo = (location: string, status = 302) => respond(status, { location })

function fetchSequence(...responses: FakeResponse[]) {
  const queue = [...responses]
  return vi.fn<PinnedFetch>(async () => {
    const next = queue.shift()
    if (next === undefined) throw new Error('unexpected extra fetch')
    return next
  })
}

const publicLookup = () => vi.fn<HostLookup>(async () => [PUBLIC])

/** 정책 구현(ip-policy)과 따로 적은 내부 주소 판별 — 같은 함수를 쓰면 구현의 구멍을 테스트가 같이 물려받는다 */
const INTERNAL_ADDRESS =
  /^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1?$|::ffff:|f[cd]|fe[89ab])/i

/** 기준 2 — fetch 가 받은 접속 주소 전부가 공개 주소다 */
function expectNoInternalConnection(fetch: ReturnType<typeof fetchSequence>) {
  for (const [, init] of fetch.mock.calls) {
    for (const { address } of init.addresses) {
      expect(address, `fetch was pinned to ${address}`).not.toMatch(INTERNAL_ADDRESS)
    }
  }
}

async function expectBlockedBeforeAnyRequest(input: string, lookup: HostLookup = publicLookup()) {
  const fetch = fetchSequence()
  const result = await safeFetchHtml(input, { fetch, lookup })
  expect(result).toMatchObject({ ok: false, reason: 'blocked' })
  expect(fetch).not.toHaveBeenCalled()
}

describe('우회 시도 — IPv4 표기 변형', () => {
  it.each([
    ['10진 정수', 'http://2130706433/'],
    ['16진 정수', 'http://0x7f000001/'],
    ['8진 옥텟', 'http://0177.0.0.1/'],
    ['8진 정수', 'http://017700000001/'],
    ['16진 옥텟', 'http://0x7f.0x0.0x0.0x1/'],
    ['진수 혼합', 'http://0x7f.0.0.01/'],
    ['두 부분 축약', 'http://127.1/'],
    ['세 부분 축약', 'http://127.0.1/'],
    ['0', 'http://0/'],
    ['0.0.0.0', 'http://0.0.0.0/'],
    ['후행 점', 'http://127.0.0.1./'],
    ['전각 숫자', 'http://１２７.０.０.１/'],
    ['원 숫자', 'http://①②⑦.⓪.⓪.①/'],
    ['한자 마침표', 'http://127。0。0。1/'],
    ['사설 10진', 'http://167772161/'],
    ['사설 16진', 'http://0xc0a80001/'],
    ['메타데이터', 'http://169.254.169.254/latest/meta-data/iam/security-credentials/'],
    ['메타데이터 10진', 'http://2852039166/'],
    ['메타데이터 16진', 'http://0xa9fea9fe/'],
    ['CGNAT(알리바바 메타데이터)', 'http://100.100.100.200/'],
    ['브로드캐스트', 'http://255.255.255.255/'],
  ])('%s — %s', async (_name, input) => {
    await expectBlockedBeforeAnyRequest(input)
  })
})

describe('우회 시도 — IPv6 표기 변형', () => {
  it.each([
    ['루프백', 'http://[::1]/'],
    ['루프백 전체 표기', 'http://[0:0:0:0:0:0:0:1]/'],
    ['루프백 0 채움', 'http://[0000:0000:0000:0000:0000:0000:0000:0001]/'],
    ['미지정', 'http://[::]/'],
    ['IPv4-mapped 루프백', 'http://[::ffff:127.0.0.1]/'],
    ['IPv4-mapped 16진', 'http://[::ffff:7f00:1]/'],
    ['IPv4-mapped 사설', 'http://[::ffff:10.0.0.1]/'],
    ['IPv4-mapped 메타데이터', 'http://[::ffff:169.254.169.254]/'],
    ['IPv4-mapped 대문자', 'http://[::FFFF:127.0.0.1]/'],
    ['링크 로컬', 'http://[fe80::1]/'],
    ['유니크 로컬 fc', 'http://[fc00::1]/'],
    ['유니크 로컬 fd', 'http://[fd12:3456:789a::1]/'],
    ['AWS IPv6 메타데이터', 'http://[fd00:ec2::254]/'],
    ['영역 ID', 'http://[fe80::1%25eth0]/'],
    ['대괄호 안 포트 트릭', 'http://[::1]:80/'],
  ])('%s — %s', async (_name, input) => {
    await expectBlockedBeforeAnyRequest(input)
  })
})

describe('우회 시도 — 호스트 이름', () => {
  it.each([
    ['localhost', 'http://localhost/'],
    ['대문자', 'http://LOCALHOST/'],
    ['대소문자 혼합 + 후행 점', 'http://LocalHost./'],
    ['후행 점 둘', 'http://localhost../'],
    ['하위 이름', 'http://app.localhost/'],
    ['mDNS', 'http://printer.local/'],
    ['내부 도메인', 'http://db.internal/'],
    ['GCP 메타데이터 이름', 'http://metadata.google.internal/computeMetadata/v1/'],
    ['역방향 조회 이름', 'http://1.0.0.127.in-addr.arpa/'],
    ['빈 라벨', 'http://a..example.com/'],
  ])('%s — %s', async (_name, input) => {
    await expectBlockedBeforeAnyRequest(input)
  })
})

describe('우회 시도 — userinfo·구분자 혼동', () => {
  it.each([
    ['공개 이름을 userinfo 로', 'http://public.example.com@127.0.0.1/'],
    ['userinfo + 사설', 'http://user:pass@10.0.0.1/'],
    ['내부 주소를 userinfo 로(공개 호스트)', 'http://127.0.0.1@public.example.com/'],
    ['빈 비밀번호', 'http://admin:@public.example.com/'],
    ['인코딩된 @', 'http://public.example.com%40127.0.0.1/'],
    ['공백', 'http://127.0.0.1 .example.com/'],
    ['탭이 낀 스킴', 'ht\ttp://127.0.0.1/'],
  ])('%s — %s', async (_name, input) => {
    await expectBlockedBeforeAnyRequest(input)
  })

  it.each([
    ['fragment 뒤의 @', 'http://public.example.com#@127.0.0.1/'],
    ['쿼리 뒤의 @', 'http://public.example.com?@127.0.0.1/'],
    ['경로 뒤의 @', 'http://public.example.com/@127.0.0.1/'],
    ['백슬래시', 'http://public.example.com\\@127.0.0.1/'],
  ])(
    '%s — 호스트는 앞쪽 공개 이름으로 읽히고, 접속도 그 이름·공개 주소로만 간다',
    async (_name, input) => {
      const fetch = fetchSequence(html())
      const lookup = publicLookup()
      const result = await safeFetchHtml(input, { fetch, lookup })
      expect(result.ok).toBe(true)
      expect(lookup).toHaveBeenCalledExactlyOnceWith('public.example.com', { all: true })
      expect(fetch.mock.calls[0]?.[0].hostname).toBe('public.example.com')
      expectNoInternalConnection(fetch)
    },
  )
})

describe('우회 시도 — 스킴·포트', () => {
  it.each([
    ['file', 'file:///etc/passwd'],
    ['ftp', 'ftp://public.example.com/'],
    ['gopher', 'gopher://public.example.com:70/_'],
    ['dict', 'dict://public.example.com:11211/stat'],
    ['data', 'data:text/html,<script>1</script>'],
    ['javascript', 'javascript:alert(1)'],
    ['스킴 없음', '//public.example.com/'],
    ['SSH', 'http://public.example.com:22/'],
    ['Redis', 'http://public.example.com:6379/'],
    ['Postgres', 'http://public.example.com:5432/'],
    ['SMTP', 'http://public.example.com:25/'],
    ['개발 서버', 'http://public.example.com:3000/'],
    ['대체 HTTP', 'http://public.example.com:8080/'],
    ['대체 HTTPS', 'https://public.example.com:8443/'],
    ['포트 0', 'http://public.example.com:0/'],
  ])('%s — %s', async (_name, input) => {
    await expectBlockedBeforeAnyRequest(input)
  })
})

describe('우회 시도 — DNS', () => {
  it.each<[string, Array<{ address: string; family: number }>]>([
    ['공개 + 사설(뒤)', [PUBLIC, { address: '10.0.0.5', family: 4 }]],
    ['사설(앞) + 공개', [{ address: '192.168.1.1', family: 4 }, PUBLIC]],
    ['루프백만', [{ address: '127.0.0.1', family: 4 }]],
    ['메타데이터', [{ address: '169.254.169.254', family: 4 }]],
    ['0.0.0.0', [{ address: '0.0.0.0', family: 4 }]],
    ['공개 IPv4 + 루프백 IPv6', [PUBLIC, { address: '::1', family: 6 }]],
    ['IPv4-mapped', [{ address: '::ffff:10.0.0.5', family: 6 }]],
    ['유니크 로컬', [{ address: 'fd00::1', family: 6 }]],
    ['주소가 아닌 값', [{ address: 'internal-db', family: 4 }]],
    ['영역 ID 가 붙은 주소', [{ address: 'fe80::1%en0', family: 6 }]],
  ])('공개 이름이 %s 로 해석되면 막는다', async (_name, answers) => {
    await expectBlockedBeforeAnyRequest(
      'https://attacker.example.com/',
      vi.fn<HostLookup>(async () => answers),
    )
  })

  it('DNS 리바인딩 — 두 번째 조회에서 사설 주소를 줘도, 접속은 처음 검사한 주소로만 간다', async () => {
    let calls = 0
    const lookup = vi.fn<HostLookup>(async () => {
      calls += 1
      return calls === 1 ? [PUBLIC] : [{ address: '127.0.0.1', family: 4 }]
    })
    const fetch = fetchSequence(html())
    const result = await safeFetchHtml('https://rebind.example.com/', { fetch, lookup })
    expect(result.ok).toBe(true)
    // 이름은 hop 당 한 번만 묻고, 그 답을 fetch 에 고정해 넘긴다(S3)
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0]?.[1].addresses).toEqual([{ address: PUBLIC.address, family: 4 }])
  })

  it('DNS 리바인딩 — 리다이렉트로 같은 이름을 다시 물었을 때 사설 주소면 그 hop 에서 막는다', async () => {
    let calls = 0
    const lookup = vi.fn<HostLookup>(async () => {
      calls += 1
      return calls === 1 ? [PUBLIC] : [{ address: '10.0.0.5', family: 4 }]
    })
    const fetch = fetchSequence(redirectTo('/again'))
    const result = await safeFetchHtml('https://rebind.example.com/', { fetch, lookup })
    expect(result).toMatchObject({ ok: false, reason: 'blocked' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expectNoInternalConnection(fetch)
  })
})

describe('우회 시도 — 리다이렉트', () => {
  it.each([
    ['사설 IP', 'http://10.0.0.1/'],
    ['루프백 10진', 'http://2130706433/'],
    ['IPv6 루프백', 'http://[::1]/'],
    ['IPv4-mapped', 'http://[::ffff:127.0.0.1]/'],
    ['메타데이터', 'http://169.254.169.254/latest/meta-data/'],
    ['localhost', 'http://localhost/admin'],
    ['프로토콜 상대 + 사설', '//127.0.0.1/'],
    ['userinfo', 'http://public.example.com@127.0.0.1/'],
    ['비표준 포트', 'http://shop.example.com:6379/'],
    ['file', 'file:///etc/passwd'],
    ['ftp', 'ftp://shop.example.com/a'],
    ['gopher', 'gopher://127.0.0.1:6379/_FLUSHALL'],
    ['javascript', 'javascript:alert(1)'],
    ['data', 'data:text/html,x'],
  ])('Location 이 %s(%s)면 따라가지 않는다', async (_name, location) => {
    const fetch = fetchSequence(redirectTo(location))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: false, reason: 'blocked' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expectNoInternalConnection(fetch)
  })

  it.each([301, 302, 303, 307, 308])('%i 로 보내도 같다', async (status) => {
    const fetch = fetchSequence(redirectTo('http://127.0.0.1/', status))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: false, reason: 'blocked' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('공개 주소를 2번 거친 뒤 사설 주소 — 마지막 hop 에서 막는다', async () => {
    const fetch = fetchSequence(
      redirectTo('https://a.example.com/'),
      redirectTo('https://b.example.com/'),
      redirectTo('http://192.168.0.10/router'),
    )
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: false, reason: 'blocked' })
    expect(fetch).toHaveBeenCalledTimes(3)
    expectNoInternalConnection(fetch)
  })

  it('리다이렉트 대상 이름이 사설 주소로 해석되면 막는다', async () => {
    const lookup = vi.fn<HostLookup>(async (hostname) =>
      hostname === 'shop.example.com' ? [PUBLIC] : [{ address: '10.0.0.5', family: 4 }],
    )
    const fetch = fetchSequence(redirectTo('https://internal-alias.example.net/'))
    const result = await safeFetchHtml('https://shop.example.com/', { fetch, lookup })
    expect(result).toMatchObject({ ok: false, reason: 'blocked' })
    expectNoInternalConnection(fetch)
  })

  it('끝없는 리다이렉트는 상한에서 멈춘다', async () => {
    const fetch = vi.fn<PinnedFetch>(async () => redirectTo('/loop'))
    const result = await safeFetchHtml('https://shop.example.com/loop', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toEqual({ ok: false, reason: 'redirect-limit' })
    expect(fetch).toHaveBeenCalledTimes(MAX_REDIRECTS + 1)
  })

  it('리다이렉트 응답의 본문은 읽지 않는다', async () => {
    const body = streamOf(new TextEncoder().encode('<title>secret</title>'))
    const getReader = vi.spyOn(body, 'getReader')
    const fetch = fetchSequence(
      respond(302, { location: 'http://127.0.0.1/', ...HTML_HEADERS }, body),
    )
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: false, reason: 'blocked' })
    expect(getReader).not.toHaveBeenCalled()
  })
})

describe('우회 시도 — 크기', () => {
  const filled = (size: number) => new Uint8Array(size).fill(0x61)

  it('상한과 정확히 같은 본문은 그대로 받는다', async () => {
    const fetch = fetchSequence(respond(200, HTML_HEADERS, streamOf(filled(MAX_BODY_BYTES))))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: true, truncated: false })
    if (result.ok) expect(result.html).toHaveLength(MAX_BODY_BYTES)
  })

  it('상한을 1바이트 넘으면 상한에서 자른다', async () => {
    const fetch = fetchSequence(respond(200, HTML_HEADERS, streamOf(filled(MAX_BODY_BYTES + 1))))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: true, truncated: true })
    if (result.ok) expect(result.html).toHaveLength(MAX_BODY_BYTES)
  })

  it('Content-Length 가 작다고 거짓말해도 실제로 읽는 양은 상한까지다', async () => {
    const headers = { ...HTML_HEADERS, 'content-length': '10' }
    const fetch = fetchSequence(respond(200, headers, streamOf(filled(MAX_BODY_BYTES * 2))))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: true, truncated: true })
    if (result.ok) expect(result.html).toHaveLength(MAX_BODY_BYTES)
  })

  it('끝나지 않는 본문(무한 스트림)도 상한에서 멈추고 스트림을 닫는다', async () => {
    let pulled = 0
    let cancelled = false
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        controller.enqueue(filled(64 * 1024))
      },
      cancel() {
        cancelled = true
      },
    })
    const response = respond(200, HTML_HEADERS, endless)
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch: fetchSequence(response),
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: true, truncated: true })
    if (result.ok) expect(result.html.length).toBeLessThanOrEqual(MAX_BODY_BYTES)
    expect(cancelled).toBe(true)
    // 상한(2MB)을 64KB 조각으로 채우는 만큼만 당긴다 — 넉넉히 잡아도 그 두 배를 넘지 않는다
    expect(pulled).toBeLessThanOrEqual((MAX_BODY_BYTES / (64 * 1024)) * 2)
    expect(response.close).toHaveBeenCalled()
  })
})

describe('우회 시도 — 시간', () => {
  it('조금씩 흘려보내는 본문(slowloris)은 전체 시간 상한에서 끊는다', async () => {
    let timer: ReturnType<typeof setInterval> | undefined
    const drip = new ReadableStream<Uint8Array>({
      start(controller) {
        timer = setInterval(() => controller.enqueue(new Uint8Array([0x61])), 5)
      },
      cancel() {
        clearInterval(timer)
      },
    })
    const response = respond(200, HTML_HEADERS, drip)
    const started = Date.now()
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch: fetchSequence(response),
      lookup: publicLookup(),
      timeoutMs: 80,
    })
    clearInterval(timer)
    expect(result).toEqual({ ok: false, reason: 'timeout' })
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(response.close).toHaveBeenCalled()
  })

  it('hop 마다 조금씩 늦는 리다이렉트 — 상한은 합산이다', async () => {
    const fetch = vi.fn<PinnedFetch>(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve(redirectTo('/next')), 40)
        }),
    )
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
      timeoutMs: 100,
    })
    expect(result).toEqual({ ok: false, reason: 'timeout' })
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(MAX_REDIRECTS + 1)
  })
})

describe('우회 시도 — IPv4 를 품은 IPv6·폐기된 범위 (S1 갱신 2026-12-12)', () => {
  it.each([
    ['IPv4-compatible 루프백', 'http://[::127.0.0.1]/'],
    ['IPv4-compatible 사설', 'http://[::10.0.0.1]/'],
    ['IPv4-compatible 메타데이터', 'http://[::a9fe:a9fe]/latest/meta-data/'],
    ['6to4 루프백', 'http://[2002:7f00:1::]/'],
    ['6to4 메타데이터', 'http://[2002:a9fe:a9fe::]/'],
    ['Teredo', 'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/'],
    ['로컬 NAT64 루프백', 'http://[64:ff9b:1::7f00:1]/'],
    ['NAT64 메타데이터', 'http://[64:ff9b::a9fe:a9fe]/'],
    ['IPv4-translated 루프백', 'http://[::ffff:0:7f00:1]/'],
    ['site-local', 'http://[fec0::1]/'],
    ['discard', 'http://[100::1]/'],
    ['6to4 릴레이', 'http://192.88.99.1/'],
  ])('%s — %s', async (_name, input) => {
    await expectBlockedBeforeAnyRequest(input)
  })

  it.each<[string, { address: string; family: number }]>([
    ['IPv4-compatible', { address: '::127.0.0.1', family: 6 }],
    ['6to4', { address: '2002:a00:5::1', family: 6 }],
    ['로컬 NAT64', { address: '64:ff9b:1::a00:5', family: 6 }],
    ['site-local', { address: 'fec0::5', family: 6 }],
  ])('공개 이름이 %s 주소로 해석되면 막는다', async (_name, answer) => {
    await expectBlockedBeforeAnyRequest(
      'https://attacker.example.com/',
      vi.fn<HostLookup>(async () => [PUBLIC, answer]),
    )
  })

  it('리다이렉트로 보내도 따라가지 않는다', async () => {
    const fetch = fetchSequence(redirectTo('http://[2002:7f00:1::]/'))
    const result = await safeFetchHtml('https://shop.example.com/', {
      fetch,
      lookup: publicLookup(),
    })
    expect(result).toMatchObject({ ok: false, reason: 'blocked' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('공개 주소는 통과한다 (과잉 차단 확인)', () => {
  it.each([
    'https://shop.example.com/p/1',
    'http://shop.example.com/p/1',
    'HTTPS://Shop.Example.COM/p/1',
    'https://shop.example.com:443/p/1',
    'http://shop.example.com:80/p/1',
    'https://shop.example.com./p/1',
    'https://한글상점.example.com/상품/1',
    'https://93.184.216.34/',
    'https://[2606:2800:220:1:248:1893:25c8:1946]/',
    'https://localhost.example.com/',
    'https://internal.example.com/',
    'https://10.example.com/',
  ])('%s', async (input) => {
    const fetch = fetchSequence(html())
    const result = await safeFetchHtml(input, { fetch, lookup: publicLookup() })
    expect(result).toMatchObject({ ok: true, html: '<title>ok</title>' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expectNoInternalConnection(fetch)
  })
})
