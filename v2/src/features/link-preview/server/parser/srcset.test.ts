import { describe, expect, it } from 'vitest'

import { pickLargestFromSrcset } from './srcset'

// decisions/link-preview.md P11

describe('pickLargestFromSrcset', () => {
  it('w 디스크립터 중 가장 넓은 후보', () => {
    expect(pickLargestFromSrcset('a-300.jpg 300w, a-900.jpg 900w, a-600.jpg 600w')).toBe(
      'a-900.jpg',
    )
  })

  it('x 디스크립터 중 가장 큰 후보', () => {
    expect(pickLargestFromSrcset('a.jpg 1x, a@3x.jpg 3x, a@2x.jpg 2x')).toBe('a@3x.jpg')
    expect(pickLargestFromSrcset('a.jpg 1x, a@1.5x.jpg 1.5x')).toBe('a@1.5x.jpg')
  })

  it('w 와 x 가 섞여 있으면 w 끼리만 비교한다 — 300w 가 2x 를 이기지 않고, 2x 가 300w 를 이기지도 않는다', () => {
    expect(pickLargestFromSrcset('small.jpg 300w, retina.jpg 2x, large.jpg 1200w')).toBe(
      'large.jpg',
    )
    expect(pickLargestFromSrcset('retina.jpg 2x, only.jpg 300w')).toBe('only.jpg')
  })

  it('디스크립터가 없으면 1x 로 본다', () => {
    expect(pickLargestFromSrcset('plain.jpg')).toBe('plain.jpg')
    expect(pickLargestFromSrcset('plain.jpg, retina.jpg 2x')).toBe('retina.jpg')
    expect(pickLargestFromSrcset('plain.jpg, same.jpg 1x')).toBe('plain.jpg')
  })

  it('같은 값이면 먼저 나온 후보', () => {
    expect(pickLargestFromSrcset('first.jpg 600w, second.jpg 600w')).toBe('first.jpg')
  })

  it('URL 안의 쉼표는 URL 의 일부다', () => {
    expect(
      pickLargestFromSrcset(
        'https://img.example.com/w_300,h_200/a.jpg 300w, https://img.example.com/w_900,h_600/a.jpg 900w',
      ),
    ).toBe('https://img.example.com/w_900,h_600/a.jpg')
  })

  it('줄바꿈·여러 공백·끝 쉼표를 견딘다', () => {
    expect(pickLargestFromSrcset('\n  a-300.jpg   300w,\n  a-900.jpg\t900w ,\n')).toBe('a-900.jpg')
    expect(pickLargestFromSrcset('a.jpg, b.jpg 2x,')).toBe('b.jpg')
  })

  it('상대·프로토콜 상대 URL 은 적힌 그대로 돌려준다', () => {
    expect(pickLargestFromSrcset('images/s.jpg 300w, //cdn.example.com/l.jpg 900w')).toBe(
      '//cdn.example.com/l.jpg',
    )
  })

  it('읽을 수 없는 디스크립터의 후보는 버린다', () => {
    expect(pickLargestFromSrcset('bad.jpg 100h, ok.jpg 300w')).toBe('ok.jpg')
    expect(pickLargestFromSrcset('bad.jpg huge, ok.jpg 2x')).toBe('ok.jpg')
    expect(pickLargestFromSrcset('bad.jpg -2x')).toBeUndefined()
    expect(pickLargestFromSrcset('bad.jpg 300w 2x')).toBeUndefined()
  })

  it.each([undefined, '', '   ', ',', ' , , '])('후보가 없으면 undefined — %j', (srcset) => {
    expect(pickLargestFromSrcset(srcset)).toBeUndefined()
  })
})
