import 'server-only'

import type { ByteStream } from './pinned-fetch'

// 응답 본문을 상한까지만 읽고 문자열로 복호화한다.
// 근거: decisions/link-preview.md 안건 1 S5(2 MB 에서 끊고 거기까지로 파싱) · S7(charset: 헤더 → meta → UTF-8).

export const MAX_BODY_BYTES = 2 * 1024 * 1024
/** `<meta charset>` 을 찾는 범위 — 본문 앞부분만 본다 */
const CHARSET_SNIFF_BYTES = 1024

const ALLOWED_MEDIA_TYPES: ReadonlySet<string> = new Set(['text/html', 'application/xhtml+xml'])

/** `Content-Type` 의 미디어 타입이 HTML 인가. 헤더가 없으면 false */
export function isHtmlContentType(contentType: string | null): boolean {
  if (contentType === null) return false
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  return ALLOWED_MEDIA_TYPES.has(mediaType)
}

function charsetFromContentType(contentType: string | null): string | null {
  if (contentType === null) return null
  return /charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1] ?? null
}

/** `<meta charset="…">` 와 `<meta http-equiv="content-type" content="…; charset=…">` 둘 다 잡는다 */
function charsetFromMeta(bytes: Uint8Array): string | null {
  // 태그·속성 이름은 ASCII 라 1바이트 복호화로 충분하다
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, CHARSET_SNIFF_BYTES))
  return /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_:.-]+)/i.exec(head)?.[1] ?? null
}

function createDecoder(label: string | null): TextDecoder {
  if (label === null) return new TextDecoder('utf-8')
  try {
    return new TextDecoder(label)
  } catch {
    // 모르는 label(RangeError)은 UTF-8 로
    return new TextDecoder('utf-8')
  }
}

export function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
  const label = charsetFromContentType(contentType) ?? charsetFromMeta(bytes)
  return createDecoder(label).decode(bytes)
}

/**
 * 본문을 `maxBytes` 까지만 읽는다. 넘으면 스트림을 끊고 `truncated: true`.
 * `signal` 이 끊기면 읽기를 멈추고 reject 한다(가짜 스트림은 신호를 모르므로 직접 경쟁시킨다).
 */
export async function readBodyCapped(
  body: ByteStream | null,
  signal: AbortSignal,
  maxBytes: number = MAX_BODY_BYTES,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (body === null) return { bytes: new Uint8Array(0), truncated: false }

  const reader = body.getReader()
  const aborted = new Promise<never>((_resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  // 읽기가 먼저 끝나면 이 promise 는 버려진다 — 처리되지 않은 reject 경고를 막는다
  aborted.catch(() => undefined)

  const chunks: Uint8Array[] = []
  let total = 0
  let truncated = false
  try {
    for (;;) {
      // 이미 준비된 조각이 있으면 race 에서 읽기가 이긴다 — 끊긴 신호를 먼저 확인한다
      signal.throwIfAborted()
      const { done, value } = await Promise.race([reader.read(), aborted])
      if (done || value === undefined) break
      if (total + value.byteLength > maxBytes) {
        chunks.push(value.subarray(0, maxBytes - total))
        total = maxBytes
        truncated = true
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  } finally {
    // 다 읽었으면 아무 일도 없고, 중간에 나왔으면 나머지를 받지 않는다
    await reader.cancel().catch(() => undefined)
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { bytes, truncated }
}
