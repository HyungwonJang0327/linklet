import 'server-only'

/**
 * 요청 본문을 `maxBytes` 까지만 읽는다. 넘으면 나머지를 받지 않고 null.
 * `Content-Length` 는 클라이언트가 적는 값이라 믿지 않고 실제로 받은 바이트를 센다
 */
export async function readBodyWithin(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array | null> {
  if (body === null) return new Uint8Array()

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks, total)
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
}
