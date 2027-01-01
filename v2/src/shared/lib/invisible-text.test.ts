import { describe, expect, it } from 'vitest'

import { removeInvisible } from './invisible-text'

// 문자별 전체 표는 link-preview/server/parser/text.test.ts(P14)가 맡는다
describe('removeInvisible', () => {
  it.each([
    ['bidi 제어', 'a\u202Egpj.exe', 'agpj.exe'],
    ['제로폭·한글 채움', '\u200B\u3164컵\uFEFF', '컵'],
    ['제어 문자', 'a\u0001\u007Fb', 'ab'],
  ])('%s 를 지운다', (_name, text, expected) => {
    expect(removeInvisible(text)).toBe(expected)
  })

  it.each([
    '줄\n바꿈\t 탭  공백',
    '👨\u200D👩\u200D👧',
    '🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}',
  ])('%j 는 그대로', (text) => {
    expect(removeInvisible(text)).toBe(text)
  })
})
