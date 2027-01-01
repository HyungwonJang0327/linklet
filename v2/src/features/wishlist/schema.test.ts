import { describe, expect, it } from 'vitest'
import * as z from 'zod/mini'

import { WishlistCategory } from '@/generated/prisma/enums'
import { HTTP_URL_MAX, toFieldErrors } from '@/shared/lib/validation'

import { MAX_ITEMS_PER_WISHLIST } from './limits'
import {
  createItemInputSchema,
  createWishlistInputSchema,
  deleteItemsInputSchema,
  ITEM_TEXT_MAX,
  reorderItemsInputSchema,
  updateItemInputSchema,
  updateWishlistInputSchema,
  WISHLIST_CATEGORIES,
  WISHLIST_TEXT_MAX,
} from './schema'

// decisions/wishlist.md W1~W6·W21~W23 — 입력 경계값

const errorsOf = (schema: z.ZodMiniType, body: unknown) => {
  const result = z.safeParse(schema, body)
  if (result.success) throw new Error('expected failure')
  return toFieldErrors(result.error.issues)
}

const ITEM = { title: '머그컵', productUrl: 'https://shop.example.com/p/1' }

describe('createItemInputSchema', () => {
  const parse = (over: object) => z.parse(createItemInputSchema, { ...ITEM, ...over })
  const errors = (over: object) => errorsOf(createItemInputSchema, { ...ITEM, ...over })

  it('제목·링크만 있으면 나머지는 null 로 채운다', () => {
    expect(parse({})).toEqual({
      title: '머그컵',
      description: null,
      productUrl: 'https://shop.example.com/p/1',
      imageUrl: null,
      siteName: null,
      price: null,
      currency: null,
    })
  })

  it('모든 필드를 받고, 모르는 키(소유자·위치 등)는 버린다', () => {
    const full = {
      title: '머그컵',
      description: '파란색',
      productUrl: 'https://shop.example.com/p/1',
      imageUrl: 'https://img.example.com/1.jpg',
      siteName: '예시 상점',
      price: '1299.50',
      currency: 'USD',
    }
    expect(
      z.parse(createItemInputSchema, { ...full, wishlistId: 'x', position: -5, isReceived: true }),
    ).toEqual(full)
  })

  describe.each(['title', 'description', 'siteName'] as const)('%s 길이', (field) => {
    const max = ITEM_TEXT_MAX[field]

    it('상한까지 통과 — 이모지도 1자', () => {
      expect(parse({ [field]: '가'.repeat(max) })[field]).toBe('가'.repeat(max))
      expect(parse({ [field]: '🎁'.repeat(max) })[field]).toBe('🎁'.repeat(max))
    })

    it('한 자 넘으면 too_big', () => {
      expect(errors({ [field]: '🎁'.repeat(max + 1) })).toEqual([{ path: field, code: 'too_big' }])
    })

    it('NUL 문자가 있으면 거부(W21)', () => {
      expect(errors({ [field]: 'a\u0000b' })).toEqual([{ path: field, code: 'custom' }])
    })

    it('앞뒤 공백은 지운 뒤 센다', () => {
      expect(parse({ [field]: `  ${'가'.repeat(max)}\n` })[field]).toBe('가'.repeat(max))
    })
  })

  it.each(['', '   '])('빈 제목(%j)은 too_small', (title) => {
    expect(errors({ title })).toEqual([{ path: 'title', code: 'too_small' }])
  })

  it.each(['description', 'siteName'] as const)('%s 의 빈 문자열·공백·null 은 null', (field) => {
    for (const value of ['', '  \n', null]) expect(parse({ [field]: value })[field]).toBeNull()
  })

  it('필수 필드가 없으면 필드마다 invalid_type', () => {
    expect(errorsOf(createItemInputSchema, {})).toEqual([
      { path: 'title', code: 'invalid_type' },
      { path: 'productUrl', code: 'invalid_type' },
    ])
  })

  describe.each(['productUrl', 'imageUrl'] as const)('%s', (field) => {
    it('표준 형태로 바꾼다', () => {
      expect(parse({ [field]: ' HTTPS://Shop.Example.com/상 ' })[field]).toBe(
        'https://shop.example.com/%EC%83%81',
      )
    })

    it.each(['javascript:alert(1)', 'data:text/html,x', 'ftp://shop.example.com/a', ''])(
      '%j 거부',
      (value) => {
        expect(errors({ [field]: value })).toEqual([{ path: field, code: 'invalid_format' }])
      },
    )

    it('바꾼 뒤 길이가 상한을 넘으면 too_big', () => {
      const value = `https://shop.example.com/${'가'.repeat(HTTP_URL_MAX / 8)}`
      expect(value.length).toBeLessThan(HTTP_URL_MAX)
      expect(errors({ [field]: value })).toEqual([{ path: field, code: 'too_big' }])
    })
  })

  it('productUrl 은 null 을 받지 않는다', () => {
    expect(errors({ productUrl: null })).toEqual([{ path: 'productUrl', code: 'invalid_type' }])
  })

  it.each(['0', '59000', '1299.5', '1299.50', '999999999999.99'])('가격 %s 통과', (price) => {
    expect(parse({ price, currency: 'KRW' })).toMatchObject({ price, currency: 'KRW' })
  })

  it.each([
    ['음수', '-1'],
    ['정수부 13자리', '1000000000000'],
    ['소수 3자리', '1.234'],
    ['천 단위 쉼표', '59,000'],
    ['지수 표기', '1e5'],
    ['소수점만', '1.'],
    ['정수부 없음', '.5'],
    ['통화 기호', '₩59000'],
    ['끝 줄바꿈', '59000\n'],
    ['전각 숫자', '１２'],
    ['빈 문자열', ''],
  ])('가격 %s → invalid_format', (_name, price) => {
    expect(errors({ price })).toEqual([{ path: 'price', code: 'invalid_format' }])
  })

  it('가격은 숫자 타입으로 받지 않는다(Decimal 정밀도)', () => {
    expect(errors({ price: 59000 })).toEqual([{ path: 'price', code: 'invalid_type' }])
  })

  it.each(['krw', 'KR', 'KRWW', '원', ''])('통화 %j → invalid_format', (currency) => {
    expect(errors({ price: '1', currency })).toEqual([{ path: 'currency', code: 'invalid_format' }])
  })

  it('가격만 있고 통화를 몰라도 통과', () => {
    expect(parse({ price: '59000' })).toMatchObject({ price: '59000', currency: null })
  })

  it.each([{ currency: 'KRW' }, { price: null, currency: 'KRW' }])(
    '가격 없이 통화만 있으면 거부 — %j',
    (over) => {
      expect(errors(over)).toEqual([{ path: 'currency', code: 'custom' }])
    },
  )
})

