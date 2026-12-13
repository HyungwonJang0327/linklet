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
