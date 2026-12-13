import { request as httpRequest, createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import * as Sentry from '@sentry/nextjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { pinnedFetch } from '@/shared/lib/safe-fetch/pinned-fetch'

import { serverSentryOptions } from './sentry-options'

// 실제 SDK 를 이 옵션으로 띄우고 로컬 서버가 받는 헤더·남는 breadcrumb 을 본다 (security-reviewer 2026-12-12 M-1).
// 옵션 없이 띄우면 safe-fetch 요청에 `sentry-trace`·`baggage` 가 붙고 URL 경로가 http breadcrumb 으로 남는다(2026-12-13 실측).
// DSN 은 어디에도 닿지 않는 가짜다 — 통합은 DSN 이 있어야 켜진다. 이 테스트는 이벤트를 보내지 않는다

const FAKE_DSN = 'https://0@sentry.invalid/0'

let received: IncomingHttpHeaders[] = []
const server = createServer((req, res) => {
  received.push(req.headers)
  res.setHeader('content-type', 'text/html')
  res.end('<title>t</title>')
})
let origin = ''

beforeAll(async () => {
  Sentry.init(serverSentryOptions(FAKE_DSN, 'production'))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await Sentry.close()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const httpBreadcrumbs = () =>
  Sentry.getIsolationScope()
    .getScopeData()
    .breadcrumbs.filter((breadcrumb) => breadcrumb.category === 'http')

async function viaSafeFetch(path: string) {
  const response = await pinnedFetch(new URL(path, origin), {
    addresses: [{ address: '127.0.0.1', family: 4 }],
    signal: AbortSignal.timeout(3_000),
    headers: {},
  })
  await response.close()
}

function viaNodeHttp(path: string) {
  return new Promise<void>((resolve, reject) => {
    httpRequest(new URL(path, origin), (res) => {
      res.resume()
      res.on('end', resolve)
    })
      .on('error', reject)
      .end()
  })
}

describe('serverSentryOptions — 외부 요청', () => {
  it('통합이 켜져 있다 — NodeFetch·Http 는 바꿔 끼운 것 하나씩', () => {
    const names = Sentry.getClient()
      ?.getOptions()
      .integrations.map((integration) => integration.name)
    expect(names?.filter((name) => name === 'NodeFetch')).toHaveLength(1)
    expect(names?.filter((name) => name === 'Http')).toHaveLength(1)
  })

  it.each([
    ['safe-fetch(undici)', viaSafeFetch],
    ['node:http', viaNodeHttp],
  ])('%s 요청에 sentry-trace·baggage 헤더가 없다', async (_name, send) => {
    received = []
    await send('/p/1?token=t')
    expect(received).toHaveLength(1)
    expect(received[0]).not.toHaveProperty('sentry-trace')
    expect(received[0]).not.toHaveProperty('baggage')
  })

  it.each([
    ['safe-fetch(undici)', viaSafeFetch],
    ['node:http', viaNodeHttp],
  ])('%s 요청의 URL 이 breadcrumb 으로 남지 않는다', async (_name, send) => {
    Sentry.getIsolationScope().clearBreadcrumbs()
    await send('/private/path')
    expect(httpBreadcrumbs()).toEqual([])
  })
})