describe('createWishlistInputSchema', () => {
  const errors = (body: unknown) => errorsOf(createWishlistInputSchema, body)

  it('제목만으로 만든다', () => {
    expect(z.parse(createWishlistInputSchema, { title: ' 생일 ' })).toEqual({ title: '생일' })
  })

  it(`제목은 1~${WISHLIST_TEXT_MAX.title}자 — 이모지도 1자`, () => {
    const atLimit = '🎂'.repeat(WISHLIST_TEXT_MAX.title)
    expect(z.parse(createWishlistInputSchema, { title: '가' })).toEqual({ title: '가' })
    expect(z.parse(createWishlistInputSchema, { title: atLimit })).toEqual({ title: atLimit })
    expect(errors({ title: `${atLimit}!` })).toEqual([{ path: 'title', code: 'too_big' }])
    expect(errors({ title: '  ' })).toEqual([{ path: 'title', code: 'too_small' }])
    expect(errors({})).toEqual([{ path: 'title', code: 'invalid_type' }])
  })

  it('첫 아이템은 아이템 추가와 같은 규칙으로 검사한다', () => {
    expect(z.parse(createWishlistInputSchema, { title: '생일', item: ITEM })).toEqual({
      title: '생일',
      item: z.parse(createItemInputSchema, ITEM),
    })
    expect(errors({ title: '생일', item: { ...ITEM, productUrl: 'ftp://x.example' } })).toEqual([
      { path: 'item.productUrl', code: 'invalid_format' },
    ])
  })

  it('첫 아이템 자리에 배열·null 은 받지 않는다', () => {
    for (const item of [[ITEM], null]) {
      expect(errors({ title: '생일', item })).toContainEqual({ path: 'item', code: 'invalid_type' })
    }
  })

  it('생성 때 받지 않는 필드(설명·카테고리·공개 여부·소유자)는 버린다', () => {
    expect(
      z.parse(createWishlistInputSchema, {
        title: '생일',
        description: 'x',
        category: 'birthday',
        isPublic: false,
        userId: 'someone-else',
      }),
    ).toEqual({ title: '생일' })
  })
})

