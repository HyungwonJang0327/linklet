import { describe, expect, it } from 'vitest'

import type { ImageType } from '../image-type'
import { stripMetadata } from './strip-metadata'

// 부가 정보 제거 — decisions/image-upload.md I18. 지워야 할 곳마다 SECRET 을 심고, 결과가 "처음부터 없던 파일"과 바이트까지 같은지 본다.

const SECRET = 'GPS 37.5665,126.9780'

const text = (value: string) => Buffer.from(value, 'latin1')
const u16be = (value: number) => Buffer.from([value >> 8, value & 0xff])
const u32 = (value: number, endian: 'BE' | 'LE') => {
  const buffer = Buffer.alloc(4)
  buffer[`writeUInt32${endian}`](value)
  return buffer
}

const jpegSegment = (marker: number, data: Buffer) =>
  Buffer.concat([Buffer.from([0xff, marker]), u16be(data.length + 2), data])
/** 화소 데이터 — 안에 0xFF00 과 재시작 표시(0xFFD0)가 있다 */
const SCAN = Buffer.concat([
  jpegSegment(0xda, Buffer.from([1, 2, 3])),
  Buffer.from([0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33]),
])
const SOI = Buffer.from([0xff, 0xd8])
const EOI = Buffer.from([0xff, 0xd9])
const JFIF = jpegSegment(0xe0, text('JFIF\0\x01\x01'))
const ICC = jpegSegment(0xe2, text('ICC_PROFILE\0profile'))
const ADOBE = jpegSegment(0xee, text('Adobe\0d'))
const TABLE = jpegSegment(0xdb, Buffer.from([9, 9]))

const pngChunk = (type: string, data = '') =>
  Buffer.concat([u32(data.length, 'BE'), text(type), text(data), text('crc!')])
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const IHDR = pngChunk('IHDR', '0123456789abc')

const webpChunk = (type: string, data: Buffer) =>
  Buffer.concat([text(type), u32(data.length, 'LE'), data, Buffer.alloc(data.length % 2)])
const webp = (...chunks: Buffer[]) => {
  const body = Buffer.concat([text('WEBP'), ...chunks])
  return Buffer.concat([text('RIFF'), u32(body.length, 'LE'), body])
}
const vp8x = (flags: number) => webpChunk('VP8X', Buffer.from([flags, 0, 0, 0, 9, 0, 0, 9, 0, 0]))
const PIXELS = webpChunk('VP8 ', text('pixel'))

const CASES: { type: ImageType; name: string; input: Buffer; expected: Buffer }[] = [
  {
    type: 'image/jpeg',
    name: 'EXIF·XMP·IPTC·설명·썸네일·보조 이미지, 화소 사이와 끝난 뒤의 데이터',
    input: Buffer.concat([
      SOI,
      JFIF,
      jpegSegment(0xe0, text(`JFXX\0${SECRET}`)),
      jpegSegment(0xe1, text(`Exif\0\0${SECRET}`)),
      jpegSegment(0xe1, text(`http://ns.adobe.com/xap/1.0/\0${SECRET}`)),
      ICC,
      jpegSegment(0xe2, text(`MPF\0${SECRET}`)),
      jpegSegment(0xed, text(`Photoshop 3.0\0${SECRET}`)),
      ADOBE,
      jpegSegment(0xfe, text(SECRET)),
      Buffer.from([0xff, 0xff]), // 채우는 바이트
      TABLE,
      SCAN,
      jpegSegment(0xe1, text(SECRET)),
      SCAN,
      EOI,
      text(SECRET),
    ]),
    expected: Buffer.concat([SOI, JFIF, ICC, ADOBE, TABLE, SCAN, SCAN, EOI]),
  },
  {
    type: 'image/png',
    name: 'EXIF·글·시각·모르는 조각과 끝난 뒤의 데이터',
    input: Buffer.concat([
      PNG_SIGNATURE,
      IHDR,
      ...['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME', 'prVt'].map((type) => pngChunk(type, SECRET)),
      pngChunk('iCCP', 'profile'),
      pngChunk('IDAT', 'pixels'),
      pngChunk('IEND'),
      text(SECRET),
    ]),
    expected: Buffer.concat([
      PNG_SIGNATURE,
      IHDR,
      pngChunk('iCCP', 'profile'),
      pngChunk('IDAT', 'pixels'),
      pngChunk('IEND'),
    ]),
  },
  {
    type: 'image/webp',
    name: 'EXIF·XMP·모르는 조각과 끝난 뒤의 데이터, "있음" 표시까지',
    input: Buffer.concat([
      webp(
        vp8x(0x3c), // 색 프로필·투명도 + EXIF·XMP
        webpChunk('ICCP', text('profile')),
        PIXELS,
        webpChunk('EXIF', text(SECRET)),
        webpChunk('XMP ', text(SECRET)),
        webpChunk('ABCD', text(SECRET)),
      ),
      text(SECRET),
    ]),
    expected: webp(vp8x(0x30), webpChunk('ICCP', text('profile')), PIXELS),
  },
]

