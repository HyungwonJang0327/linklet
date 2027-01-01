// 보이지 않는 문자 제거 — 링크 미리보기(decisions/link-preview.md P14)와 저장하는 텍스트 입력(decisions/wishlist.md W26)이 같은 목록을 쓴다.
// 폼과 서버가 같은 스키마를 쓰므로 server-only 를 붙이지 않는다.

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

/** 목록의 문자만 지운다. 공백류는 건드리지 않는다 */
export function removeInvisible(text: string): string {
  return text.replace(INVISIBLE, (_match, flag: string | undefined) => flag ?? '')
}
