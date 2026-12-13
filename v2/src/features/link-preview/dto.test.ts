import { describe, expect, expectTypeOf, it } from 'vitest'
import * as z from 'zod/mini'

import { type LinkPreviewDto, linkPreviewDtoSchema } from './dto'

// decisions/api-spec.md D2 — 응답 DTO 의 타입과 스키마. 문서·계약 테스트가 이 스키마를 쓴다

const empty: LinkPreviewDto = {
  url: 'https://shop.example.com/p/1',
  title: null,
  description: null,
  imageUrl: null,
  siteName: null,
  price: null,
  currency: null,
}

const full: LinkPreviewDto = {
  url: 'https://shop.example.com/p/1',
  title: '상품',
  description: '설명',
  imageUrl: 'https://cdn.example.com/a.jpg',
  siteName: 'Shop',
  price: '1299.50',
  currency: 'KRW',
}

describe('LinkPreviewDto', () => {
  it('키 일곱 개가 전부 있어야 한다 — 값이 없으면 null (타입)', () => {
    expectTypeOf<LinkPreviewDto>().toEqualTypeOf<{
      url: string
      title: string | null
      description: string | null
      imageUrl: string | null
      siteName: string | null
      price: string | null
      currency: string | null
    }>()
    expect(Object.keys(empty)).toHaveLength(7)
  })

  it.each([
    ['전부 null', empty],
    ['전부 채움', full],
    ['정수 가격', { ...full, price: '59000' }],
  ])('%s → 통과', (_label, dto) => {
    expect(z.safeParse(linkPreviewDtoSchema, dto).success).toBe(true)
  })

  it.each([
    ['키 생략', { url: empty.url }],
    ['undefined', { ...empty, title: undefined }],
    ['가격이 숫자', { ...full, price: 1299.5 }],
    ['가격에 구분자', { ...full, price: '1,299' }],
    ['소수 세 자리', { ...full, price: '1.299' }],
    ['통화 소문자', { ...full, currency: 'krw' }],
  ])('%s → 거절', (_label, dto) => {
    expect(z.safeParse(linkPreviewDtoSchema, dto).success).toBe(false)
  })
})
