import 'server-only'

// 쓰기 요청 출처 검사(CSRF 방어선) — decisions/error-handling.md E7.
// SameSite=Lax 세션 쿠키 + JSON 본문만 받기(사전 요청) 위에 한 겹 더. 판정만 하고, 응답(403)은 createHandler 가 만든다.
//
// - 검사하는 메서드: POST·PUT·PATCH·DELETE. GET·HEAD 등은 항상 통과(쓰기 없음 — url-design)
// - 거부: Sec-Fetch-Site 가 cross-site·same-site / Origin 이 있는데 "null"·http(s) URL 아님·host 가 요청 host 와 다름
// - 통과: 두 헤더가 모두 없는 요청(curl·서버 간·Playwright API 요청) — 사용자 브라우저 쿠키를 쓸 수 없어 CSRF 가 될 수 없다
// - 요청 host 는 x-forwarded-host 첫 값, 없으면 host — Next 16 Server Actions 와 같은 비교
//   (next/dist/server/app-render/action-handler.js parseHostHeader). 고정 앱 주소가 아니라 프리뷰 주소에서도 동작

const CHECKED_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** 다른 출처에서 온 요청 — same-site 는 다른 하위 도메인이라 출처가 다르다(Origin 판정과 같은 기준) */
const BLOCKED_FETCH_SITES: ReadonlySet<string> = new Set(['cross-site', 'same-site'])

/** 쓰기 요청이 같은 출처에서 왔으면(또는 판정할 헤더가 없으면) true */
export function isAllowedWriteOrigin(method: string, headers: Headers): boolean {
  if (!CHECKED_METHODS.has(method.toUpperCase())) return true

  const fetchSite = headers.get('sec-fetch-site')
  if (fetchSite !== null && BLOCKED_FETCH_SITES.has(fetchSite.trim().toLowerCase())) return false

  const origin = headers.get('origin')
  if (origin === null) return true

  const originHost = hostOfOrigin(origin)
  if (originHost === null) return false
  return originHost === requestHost(headers)
}

/** `https://Example.com:443` → `example.com` (URL 이 소문자·기본 포트 제거). `"null"`·http(s) 가 아니면 null */
function hostOfOrigin(origin: string): string | null {
  if (origin.trim() === 'null') return null
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.host === '' ? null : url.host
  } catch {
    return null
  }
}

function requestHost(headers: Headers): string | null {
  const forwarded = headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  if (forwarded) return forwarded.toLowerCase()
  const host = headers.get('host')?.trim()
  return host ? host.toLowerCase() : null
}
