import 'server-only'

/**
 * 제목·설명 텍스트 정리 — 연속 공백(줄바꿈·탭·NBSP 포함)을 공백 하나로, 양끝 공백 제거.
 * 엔티티는 건드리지 않는다: cheerio 가 한 번 디코드한 값이 최종이다(decisions/link-preview.md P6 —
 * 기존 파서는 여기서 `&amp;` 등을 한 번 더 치환해 `&amp;amp;` 가 `&` 가 됐다).
 */
export function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}
