import 'server-only'

/**
 * 지울 보이지 않는 문자(decisions/link-preview.md P14) — 목록 방식:
 * - 제어 문자 C0·DEL·C1. 단 `\t\n\v\f\r`(U+0009–000D)·NEL(U+0085)은 빼고 아래 공백 정리로 보낸다
 * - bidi 제어 12자: ALM U+061C · LRM·RLM U+200E–200F · LRE~RLO U+202A–202E · LRI~PDI U+2066–2069
 * - 제로폭: ZWSP U+200B · WJ U+2060 · BOM U+FEFF
 * - (2026-12-13 보강) 한글 채움 U+115F·U+1160·U+3164·U+FFA0 · 소프트 하이픈 U+00AD · 보이지 않는 연산자 U+2061–2064 ·
 *   폐기된 서식 U+206A–206F · 주석 서식 U+FFF9–FFFB · 몽골어 모음 구분자 U+180E · 태그 문자 U+E0001·U+E0020–E007F
 * ZWJ(U+200D, 합성 이모지)·ZWNJ(U+200C, 페르시아어·인도 문자)는 정상 텍스트에 필요해 남긴다.
 * 지역 깃발 이모지(U+1F3F4 + 태그 글자·숫자 + 취소 태그 U+E007F)는 첫 갈래가 통째로 잡아 그대로 돌려준다.
 */
const INVISIBLE =
  /(\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{2,7}\u{E007F})|[\u0000-\u0008\u000E-\u001F\u007F-\u0084\u0086-\u009F\u00AD\u061C\u115F\u1160\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0001}\u{E0020}-\u{E007F}]/gu

/** 공백류 — JS `\s`(NBSP·U+2028 등 포함)에 NEL 을 더한다 */
const WHITESPACE_RUN = /[\s\u0085]+/g

/**
 * 제목·설명·사이트명 텍스트 정리 — 보이지 않는 문자를 지운 뒤(P14), 연속 공백(줄바꿈·탭·NBSP 포함)을 공백 하나로, 양끝 공백 제거.
 * 지우기를 먼저 해서 `a\u200B b` 처럼 지운 자리 양옆의 공백도 하나로 합쳐진다.
 * 엔티티는 건드리지 않는다: cheerio 가 한 번 디코드한 값이 최종이다(P6 —
 * 기존 파서는 여기서 `&amp;` 등을 한 번 더 치환해 `&amp;amp;` 가 `&` 가 됐다).
 */
export function cleanText(text: string): string {
  return text
    .replace(INVISIBLE, (_match, flag: string | undefined) => flag ?? '')
    .replace(WHITESPACE_RUN, ' ')
    .trim()
}

/**
 * 앞에서부터 `max` 개 코드 포인트까지만 남긴다(P13). 서로게이트 쌍(이모지 등)을 반으로 자르지 않는다.
 * 잘랐으면 끝 공백을 뗀다. `…` 는 붙이지 않는다 — 말줄임은 화면이 한다.
 * 입력이 커도(최대 본문 2 MB) 상한까지만 훑는다.
 */
export function truncateText(text: string, max: number): string {
  // UTF-16 길이 ≥ 코드 포인트 수 — 이보다 짧으면 셀 필요가 없다
  if (text.length <= max) return text
  let count = 0
  let index = 0
  while (index < text.length) {
    if (count === max) return text.slice(0, index).trimEnd()
    index += (text.codePointAt(index) ?? 0) > 0xffff ? 2 : 1
    count += 1
  }
  return text
}
