import { describe, expect, it } from 'vitest'

import { detectImageType } from './image-type'

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0))
const bytes = (...parts: number[][]) => Uint8Array.from(parts.flat())

const PNG_SIGNATURE = [0x89, ...ascii('PNG'), 0x0d, 0x0a, 0x1a, 0x0a]
const RIFF_SIZE = [0x24, 0x00, 0x00, 0x00]

describe('detectImageType — 바이트로 형식 판정 (F20, image-upload I4·I5)', () => {
  it.each([
    ['image/jpeg', bytes([0xff, 0xd8, 0xff, 0xe0], ascii('JFIF'))],
    ['image/png', bytes(PNG_SIGNATURE, [0x00])],
    ['image/webp', bytes(ascii('RIFF'), RIFF_SIZE, ascii('WEBPVP8 '))],
  ])('%s 를 알아본다', (type, input) => {
    expect(detectImageType(input)).toBe(type)
  })

  it.each([
    ['빈 파일', bytes()],
    ['SVG', bytes(ascii('<svg xmlns="http://www.w3.org/2000/svg">'))],
    ['XML 선언이 있는 SVG', bytes(ascii('<?xml version="1.0"?><svg>'))],
    ['GIF', bytes(ascii('GIF89a'))],
    ['HTML', bytes(ascii('<!doctype html><script>'))],
    ['RIFF 지만 WebP 가 아닌 WAV', bytes(ascii('RIFF'), RIFF_SIZE, ascii('WAVEfmt '))],
    ['이름 앞에서 잘린 WebP', bytes(ascii('RIFF'), RIFF_SIZE, ascii('WEB'))],
    ['앞 4바이트만 PNG', bytes(PNG_SIGNATURE.slice(0, 4), ascii('<svg>'))],
    ['앞 2바이트만 JPEG', bytes([0xff, 0xd8])],
    ['앞에 다른 내용이 붙은 JPEG', bytes(ascii(' '), [0xff, 0xd8, 0xff])],
  ])('%s 은(는) 거부한다', (_name, input) => {
    expect(detectImageType(input)).toBeNull()
  })

  it('큰 파일의 일부를 가리키는 배열도 그 배열의 시작부터 본다', () => {
    const file = bytes(ascii('xx'), [0xff, 0xd8, 0xff])
    expect(detectImageType(file.subarray(2))).toBe('image/jpeg')
    expect(detectImageType(file)).toBeNull()
  })
})