describe('updateWishlistInputSchema', () => {
  const parse = (body: unknown) => z.parse(updateWishlistInputSchema, body)
  const errors = (body: unknown) => errorsOf(updateWishlistInputSchema, body)

  it.each([
    { title: '집들이' },
    { description: '작은 것 위주' },
    { category: 'occasion' },
    { isPublic: false },
  ])('보낸 필드만 남는다 — %j', (body) => {
    expect(parse(body)).toStrictEqual(body)
  })

  it('description·category 는 null 로 비운다. 빈 설명도 null', () => {
    expect(parse({ description: null, category: null })).toEqual({
      description: null,
      category: null,
    })
    expect(parse({ description: '  ' })).toEqual({ description: null })
  })

  it(`설명은 ${WISHLIST_TEXT_MAX.description}자까지`, () => {
    const atLimit = '🎁'.repeat(WISHLIST_TEXT_MAX.description)
    expect(parse({ description: atLimit })).toEqual({ description: atLimit })
    expect(errors({ description: `${atLimit}!` })).toEqual([
      { path: 'description', code: 'too_big' },
    ])
  })

  it.each([
    ['빈 제목', { title: ' ' }, { path: 'title', code: 'too_small' }],
    ['31자 제목', { title: '가'.repeat(31) }, { path: 'title', code: 'too_big' }],
    ['NUL 문자 제목', { title: 'a\u0000b' }, { path: 'title', code: 'custom' }],
    ['NUL 문자 설명', { description: '\u0000' }, { path: 'description', code: 'custom' }],
    ['제목 null', { title: null }, { path: 'title', code: 'invalid_type' }],
    ['없는 카테고리', { category: 'GENERAL' }, { path: 'category', code: 'invalid_value' }],
    ['대문자 카테고리', { category: 'BIRTHDAY' }, { path: 'category', code: 'invalid_value' }],
    ['문자열 공개 여부', { isPublic: 'false' }, { path: 'isPublic', code: 'invalid_type' }],
  ])('%s 거부', (_name, body, expected) => {
    expect(errors(body)).toEqual([expected])
  })

  it.each([{}, { titel: '오타' }, { shareId: 'x' }, { title: undefined }])(
    '바꿀 필드가 없으면 거부(W22) — %j',
    (body) => {
      expect(errors(body)).toEqual([{ path: '', code: 'custom' }])
    },
  )

  it('바꿀 수 없는 필드(공유 ID·소유자)는 버린다', () => {
    expect(parse({ title: '집들이', shareId: 'x', userId: 'someone-else' })).toEqual({
      title: '집들이',
    })
  })

  it('카테고리 목록은 Prisma enum 과 같다', () => {
    expect([...WISHLIST_CATEGORIES].sort()).toEqual(Object.values(WishlistCategory).sort())
  })
})

describe('updateItemInputSchema', () => {
  const parse = (body: unknown) => z.parse(updateItemInputSchema, body)
  const errors = (body: unknown) => errorsOf(updateItemInputSchema, body)

  it.each([
    { title: '접시' },
    { isReceived: true },
    { price: '59000' },
    { price: null },
    { currency: 'KRW' },
    { price: null, currency: null },
    { description: null, imageUrl: null, siteName: null },
  ])('보낸 필드만 남는다 — 생략한 필드를 null 로 채우지 않는다 %j', (body) => {
    expect(parse(body)).toStrictEqual(body)
  })

  it('추가와 같은 규칙으로 정리한다', () => {
    expect(
      parse({ title: ' 접시 ', description: ' ', productUrl: 'https://Shop.example.com/상' }),
    ).toEqual({
      title: '접시',
      description: null,
      productUrl: 'https://shop.example.com/%EC%83%81',
    })
  })

  it.each([
    ['바꿀 필드 없음', {}, { path: '', code: 'custom' }],
    ['바꿀 수 없는 필드만', { position: 1, wishlistId: 'x' }, { path: '', code: 'custom' }],
    ['빈 제목', { title: ' ' }, { path: 'title', code: 'too_small' }],
    ['상품 링크 비우기', { productUrl: null }, { path: 'productUrl', code: 'invalid_type' }],
    [
      'http(s) 아님',
      { productUrl: 'ftp://a.example' },
      { path: 'productUrl', code: 'invalid_format' },
    ],
    ['NUL 문자', { siteName: 'a\u0000' }, { path: 'siteName', code: 'custom' }],
    ['가격을 비우며 통화', { price: null, currency: 'KRW' }, { path: 'currency', code: 'custom' }],
    ['문자열 받음 표시', { isReceived: 'true' }, { path: 'isReceived', code: 'invalid_type' }],
  ])('%s 거부', (_name, body, expected) => {
    expect(errors(body)).toEqual([expected])
  })
})

