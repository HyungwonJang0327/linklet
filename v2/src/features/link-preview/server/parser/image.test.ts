import { load } from 'cheerio'
import { describe, expect, it } from 'vitest'

import { extractImageUrl } from './image'

// fixture 는 전부 https 페이지다 — http 페이지와 쓸 수 없는 후보는 여기서 본다(decisions/link-preview.md P10).

const HTTPS_PAGE = 'https://shop.example.com/catalog/chairs/stool.html?color=red'
const HTTP_PAGE = 'http://old-shop.example.com/goods/view.php?id=7'

const og = (content: string) => `<meta property="og:image" content="${content}">`
const image = (html: string, pageUrl: string) => extractImageUrl(load(html), pageUrl)

describe('extractImageUrl — URL 해석 (P10)', () => {
  it.each([
    ['절대 https', 'https://cdn.example.com/a.jpg', 'https://cdn.example.com/a.jpg'],
    ['절대 http', 'http://cdn.example.com/a.jpg', 'http://cdn.example.com/a.jpg'],
    ['프로토콜 상대', '//cdn.example.com/a.jpg', 'https://cdn.example.com/a.jpg'],
    ['루트 상대', '/img/a.jpg', 'https://shop.example.com/img/a.jpg'],
    ['경로 상대', 'img/a.jpg', 'https://shop.example.com/catalog/chairs/img/a.jpg'],
    ['상위 경로', '../img/a.jpg', 'https://shop.example.com/catalog/img/a.jpg'],
    ['쿼리만', '?size=large', 'https://shop.example.com/catalog/chairs/stool.html?size=large'],
    ['앞뒤 공백', '  /img/a.jpg  ', 'https://shop.example.com/img/a.jpg'],
    ['인코딩된 공백 유지', '/img/mill%20set.jpg', 'https://shop.example.com/img/mill%20set.jpg'],
  ])('https 페이지 — %s', (_name, src, expected) => {
    expect(image(og(src), HTTPS_PAGE)).toBe(expected)
  })

  it.each([
    [
      '프로토콜 상대는 페이지 스킴(http)을 따른다',
      '//cdn.example.com/a.jpg',
      'http://cdn.example.com/a.jpg',
    ],
    ['루트 상대', '/img/a.jpg', 'http://old-shop.example.com/img/a.jpg'],
    ['경로 상대', 'img/a.jpg', 'http://old-shop.example.com/goods/img/a.jpg'],
    ['절대 https 는 그대로', 'https://cdn.example.com/a.jpg', 'https://cdn.example.com/a.jpg'],
  ])('http 페이지 — %s', (_name, src, expected) => {
    expect(image(og(src), HTTP_PAGE)).toBe(expected)
  })
})

describe('extractImageUrl — 쓸 수 없는 후보는 건너뛴다 (P10)', () => {
  it.each([
    ['data: URI', 'data:image/gif;base64,R0lGODlhAQABAAAAACw='],
    ['blob:', 'blob:https://shop.example.com/3f1c'],
    ['javascript:', 'javascript:void(0)'],
    ['about:blank', 'about:blank'],
    ['file:', 'file:///etc/passwd'],
    ['해석할 수 없는 URL', 'http://[::1'],
    ['공백뿐', '   '],
  ])('%s → 다음 후보(twitter:image)', (_name, bad) => {
    const html = `${og(bad)}<meta name="twitter:image" content="/img/fallback.jpg">`
    expect(image(html, HTTPS_PAGE)).toBe('https://shop.example.com/img/fallback.jpg')
  })

  it('지연 로딩 자리 표시자(src 가 data:)인 상품 이미지는 건너뛰고 다음 셀렉터를 본다', () => {
    const html =
      '<img class="product-image" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="/real.jpg">' +
      '<div class="product-img"><img src="/img/second.jpg"></div>'
    expect(image(html, HTTPS_PAGE)).toBe('https://shop.example.com/img/second.jpg')
  })

  it('쓸 수 있는 후보가 하나도 없으면 undefined', () => {
    expect(image(og('data:image/png;base64,AAAA'), HTTPS_PAGE)).toBeUndefined()
    expect(image('<p>이미지 없음</p>', HTTPS_PAGE)).toBeUndefined()
  })
})

describe('extractImageUrl — 범용 fallback 없음 (P9)', () => {
  it('상품과 무관한 첫 이미지(로고·배너·추적 픽셀)는 쓰지 않는다', () => {
    const html =
      '<header><img src="/static/logo.png" alt="Example Shop"></header>' +
      '<img src="/banners/summer-sale.jpg" alt="여름 세일" srcset="/banners/summer-sale@2x.jpg 2x">' +
      '<img src="https://tracker.example.net/pixel.gif" width="1" height="1">'
    expect(image(html, HTTPS_PAGE)).toBeUndefined()
  })

  it.each([
    [
      'img[class*=product][class*=main] srcset',
      '<img class="product-main" srcset="/p/s.jpg 300w, /p/l.jpg 900w" src="/p/s.jpg">',
      '/p/l.jpg',
    ],
    [
      'img[class*=product][class*=main] src',
      '<img class="main product-photo" src="/p/main.jpg">',
      '/p/main.jpg',
    ],
    [
      'img[class*=product][class*=image] src',
      '<img class="product_image_large" src="/p/image.jpg">',
      '/p/image.jpg',
    ],
    ['img.product-image', '<img class="product-image" src="/p/pi.jpg">', '/p/pi.jpg'],
    [
      '.product-img img',
      '<div class="product-img"><img src="/p/wrapped.jpg"></div>',
      '/p/wrapped.jpg',
    ],
    [
      'img[alt][src*=product]',
      '<img alt="전기포트" src="/products/1001/main.jpg">',
      '/products/1001/main.jpg',
    ],
  ])('상품 셀렉터는 그대로 쓴다 — %s', (_name, html, path) => {
    const logo = '<img src="/static/logo.png" alt="logo">'
    expect(image(logo + html, HTTPS_PAGE)).toBe(`https://shop.example.com${path}`)
  })

  it('메타 태그가 상품 셀렉터보다 우선한다', () => {
    const html = `${og('/og.jpg')}<img class="product-image" src="/p/pi.jpg">`
    expect(image(html, HTTPS_PAGE)).toBe('https://shop.example.com/og.jpg')
  })
})
