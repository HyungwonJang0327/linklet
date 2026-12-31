import { describe, expect, expectTypeOf, it } from 'vitest'
import * as z from 'zod/mini'

import {
  type ItemDto,
  itemDtoSchema,
  type WishlistDetailDto,
  wishlistDetailDtoSchema,
  type WishlistSummaryDto,
  wishlistSummaryDtoSchema,
} from './dto'

// decisions/wishlist.md W11·W14·W15 — 응답 모양. 문서(OpenAPI)·계약 테스트가 이 스키마를 쓴다

const AT = new Date('2026-12-31T00:00:00.000Z').toISOString()

const item: ItemDto = {
  id: '019b0000-0000-7000-8000-000000000001',
  title: '머그컵',
  description: null,
  productUrl: 'https://shop.example.com/p/1',
  imageUrl: null,
  siteName: null,
  price: null,
  currency: null,
  isReceived: false,
  createdAt: AT,
  updatedAt: AT,
}

const summary: WishlistSummaryDto = {
  id: '019b0000-0000-7000-8000-000000000002',
  title: '생일',
  category: null,
  isPublic: true,
  shareId: 'V1StGXR8_Z5j',
  itemCount: 0,
  updatedAt: AT,
}

const detail: WishlistDetailDto = {
  id: summary.id,
  title: '생일',
  description: null,
  category: 'birthday',
  isPublic: true,
  shareId: 'V1StGXR8_Z5j',
  createdAt: AT,
  updatedAt: AT,
  items: [item],
}

const passes = (schema: z.ZodMiniType, value: unknown) => z.safeParse(schema, value).success

describe('ItemDto', () => {
  it('키 구성(타입) — position·wishlistId 는 없다', () => {
    expectTypeOf<ItemDto>().toEqualTypeOf<{
      id: string
      title: string
      description: string | null
      productUrl: string
      imageUrl: string | null
      siteName: string | null
      price: string | null
      currency: string | null
      isReceived: boolean
      createdAt: string
      updatedAt: string
    }>()
  })

  it.each([
    ['선택 값 전부 null', item],
    ['가격·통화', { ...item, price: '1299.5', currency: 'USD' }],
    ['통화를 모르는 가격', { ...item, price: '59000' }],
  ])('%s → 통과', (_name, dto) => {
    expect(passes(itemDtoSchema, dto)).toBe(true)
  })

  it.each([
    ['undefined 로 생략', { ...item, imageUrl: undefined }],
    ['숫자 가격', { ...item, price: 59000 }],
    ['Date 객체', { ...item, createdAt: new Date(AT) }],
    ['UTC 가 아닌 시각', { ...item, createdAt: '2026-12-31T09:00:00+09:00' }],
  ])('%s → 거절', (_name, dto) => {
    expect(passes(itemDtoSchema, dto)).toBe(false)
  })
})

describe('WishlistSummaryDto', () => {
  it('키 구성(타입) — 아이템·설명은 없고 개수만', () => {
    expectTypeOf<WishlistSummaryDto>().toEqualTypeOf<{
      id: string
      title: string
      category: 'birthday' | 'occasion' | 'someday' | null
      isPublic: boolean
      shareId: string
      itemCount: number
      updatedAt: string
    }>()
    expect(passes(wishlistSummaryDtoSchema, summary)).toBe(true)
  })

  it.each([
    ['음수 개수', { ...summary, itemCount: -1 }],
    ['대문자 카테고리', { ...summary, category: 'BIRTHDAY' }],
  ])('%s → 거절', (_name, dto) => {
    expect(passes(wishlistSummaryDtoSchema, dto)).toBe(false)
  })
})

describe('WishlistDetailDto', () => {
  it('키 구성(타입) — 사용자 정보는 없다', () => {
    expectTypeOf<WishlistDetailDto>().toEqualTypeOf<{
      id: string
      title: string
      description: string | null
      category: 'birthday' | 'occasion' | 'someday' | null
      isPublic: boolean
      shareId: string
      createdAt: string
      updatedAt: string
      items: ItemDto[]
    }>()
    expect(passes(wishlistDetailDtoSchema, detail)).toBe(true)
  })

  it('아이템이 없으면 빈 배열 — null 은 거절', () => {
    expect(passes(wishlistDetailDtoSchema, { ...detail, items: [] })).toBe(true)
    expect(passes(wishlistDetailDtoSchema, { ...detail, items: null })).toBe(false)
  })
})
