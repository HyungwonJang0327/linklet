import { describe, expect, it } from 'vitest'

import { cleanText } from './text'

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
