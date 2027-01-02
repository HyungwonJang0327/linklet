import 'server-only'

import type { ImageType } from '../image-type'

// 사진의 부가 정보 제거 — decisions/image-upload.md I18. 촬영 위치·시각·기기·설명을 공개 주소로 내보내지 않는다.
// 화소는 다시 압축하지 않는다. 파일을 조각 단위로 훑어 **그리는 데 필요한 조각만** 옮기고, 모르는 조각과 이미지가 끝난 뒤의 데이터는 버린다.
// 구조가 어긋난 파일은 null(받지 않는다). 회전 정보도 함께 사라진다 — 화면이 방향을 적용해 다시 그려 보낸다.

/** 결과는 원본보다 커지지 않는다(WebP 의 마지막 짝맞춤 1바이트 제외) — 버퍼 하나에 이어 쓴다 */
class Output {
  private readonly source: Buffer
  private readonly buffer: Buffer
  private length = 0

  constructor(source: Buffer) {
    this.source = source
    this.buffer = Buffer.alloc(source.length + 1)
  }

  copy(start: number, end: number): void {
    this.length += this.source.copy(this.buffer, this.length, start, end)
  }

  finish(edit?: (result: Buffer) => void): Buffer {
    const result = this.buffer.subarray(0, this.length)
    edit?.(result)
    return result
  }

  get size(): number {
    return this.length
  }

  padToEven(): void {
    if (this.length % 2 === 1) this.length += 1
  }
}

const startsWithAt = (source: Buffer, offset: number, text: string): boolean =>
  source.toString('latin1', offset, offset + text.length) === text

// ── JPEG: 0xFF + 종류 + 길이(2바이트, 자신 포함) ──

const JPEG = { SOI: 0xd8, EOI: 0xd9, SOS: 0xda, RST0: 0xd0, RST7: 0xd7, COM: 0xfe } as const
const APP0 = 0xe0
const APP15 = 0xef

/** 앱 전용 조각(APP0~15)은 색을 올바르게 그리는 데 필요한 세 가지만 남긴다: JFIF · ICC 색 프로필 · Adobe 색 변환 */
function keepsJpegSegment(source: Buffer, marker: number, dataStart: number): boolean {
  if (marker === JPEG.COM) return false
  if (marker < APP0 || marker > APP15) return true
  if (marker === APP0) return startsWithAt(source, dataStart, 'JFIF\0')
  if (marker === APP0 + 2) return startsWithAt(source, dataStart, 'ICC_PROFILE\0')
  return marker === APP0 + 14 && startsWithAt(source, dataStart, 'Adobe')
}

/** 압축된 화소 데이터의 끝 — 다음 조각의 0xFF 위치. 데이터 안의 0xFF00 과 재시작 표시는 건너뛴다 */
function endOfScan(source: Buffer, start: number): number {
  for (let i = start; i + 1 < source.length; i += 1) {
    if (source[i] !== 0xff) continue
    const next = source[i + 1] ?? 0
    if (next !== 0 && next !== 0xff && (next < JPEG.RST0 || next > JPEG.RST7)) return i
  }
  return source.length
}

function stripJpeg(source: Buffer): Buffer | null {
  const out = new Output(source)
  out.copy(0, 2)
  let offset = 2
  let hasScan = false

  while (offset + 1 < source.length) {
    if (source[offset] !== 0xff) return null
    const marker = source[offset + 1] ?? 0
    if (marker === 0xff) {
      offset += 1 // 조각 사이를 채우는 0xFF
      continue
    }
    if (marker === JPEG.EOI) {
      out.copy(offset, offset + 2)
      return hasScan ? out.finish() : null
    }
    if (marker < 0xc0 || (marker >= JPEG.RST0 && marker <= JPEG.SOI)) return null
    if (offset + 4 > source.length) return null
    const length = source.readUInt16BE(offset + 2)
    let end = offset + 2 + length
    if (length < 2 || end > source.length) return null
    if (marker === JPEG.SOS) {
      hasScan = true
      end = endOfScan(source, end)
    }
    if (keepsJpegSegment(source, marker, offset + 4)) out.copy(offset, end)
    offset = end
  }
  return null // 끝 표시가 없다 — 잘린 파일
}

