import { describe, expect, it } from 'vitest'

import { parseLinkPreview } from './index'

// decisions/link-preview.md P15 — 제목·설명 후보가 공백·보이지 않는 문자뿐이면 다음 후보로 넘어간다(siteName P7 과 같은 규칙).
// 고치기 전에는 원본 문자열로 후보를 고른 뒤 정리해 `""` 가 나갔다(DTO 는 null 이어야 한다 — P8).

const URL = 'https://shop.example.com/p/1'
const doc = (head: string, body = '') =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`

const BLANKS: [string, string][] = [
  ['공백·NBSP', '   '],
  ['bidi·제로폭(P14)', '&#x202E;&#x200B;'],
  ['제어 문자', '&#x1;&#x7f;'],
]

describe('parseLinkPreview — 빈 후보는 건너뛴다 (P15)', () => {
  it.each(BLANKS)('og:title 이 %s 뿐이면 <title>', (_name, blank) => {
    const html = doc(`<meta property="og:title" content="${blank}"><title> Real </title>`)
    expect(parseLinkPreview(html, URL).title).toBe('Real')
  })

  it.each(BLANKS)('og:description 이 %s 뿐이면 meta description', (_name, blank) => {
    const html = doc(
      `<meta property="og:description" content="${blank}"><meta name="description" content="설명">`,
    )
    expect(parseLinkPreview(html, URL).description).toBe('설명')
  })

  it('본문 후보도 같다 — 빈 h1.product 뒤의 <title>', () => {
    const html = doc('<title>Real</title>', '<h1 class="product-name">&#x200B; </h1>')
    expect(parseLinkPreview(html, URL).title).toBe('Real')
  })

  it('모든 후보가 비면 키가 없다 — "" 가 아니다', () => {
    const html = doc(
      '<meta property="og:title" content=" "><title>&#x200B;</title><meta name="description" content="&#x202E;">',
    )
    const result = parseLinkPreview(html, URL)
    expect(result).not.toHaveProperty('title')
    expect(result).not.toHaveProperty('description')
  })

  it('값이 있는 첫 후보는 지금처럼 이긴다 — 정리만 된다', () => {
    const html = doc('<meta property="og:title" content="  A​  B "><title>Other</title>')
    expect(parseLinkPreview(html, URL).title).toBe('A B')
  })
})
