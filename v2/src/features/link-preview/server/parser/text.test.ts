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

describe('cleanText — 보이지 않는 문자 (P14)', () => {
  const hex = (codePoint: number) => `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`
  const BIDI = [
    0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
  ]
  const ZERO_WIDTH = [0x200b, 0x2060, 0xfeff]
  const CONTROLS = [
    0x0000, 0x0001, 0x0008, 0x000e, 0x001b, 0x001f, 0x007f, 0x0080, 0x0084, 0x0086, 0x009f,
  ]

  it('bidi 제어 12자를 지운다 (ALM·LRM·RLM·LRE~RLO·LRI~PDI)', () => {
    expect(BIDI).toHaveLength(12)
    for (const codePoint of BIDI) {
      expect(cleanText(`ab${String.fromCodePoint(codePoint)}cd`), hex(codePoint)).toBe('abcd')
    }
  })

  it('제로폭 공백·WJ·BOM 을 지운다 — 단어 안이면 붙는다', () => {
    for (const codePoint of ZERO_WIDTH) {
      expect(cleanText(`ab${String.fromCodePoint(codePoint)}cd`), hex(codePoint)).toBe('abcd')
    }
  })

  it('C0·DEL·C1 제어 문자를 지운다', () => {
    for (const codePoint of CONTROLS) {
      expect(cleanText(`ab${String.fromCodePoint(codePoint)}cd`), hex(codePoint)).toBe('abcd')
    }
  })

  it('탭·줄바꿈·수직 탭·폼 피드·CR·NEL 은 지우지 않고 공백 하나로', () => {
    for (const codePoint of [0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x85]) {
      expect(cleanText(`ab${String.fromCodePoint(codePoint)}cd`), hex(codePoint)).toBe('ab cd')
    }
  })

  it('RLO 로 뒤집은 파일명은 원래 순서 그대로 보인다', () => {
    expect(cleanText('invoice\u202Egpj.exe')).toBe('invoicegpj.exe')
  })

  it('지운 자리 양옆의 공백은 하나로 합친다', () => {
    expect(cleanText('ab \u200B cd')).toBe('ab cd')
    expect(cleanText('\u202E  무선 키보드  \u202C')).toBe('무선 키보드')
  })

  it('ZWJ 합성 이모지와 ZWNJ 는 남긴다', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
    expect(cleanText(`가족 ${family}`)).toBe(`가족 ${family}`)
    // 페르시아어 "می‌خواهم" — ZWNJ 가 표기에 들어간다
    expect(cleanText('می\u200Cخواهم')).toBe('می\u200Cخواهم')
  })

  it('보이지 않는 문자뿐이면 빈 문자열', () => {
    expect(cleanText('\u202E\u200B\uFEFF\u0000')).toBe('')
  })

  it('보통 텍스트·한글·이모지는 그대로', () => {
    expect(cleanText('무선 키보드 K1 — 조용한 타건감 ⌨️ 😀')).toBe(
      '무선 키보드 K1 — 조용한 타건감 ⌨️ 😀',
    )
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
