import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { parseLinkPreview } from './index'

// FEATURES F18 동등성 — 같은 HTML 에 대해 기존 파서와 같은 결과.
// `__fixtures__/{name}.html` 전부를 읽어 첫 줄 `fixture-url` 로 파싱하고 `{name}.expected.json` 의 `data` 와 비교한다.
// fixture 를 추가하면 자동으로 포함된다. 정답 JSON 은 결정(decisions/link-preview.md 안건 3) 없이 손으로 고치지 않는다.

const FIXTURES_DIR = join(import.meta.dirname, '..', '__fixtures__')

const names = readdirSync(FIXTURES_DIR)
  .filter((file) => file.endsWith('.html'))
  .map((file) => file.slice(0, -'.html'.length))
  .sort()

function loadFixture(name: string) {
  const html = readFileSync(join(FIXTURES_DIR, `${name}.html`), 'utf8')
  const url = /^<!--\s*fixture-url:\s*(\S+)\s*-->/.exec(html)?.[1]
  if (url === undefined) throw new Error(`${name}.html: first line must be <!-- fixture-url: … -->`)
  const expected = JSON.parse(
    readFileSync(join(FIXTURES_DIR, `${name}.expected.json`), 'utf8'),
  ) as { success: boolean; data: unknown }
  return { html, url, expected }
}

describe('parseLinkPreview — fixture 동등성', () => {
  it('fixture 가 12쌍 이상 있다', () => {
    expect(names.length).toBeGreaterThanOrEqual(12)
  })

  it.each(names)('%s', (name) => {
    const { html, url, expected } = loadFixture(name)
    expect(expected.success).toBe(true)
    // 기존 응답은 undefined 키가 생략된 JSON 이다 — 같은 조건으로 맞춘다
    const actual: unknown = JSON.parse(JSON.stringify(parseLinkPreview(html, url)))
    expect(actual).toEqual(expected.data)
  })
})