const strip = (input: Buffer, type: ImageType) => {
  const result = stripMetadata(input, type)
  return result === null ? null : Buffer.from(result)
}

describe('stripMetadata (F20, image-upload I18)', () => {
  it.each(CASES)('$type — $name 를 지운다', ({ type, input, expected }) => {
    expect(strip(input, type)?.toString('hex')).toBe(expected.toString('hex'))
  })

  it.each(CASES)('$type — 지울 것이 없으면 그대로다', ({ type, expected }) => {
    expect(strip(expected, type)?.equals(expected)).toBe(true)
  })

  it.each(CASES)('$type — 어디서 잘려도 거부한다', ({ type, expected }) => {
    // 형식을 알아볼 수 있는 길이(WebP 12바이트)부터 — 그보다 짧으면 앞 단계에서 걸린다
    for (let length = 12; length < expected.length; length += 1) {
      expect(strip(expected.subarray(0, length), type), `${length}`).toBeNull()
    }
  })

  it('원본을 바꾸지 않고, 더 큰 버퍼의 일부를 받아도 그 범위만 읽는다', () => {
    for (const { type, input, expected } of CASES) {
      const before = Buffer.from(input)
      const padded = Buffer.concat([text('xx'), input, text(SECRET)])
      expect(strip(padded.subarray(2, 2 + input.length), type)?.equals(expected)).toBe(true)
      expect(padded.subarray(2, 2 + input.length).equals(before)).toBe(true)
    }
  })

  it.each([
    ['화소가 없는 JPEG', 'image/jpeg', Buffer.concat([SOI, JFIF, EOI])],
    [
      '길이가 0 인 JPEG 조각',
      'image/jpeg',
      Buffer.concat([SOI, Buffer.from([0xff, 0xdb, 0, 0]), SCAN, EOI]),
    ],
    ['조각이 아닌 것이 낀 JPEG', 'image/jpeg', Buffer.concat([SOI, text('x'), SCAN, EOI])],
    ['화소가 없는 PNG', 'image/png', Buffer.concat([PNG_SIGNATURE, IHDR, pngChunk('IEND')])],
    [
      'IHDR 로 시작하지 않는 PNG',
      'image/png',
      Buffer.concat([PNG_SIGNATURE, pngChunk('IDAT', 'x'), pngChunk('IEND')]),
    ],
    ['화소가 없는 WebP', 'image/webp', webp(vp8x(0))],
    ['헤더 조각이 짧은 WebP', 'image/webp', webp(webpChunk('VP8X', Buffer.alloc(0)), PIXELS)],
  ] satisfies [string, ImageType, Buffer][])('%s 는 거부한다', (_name, type, input) => {
    expect(strip(input, type)).toBeNull()
  })

  it('바이트를 아무렇게나 바꿔도 던지지 않고, 원본보다 커지지 않는다', () => {
    let seed = 1
    const random = (max: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % max
    }
    for (const { type, input } of CASES) {
      const header = type === 'image/jpeg' ? 3 : 12
      for (let round = 0; round < 3000; round += 1) {
        const mutated = Buffer.from(input)
        for (let n = 0; n <= random(4); n += 1) {
          mutated[header + random(mutated.length - header)] = random(256)
        }
        expect(strip(mutated, type)?.length ?? 0).toBeLessThanOrEqual(input.length + 1)
      }
    }
  })
})
