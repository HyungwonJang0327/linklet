import { describe, expect, it } from 'vitest'

import { parseLinkPreview } from './index'

// fixture 가 다루지 않는 갈래만 여기서 본다. 사이트별 추출 결과는 parser.fixtures.test.ts.

const URL = 'https://shop.example.com/p/1'
const page = (head: string) => `<!doctype html><html><head>${head}</head><body></body></html>`

describe('parseLinkPreview — siteName (P7)', () => {
  it('og:site_name 의 연속 공백·NBSP 를 정리한다', () => {
    const html = page('<meta property="og:site_name" content="  Example  Shop&nbsp;US ">')
    expect(parseLinkPreview(html, URL).siteName).toBe('Example Shop US')
  })

  it('og:site_name 이 없으면 application-name', () => {
    const html = page('<meta name="application-name" content="Example App">')
    expect(parseLinkPreview(html, URL).siteName).toBe('Example App')
  })

  it('twitter:site(계정 핸들)는 쓰지 않고 호스트명으로 떨어진다', () => {
    const html = page('<meta name="twitter:site" content="@exampleshop">')
    expect(parseLinkPreview(html, URL).siteName).toBe('shop.example.com')
  })

  it('메타 값이 공백뿐이면 다음 후보로 넘어간다', () => {
    const html = page(
      '<meta property="og:site_name" content=" &nbsp; "><meta name="application-name" content="Example App">',
    )
    expect(parseLinkPreview(html, URL).siteName).toBe('Example App')
  })

  it('아무 메타도 없으면 호스트명', () => {
    expect(parseLinkPreview(page(''), URL).siteName).toBe('shop.example.com')
  })
})