// ── PNG: 길이(4) + 종류(4) + 데이터 + CRC(4) ──

const PNG_SIGNATURE_LENGTH = 8
const PNG_REQUIRED = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND'])
/** 투명도·색 표현·화소 비율·움직임(APNG). 글(tEXt 등)·시각(tIME)·EXIF(eXIf)는 여기 없다 */
const PNG_RENDERING = new Set(
  'tRNS gAMA cHRM sRGB iCCP sBIT bKGD pHYs cICP mDCV cLLI acTL fcTL fdAT'.split(' '),
)

function stripPng(source: Buffer): Buffer | null {
  const out = new Output(source)
  out.copy(0, PNG_SIGNATURE_LENGTH)
  let offset = PNG_SIGNATURE_LENGTH
  let hasPixels = false

  while (offset + 12 <= source.length) {
    const type = source.toString('latin1', offset + 4, offset + 8)
    const end = offset + 12 + source.readUInt32BE(offset)
    if (end > source.length) return null
    if ((offset === PNG_SIGNATURE_LENGTH) !== (type === 'IHDR')) return null
    if (PNG_REQUIRED.has(type) || PNG_RENDERING.has(type)) out.copy(offset, end)
    if (type === 'IDAT') hasPixels = true
    if (type === 'IEND') return hasPixels ? out.finish() : null
    offset = end
  }
  return null
}

// ── WebP: 'RIFF' + 크기(4) + 'WEBP', 그 뒤로 종류(4) + 크기(4) + 데이터 + 홀수면 1바이트 ──

const WEBP_HEADER_LENGTH = 12
const WEBP_PIXELS = new Set(['VP8 ', 'VP8L', 'ANMF'])
const WEBP_KEPT = new Set([...WEBP_PIXELS, 'VP8X', 'ALPH', 'ANIM', 'ICCP'])
const VP8X_DATA_LENGTH = 10
/** VP8X 첫 바이트에서 "EXIF 있음"(0x08)·"XMP 있음"(0x04) */
const WEBP_METADATA_FLAGS = 0x0c

function stripWebp(source: Buffer): Buffer | null {
  const out = new Output(source)
  const riffEnd = 8 + source.readUInt32LE(4)
  if (riffEnd > source.length) return null
  out.copy(0, WEBP_HEADER_LENGTH)
  let offset = WEBP_HEADER_LENGTH
  let flagsAt: number | undefined
  let hasPixels = false

  while (offset + 8 <= riffEnd) {
    const type = source.toString('latin1', offset, offset + 4)
    const end = offset + 8 + source.readUInt32LE(offset + 4)
    if (end > riffEnd) return null
    if (type === 'VP8X' && end - offset !== 8 + VP8X_DATA_LENGTH) return null
    if (WEBP_KEPT.has(type)) {
      if (type === 'VP8X') flagsAt = out.size + 8
      if (WEBP_PIXELS.has(type)) hasPixels = true
      out.copy(offset, end)
      out.padToEven()
    }
    offset = end + (end % 2)
  }
  if (!hasPixels) return null
  return out.finish((result) => {
    result.writeUInt32LE(result.length - 8, 4)
    if (flagsAt !== undefined) {
      result.writeUInt8(result.readUInt8(flagsAt) & ~WEBP_METADATA_FLAGS, flagsAt)
    }
  })
}

const STRIPPERS = {
  'image/jpeg': stripJpeg,
  'image/png': stripPng,
  'image/webp': stripWebp,
} as const satisfies Record<ImageType, (source: Buffer) => Buffer | null>

/** 부가 정보를 지운 새 파일. `type` 은 `detectImageType` 이 판정한 값이어야 한다. 구조가 깨진 파일이면 null */
export function stripMetadata(bytes: Uint8Array, type: ImageType): Uint8Array | null {
  return STRIPPERS[type](Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
}