describe.each([
  ['deleteItemsInputSchema', deleteItemsInputSchema],
  ['reorderItemsInputSchema', reorderItemsInputSchema],
])('%s', (_schemaName, schema) => {
  const uuid = (n: number) => `019b0000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`
  const ids = (count: number) => Array.from({ length: count }, (_, index) => uuid(index))

  it.each([1, MAX_ITEMS_PER_WISHLIST])('%d개 통과', (count) => {
    const body = { itemIds: ids(count) }
    expect(z.parse(schema, body)).toEqual(body)
  })

  it('소문자로 맞춘다', () => {
    expect(z.parse(schema, { itemIds: [uuid(10).toUpperCase()] })).toEqual({
      itemIds: [uuid(10)],
    })
  })

  it.each([
    ['빈 배열', [], { path: 'itemIds', code: 'too_small' }],
    ['상한 초과', ids(MAX_ITEMS_PER_WISHLIST + 1), { path: 'itemIds', code: 'too_big' }],
    ['중복', [uuid(1), uuid(1)], { path: 'itemIds', code: 'custom' }],
    [
      '대소문자만 다른 중복',
      [uuid(10), uuid(10).toUpperCase()],
      { path: 'itemIds', code: 'custom' },
    ],
    ['UUID 아님', [uuid(1), 'x'], { path: 'itemIds.1', code: 'invalid_format' }],
    ['배열 아님', uuid(1), { path: 'itemIds', code: 'invalid_type' }],
    ['없음', undefined, { path: 'itemIds', code: 'invalid_type' }],
  ])('%s 거부', (_name, itemIds, expected) => {
    expect(errorsOf(schema, { itemIds })).toEqual([expected])
  })
})

// W26 — 지운 뒤에 길이·필수를 본다
describe('보이지 않는 문자', () => {
  const URL_FIELD = { productUrl: 'https://shop.example.com/' }

  it('모든 텍스트 필드에서 지우고 줄바꿈은 남긴다', () => {
    expect(
      z.parse(createItemInputSchema, {
        ...URL_FIELD,
        title: '\u202E컵\u200B ',
        description: '첫 줄\n둘째\u0001 줄\u0085셋째',
        siteName: '\u3164',
      }),
    ).toMatchObject({ title: '컵', description: '첫 줄\n둘째 줄\n셋째', siteName: null })
    expect(
      z.parse(updateWishlistInputSchema, { title: '생\u2060일', description: '\u200B' }),
    ).toEqual({ title: '생일', description: null })
  })

  it.each(['\u200B', '\u3164 \u202E', '\u0085'])('제목이 %j 뿐이면 빈 제목', (title) => {
    expect(errorsOf(createWishlistInputSchema, { title })).toEqual([
      { path: 'title', code: 'too_small' },
    ])
  })

  it('길이는 지운 뒤에 센다', () => {
    const title = '가'.repeat(WISHLIST_TEXT_MAX.title)
    expect(z.parse(createWishlistInputSchema, { title: `\u200B${title}\u200B` })).toEqual({ title })
  })

  it('NUL 이 섞이면 지우지 않고 거부한다(W21)', () => {
    expect(errorsOf(createWishlistInputSchema, { title: '\u200B컵\u0000' })).toEqual([
      { path: 'title', code: 'custom' },
    ])
  })
})
