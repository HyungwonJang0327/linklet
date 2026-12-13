import { describe, expect, it } from 'vitest'

import { buildOpenApiDocument } from './document'

// decisions/api-spec.md D3 — 커밋한 v2/openapi.json 이 지금 코드의 문서와 같아야 한다.
// 스키마·경로를 바꾸고 이 테스트가 실패하면 `pnpm openapi` 로 파일을 갱신해 함께 커밋한다(CI 에서는 갱신하지 않고 실패만 한다).

describe('openapi.json', () => {
  it('지금 코드로 만든 문서와 같다', async () => {
    const text = `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`
    await expect(text).toMatchFileSnapshot('../../openapi.json')
  })

  it('같은 입력이면 같은 결과다', () => {
    expect(JSON.stringify(buildOpenApiDocument())).toBe(JSON.stringify(buildOpenApiDocument()))
  })
})

// decisions/error-handling.md E7 — createHandler 는 쓰기 메서드에 출처 검사 403 을 낸다. 명세에서 빠뜨리지 않게
describe('쓰기 메서드의 403', () => {
  const WRITE_METHODS = ['post', 'put', 'patch', 'delete']

  it('모든 쓰기 메서드 응답에 403 과 출처 검사 설명이 있다', () => {
    const paths = buildOpenApiDocument().paths ?? {}
    const writes = Object.entries(paths).flatMap(([path, item]) =>
      Object.entries(item ?? {})
        .filter(([method]) => WRITE_METHODS.includes(method))
        .map(([method, operation]) => ({
          path,
          method,
          operation: operation as { responses?: Record<string, { description?: string }> },
        })),
    )
    expect(writes.length).toBeGreaterThan(0)
    for (const { path, method, operation } of writes) {
      expect(
        operation.responses?.['403']?.description,
        `${method.toUpperCase()} ${path}`,
      ).toContain('다른 출처에서 온 쓰기 요청')
    }
  })
})
