import 'server-only'

/**
 * 제목·설명 텍스트 정리 — 연속 공백을 하나로, 양끝 공백 제거.
 * 기존 파서 그대로: cheerio 가 이미 디코드한 값에 엔티티 치환을 한 번 더 한다(결함 7 — link-preview P6 에서 없앤다).
 */
export function cleanText(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n|\r/g, ' ')
    .trim()
}
