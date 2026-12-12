import 'server-only'

import type { LookupFunction } from 'node:net'
import { Agent, fetch as undiciFetch } from 'undici'

import type { ResolvedAddress } from './host-check'

// 접속 주소를 고정한 fetch — host-check 가 통과시킨 주소로만 붙는다.
// 근거: decisions/link-preview.md 안건 1 S3(DNS 재바인딩 — 검사와 접속 사이에 DNS 가 바뀌어도 검사한 주소로만),
// S4(`redirect: 'manual'` — 리다이렉트는 호출자가 hop 마다 다시 검사), S6(접속 3 초).
// URL 은 그대로 넘기므로 Host 헤더와 TLS SNI·인증서 검증은 원래 호스트명 기준이다.
// 전역 fetch 가 아니라 undici 패키지의 fetch 를 쓴다 — Next 의 fetch 캐시 의미를 피하고 Agent 와 메이저를 맞춘다.

export const CONNECT_TIMEOUT_MS = 3_000

/**
 * 본문 스트림에서 쓰는 것만 — DOM 의 `ReadableStream` 과 Node(`node:stream/web`, undici)의 것이 타입으로는 서로 달라
 * 어느 쪽이든 받을 수 있게 구조만 적는다
 */
export type ByteStream = {
  getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>
    cancel(): Promise<void>
  }
}

/** safe-fetch 가 응답에서 읽는 것만. 테스트는 이 모양의 가짜를 주입한다 */
export type PinnedResponse = {
  readonly status: number
  readonly headers: { get(name: string): string | null }
  readonly body: ByteStream | null
  /** 연결을 정리한다. 본문을 다 읽었든 중간에 끊었든 한 번 호출한다 */
  close(): Promise<void>
}

export type PinnedFetch = (
  url: URL,
  init: {
    readonly addresses: ReadonlyArray<ResolvedAddress>
    readonly signal: AbortSignal
    readonly headers: Readonly<Record<string, string>>
  },
) => Promise<PinnedResponse>

/** DNS 를 다시 묻지 않고 미리 검사한 주소만 돌려주는 lookup. 호스트가 숫자 IP 면 Node 가 lookup 을 부르지 않는다 */
function createPinnedLookup(addresses: ReadonlyArray<ResolvedAddress>): LookupFunction {
  return (_hostname, options, callback) => {
    const first = addresses[0]
    if (first === undefined) {
      callback(new Error('no pinned address'), '', 0)
      return
    }
    if (options.all === true) {
      callback(
        null,
        addresses.map(({ address, family }) => ({ address, family })),
      )
      return
    }
    callback(null, first.address, first.family)
  }
}

export const pinnedFetch: PinnedFetch = async (url, { addresses, signal, headers }) => {
  // hop 마다 새 Agent — 다른 주소로 고정된 연결을 재사용하지 않는다
  const agent = new Agent({
    connect: { lookup: createPinnedLookup(addresses) },
    connectTimeout: CONNECT_TIMEOUT_MS,
  })
  const close = async () => {
    await agent.destroy()
  }

  try {
    const response = await undiciFetch(url, {
      dispatcher: agent,
      redirect: 'manual',
      signal,
      headers,
    })
    return { status: response.status, headers: response.headers, body: response.body, close }
  } catch (error) {
    await close()
    throw error
  }
}
