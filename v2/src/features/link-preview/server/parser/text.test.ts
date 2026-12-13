import { describe, expect, it } from 'vitest'

import { cleanText, truncateText } from './text'

describe('cleanText', () => {
  it('연속 공백·줄바꿈·탭·NBSP 를 공백 하나로 줄이고 양끝을 자른다', () => {
    expect(cleanText('  Two-piece set.\n  Adjustable   grind.\r\n\tShips  ')).toBe(
      'Two-piece set. Adjustable grind. Ships',
    )
  })

  it('엔티티처럼 보이는 문자열을 다시 디코드하지 않는다 (P6)', () => {
    // cheerio 가 `&amp;amp;` 를 한 번 디코드한 결과가 `&amp;` 다 — 페이지가 그렇게 적은 것이다
    expect(cleanText('Salt &amp; Pepper')).toBe('Salt &amp; Pepper')
    expect(cleanText('&lt;b&gt; &quot;x&quot; &#39;y&#39; a&nbsp;b')).toBe(
      '&lt;b&gt; &quot;x&quot; &#39;y&#39; a&nbsp;b',
    )
  })

  it('공백뿐이면 빈 문자열', () => {
    expect(cleanText(' \n\t  ')).toBe('')
  })
})

describe('truncateText (P13)', () => {
  it('상한 이하면 그대로', () => {
    expect(truncateText('abc', 3)).toBe('abc')
    expect(truncateText('', 3)).toBe('')
  })

  it('넘으면 상한에서 자르고 말줄임표는 붙이지 않는다', () => {
    expect(truncateText('abcdef', 4)).toBe('abcd')
  })

  it('한글은 한 글자가 하나', () => {
    expect(truncateText('무선 키보드 K1', 5)).toBe('무선 키보')
  })

  it('코드 포인트로 센다 — 이모지(서로게이트 쌍)를 반으로 자르지 않는다', () => {
    expect(truncateText('😀😀😀', 2)).toBe('😀😀')
    expect(truncateText('a😀b', 2)).toBe('a😀')
    // UTF-16 길이는 상한을 넘지만 코드 포인트로는 상한 안
    expect(truncateText('😀😀', 3)).toBe('😀😀')
  })

  it('자른 끝의 공백은 뗀다', () => {
    expect(truncateText('ab cd', 3)).toBe('ab')
  })

  it('짝 없는 서로게이트도 한 글자로 센다', () => {
    expect(truncateText('\ud800abc', 2)).toBe('\ud800a')
  })
})
