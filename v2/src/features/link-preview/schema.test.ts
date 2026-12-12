import { describe, expect, it } from 'vitest'
import * as z from 'zod/mini'

import { toFieldErrors } from '@/shared/lib/validation'

import { type LinkPreviewDto, linkPreviewInputSchema } from './schema'

const errorsOf = (body: unknown) => {
  const result = z.safeParse(linkPreviewInputSchema, body)
  if (result.success) throw new Error('expected failure')
  return toFieldErrors(result.error.issues)
}

describe('linkPreviewInputSchema', () => {
  it('url 을 받아 공백을 정리한다', () => {
    expect(z.parse(linkPreviewInputSchema, { url: ' https://shop.example.com/p/1 ' })).toEqual({
      url: 'https://shop.example.com/p/1',
    })
  })

  it('모르는 키는 버린다', () => {
    const parsed = z.parse(linkPreviewInputSchema, {
      url: 'https://shop.example.com/p/1',
      userId: 'someone-else',
    })
    expect(parsed).toEqual({ url: 'https://shop.example.com/p/1' })
  })

  it.each([
    ['url 누락', {}, [{ path: 'url', code: 'invalid_type' }]],
    ['url 이 숫자', { url: 1 }, [{ path: 'url', code: 'invalid_type' }]],
    [
      'http(s) 가 아님',
      { url: 'ftp://shop.example.com' },
      [{ path: 'url', code: 'invalid_format' }],
    ],
    ['빈 문자열', { url: '' }, [{ path: 'url', code: 'invalid_format' }]],
    ['본문이 객체가 아님', 'https://shop.example.com', [{ path: '', code: 'invalid_type' }]],
    ['본문이 null', null, [{ path: '', code: 'invalid_type' }]],
  ])('%s → details', (_name, body, expected) => {
    expect(errorsOf(body)).toEqual(expected)
  })
})

describe('LinkPreviewDto', () => {
  it('키 일곱 개가 전부 있어야 한다 — 값이 없으면 null', () => {
    // 타입 수준 확인: 키를 하나라도 빼거나 undefined 를 넣으면 typecheck 가 실패한다
    const empty: LinkPreviewDto = {
      url: 'https://shop.example.com/p/1',
      title: null,
      description: null,
      imageUrl: null,
      siteName: null,
      price: null,
      currency: null,
    }
    expect(Object.keys(empty)).toHaveLength(7)
  })
})
