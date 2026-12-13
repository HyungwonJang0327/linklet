import { readFileSync } from 'node:fs'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

// decisions/api-spec.md D4 — 개발 전용 Swagger UI. 운영에서는 무엇이든 404, 개발에서는 허용 목록의 파일만

const runtime = vi.hoisted(() => ({
  nodeEnv: 'development' as 'development' | 'test' | 'production',
}))
vi.mock('@/shared/config/env', () => ({
  env: {
    get NODE_ENV() {
      return runtime.nodeEnv
    },
  },
}))

const { GET } = await import('./route')

const V2_ROOT = path.resolve(import.meta.dirname, '../../../../..')

function call(asset?: string[]) {
  return GET(
    new Request('http://localhost/dev/api-docs') as never,
    {
      params: Promise.resolve({ asset }),
    } as never,
  )
}

afterEach(() => {
  runtime.nodeEnv = 'development'
})

describe('운영 — 전부 404 (파일을 읽지 않는다)', () => {
  it.each([
    [undefined],
    [['openapi.json']],
    [['swagger-ui-bundle.js']],
    [['swagger-ui.css']],
    [['nope']],
  ])('%j → 404', async (asset) => {
    runtime.nodeEnv = 'production'
    const response = await call(asset)
    expect(response.status).toBe(404)
    expect(await response.text()).toBe('')
  })
})

describe('개발', () => {
  it('HTML 은 같은 출처의 파일만 부른다 — CDN 없음', async () => {
    const response = await call(undefined)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    const html = await response.text()
    expect(html).toContain('src="/dev/api-docs/swagger-ui-bundle.js"')
    expect(html).toContain("url: '/dev/api-docs/openapi.json'")
    expect(html).not.toMatch(/https?:\/\//)
  })

  it('openapi.json 은 커밋한 파일 그대로', async () => {
    const response = await call(['openapi.json'])
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('application/json')
    expect(await response.text()).toBe(readFileSync(path.join(V2_ROOT, 'openapi.json'), 'utf8'))
  })

  it.each([
    ['swagger-ui.css', 'text/css; charset=utf-8'],
    ['swagger-ui-bundle.js', 'text/javascript; charset=utf-8'],
  ])('%s 는 swagger-ui-dist 에서', async (name, type) => {
    const response = await call([name])
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe(type)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(1000)
  })

  it.each([
    [['package.json']],
    [['..', 'package.json']],
    [['../package.json']],
    [['index.html']],
    [['swagger-ui.css', 'x']],
    [['toString']],
    [['__proto__']],
  ])('허용 목록 밖 %j → 404', async (asset) => {
    expect((await call(asset)).status).toBe(404)
  })
})
