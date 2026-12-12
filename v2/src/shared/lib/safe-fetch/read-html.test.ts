import { describe, expect, it } from 'vitest'

import { decodeHtml, isHtmlContentType, MAX_BODY_BYTES, readBodyCapped } from './read-html'

// decisions/link-preview.md 안건 1 S5(크기 상한) · S7(Content-Type·charset)

const utf8 = (text: string) => new TextEncoder().encode(text)
/** "한글" 의 EUC-KR 바이트 */
const EUC_KR_HANGUL = [0xc7, 0xd1, 0xb1, 0xdb]
const ascii = (text: string) => Array.from(utf8(text))

const streamOf = (...chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })

const neverAborted = () => new AbortController().signal

describe('isHtmlContentType', () => {
  it.each([
    'text/html',
    'text/html; charset=utf-8',
    'TEXT/HTML;charset=EUC-KR',
    ' text/html ',
    'application/xhtml+xml',
    'application/xhtml+xml; charset=utf-8',
  ])('%s → HTML', (value) => {
    expect(isHtmlContentType(value)).toBe(true)
  })

  it.each([
    null,
    '',
    'text/plain',
    'application/json',
    'image/png',
    'application/pdf',
    'application/xml',
    'text/htmlx',
    'x-text/html',
  ])('%s → HTML 아님', (value) => {
    expect(isHtmlContentType(value)).toBe(false)
  })
})

describe('decodeHtml', () => {
  it('헤더 charset 이 없고 meta 도 없으면 UTF-8', () => {
    expect(decodeHtml(utf8('<title>한글 제목</title>'), 'text/html')).toBe(
      '<title>한글 제목</title>',
    )
  })

  it('헤더 charset=euc-kr', () => {
    const bytes = Uint8Array.from([...ascii('<title>'), ...EUC_KR_HANGUL, ...ascii('</title>')])
    expect(decodeHtml(bytes, 'text/html; charset=euc-kr')).toBe('<title>한글</title>')
    expect(decodeHtml(bytes, 'text/html; charset="EUC-KR"')).toBe('<title>한글</title>')
  })

  it('<meta charset> 으로 판정', () => {
    const bytes = Uint8Array.from([
      ...ascii('<html><head><meta charset="euc-kr"><title>'),
      ...EUC_KR_HANGUL,
      ...ascii('</title>'),
    ])
    expect(decodeHtml(bytes, 'text/html')).toContain('<title>한글</title>')
  })

  it('<meta http-equiv="content-type"> 으로 판정', () => {
    const bytes = Uint8Array.from([
      ...ascii('<meta http-equiv="Content-Type" content="text/html; charset=EUC-KR"><title>'),
      ...EUC_KR_HANGUL,
      ...ascii('</title>'),
    ])
    expect(decodeHtml(bytes, 'text/html')).toContain('<title>한글</title>')
  })

  it('헤더가 meta 보다 우선한다', () => {
    const bytes = utf8('<meta charset="euc-kr"><title>한글</title>')
    expect(decodeHtml(bytes, 'text/html; charset=utf-8')).toContain('<title>한글</title>')
  })

  it('앞 1,024 바이트 밖의 meta 는 보지 않는다 (UTF-8 로)', () => {
    const bytes = utf8(`${' '.repeat(1024)}<meta charset="euc-kr"><title>한글</title>`)
    expect(decodeHtml(bytes, 'text/html')).toContain('<title>한글</title>')
  })

  it('모르는 charset label 은 UTF-8 로', () => {
    expect(decodeHtml(utf8('한글'), 'text/html; charset=no-such-charset')).toBe('한글')
  })

  it('깨진 바이트에도 throw 하지 않는다', () => {
    expect(() => decodeHtml(Uint8Array.from([0xff, 0xfe, 0xc7]), 'text/html')).not.toThrow()
  })
})

describe('readBodyCapped', () => {
  it('본문이 없으면 빈 결과', async () => {
    expect(await readBodyCapped(null, neverAborted())).toEqual({
      bytes: new Uint8Array(0),
      truncated: false,
    })
  })

  it('여러 조각을 이어 붙인다', async () => {
    const { bytes, truncated } = await readBodyCapped(
      streamOf(utf8('<html>'), utf8('<body>'), utf8('</body></html>')),
      neverAborted(),
    )
    expect(new TextDecoder().decode(bytes)).toBe('<html><body></body></html>')
    expect(truncated).toBe(false)
  })

  it('상한과 정확히 같으면 잘리지 않는다', async () => {
    const { bytes, truncated } = await readBodyCapped(
      streamOf(utf8('12345'), utf8('67890')),
      neverAborted(),
      10,
    )
    expect(bytes.byteLength).toBe(10)
    expect(truncated).toBe(false)
  })

  it('상한을 넘으면 상한까지만 받고 truncated, 스트림을 끊는다', async () => {
    let cancelled = false
    let pulls = 0
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        controller.enqueue(utf8('abcdefgh'))
      },
      cancel() {
        cancelled = true
      },
    })
    const { bytes, truncated } = await readBodyCapped(endless, neverAborted(), 20)
    expect(new TextDecoder().decode(bytes)).toBe('abcdefghabcdefghabcd')
    expect(truncated).toBe(true)
    expect(cancelled).toBe(true)
    expect(pulls).toBeLessThan(10)
  })

  it('기본 상한은 2 MB', async () => {
    expect(MAX_BODY_BYTES).toBe(2 * 1024 * 1024)
    const chunk = new Uint8Array(1024 * 1024).fill(0x61)
    const { bytes, truncated } = await readBodyCapped(streamOf(chunk, chunk, chunk), neverAborted())
    expect(bytes.byteLength).toBe(MAX_BODY_BYTES)
    expect(truncated).toBe(true)
  })

  it('신호가 끊기면 읽기를 멈추고 reject 한다', async () => {
    const controller = new AbortController()
    let cancelled = false
    const stalled = new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(utf8('<html>'))
      },
      cancel() {
        cancelled = true
      },
    })
    const reading = readBodyCapped(stalled, controller.signal)
    controller.abort(new Error('aborted in test'))
    await expect(reading).rejects.toThrow('aborted in test')
    expect(cancelled).toBe(true)
  })

  it('이미 끊긴 신호면 바로 reject 한다', async () => {
    await expect(
      readBodyCapped(streamOf(utf8('x')), AbortSignal.abort(new Error('already aborted'))),
    ).rejects.toThrow('already aborted')
  })
})
