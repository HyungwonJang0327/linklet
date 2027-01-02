import 'server-only'

/**
 * 요청 본문을 `maxBytes` 까지만 읽는다. 넘으면 나머지를 받지 않고 null, `timeoutMs` 안에 다 받지 못하면 던진다.
 * `Content-Length` 는 클라이언트가 적는 값이라 믿지 않고 실제로 받은 바이트를 센다
 */
export async function readBodyWithin(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  timeoutMs: number,
): Promise<Uint8Array | null> {
  if (body === null) return new Uint8Array()

  const reader = body.getReader()
  // 취소하면 기다리던 read 가 "끝남"으로 풀린다 — 잘린 본문을 다 받은 것으로 보지 않게 따로 표시한다
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    reader.cancel().catch(() => undefined)
  }, timeoutMs)

  try {
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (timedOut) throw new Error('body read timed out')
      if (done) return Buffer.concat(chunks, total)
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    clearTimeout(timer)
  }
}
