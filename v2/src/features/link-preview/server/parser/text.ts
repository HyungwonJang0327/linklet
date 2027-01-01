import 'server-only'

import { removeInvisible } from '@/shared/lib/invisible-text'

/** 공백류 — JS `\s`(NBSP·U+2028 등 포함)에 NEL 을 더한다 */
const WHITESPACE_RUN = /[\s\u0085]+/g

/**
 * 제목·설명·사이트명 텍스트 정리 — 보이지 않는 문자를 지운 뒤(P14), 연속 공백(줄바꿈·탭·NBSP 포함)을 공백 하나로, 양끝 공백 제거.
 * 지우기를 먼저 해서 `a\u200B b` 처럼 지운 자리 양옆의 공백도 하나로 합쳐진다.
 * 엔티티는 건드리지 않는다: cheerio 가 한 번 디코드한 값이 최종이다(P6 —
 * 기존 파서는 여기서 `&amp;` 등을 한 번 더 치환해 `&amp;amp;` 가 `&` 가 됐다).
 */
export function cleanText(text: string): string {
  return removeInvisible(text).replace(WHITESPACE_RUN, ' ').trim()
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
