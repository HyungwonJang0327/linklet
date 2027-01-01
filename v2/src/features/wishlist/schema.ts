import * as z from 'zod/mini'

import { maxCodePoints, noNullChar, storedHttpUrl, stripInvisible } from '@/shared/lib/validation'

import { MAX_ITEMS_PER_WISHLIST } from './limits'

// 위시리스트·아이템 요청 모양 — 클라이언트 폼과 서버(Route Handler·서비스)가 이 파일 하나를 같이 쓴다.
// server-only 를 붙이지 않는다. 결정: decisions/wishlist.md W1~W6·W21·W22.

/** 위시리스트 텍스트 길이 상한(코드 포인트, W1·W3) */
export const WISHLIST_TEXT_MAX = {
  title: 30,
  description: 500,
} as const

/** 아이템 텍스트 길이 상한(코드 포인트, W3). 링크 미리보기가 자르는 길이와 같아 미리보기 값을 그대로 저장할 수 있다 */
export const ITEM_TEXT_MAX = {
  title: 200,
  description: 1000,
  siteName: 100,
} as const

// JSON Schema 로 표현되지 않는 규칙(코드 포인트 길이·http(s) 만)은 설명으로 명세서에 남긴다(decisions/api-spec.md)

/** 필수 텍스트 — 보이지 않는 문자(W26)와 앞뒤 공백을 지운 뒤 1자 이상 */
const requiredText = (max: number) =>
  z
    .string()
    .check(
      stripInvisible,
      z.trim(),
      z.minLength(1),
      maxCodePoints(max),
      noNullChar,
      z.meta({ description: `1~${max}자(코드 포인트), 보이지 않는 문자와 앞뒤 공백 제거` }),
    )

/** 비울 수 있는 텍스트 — 보이지 않는 문자(W26)와 앞뒤 공백을 지우고, 빈 문자열은 `null` 로 저장한다 */
const nullableText = (max: number) =>
  z.nullable(
    z.pipe(
      z.string().check(
        stripInvisible,
        z.trim(),
        maxCodePoints(max),
        noNullChar,
        z.meta({
          description: `최대 ${max}자(코드 포인트), 보이지 않는 문자와 앞뒤 공백 제거. 빈 문자열은 null 로 저장`,
        }),
      ),
      z.transform((text: string) => (text === '' ? null : text)),
    ),
  )

/** 저장하는 링크 — 표준 형태로 바뀐다(W4) */
const linkUrl = storedHttpUrl.check(
  z.meta({ description: 'http(s) 만, 최대 2048 자(표준 형태로 바꾼 뒤에도). 표준 형태로 저장' }),
)

/** 천 단위 구분자가 없는 10진 문자열 — `Decimal(14,2)` 에 들어가는 범위(정수부 12자리·소수 2자리) */
const price = z.nullable(
  z
    .string()
    .check(
      z.regex(/^\d{1,12}(?:\.\d{1,2})?$/),
      z.meta({ description: '천 단위 구분자가 없는 10진 문자열', examples: ['59000', '1299.50'] }),
    ),
)

/** ISO 4217 형식(대문자 3자). 가격은 있는데 통화를 모르면 `null` */
const currency = z.nullable(
  z
    .string()
    .check(z.regex(/^[A-Z]{3}$/), z.meta({ description: 'ISO 4217 — 가격이 없으면 보낼 수 없다' })),
)

/** 수정 본문에 바꿀 필드가 하나라도 있는지(W22) */
const hasAnyField = (input: object) => Object.values(input).some((value) => value !== undefined)

/** 생략하면 `null` */
const nullByDefault = <T extends z.ZodMiniType>(schema: z.ZodMiniNullable<T>) =>
  z._default(schema, null)

/**
 * 아이템 추가 — `POST /api/wishlists/{id}/items` 본문이자 위시리스트 생성의 첫 아이템(W5).
 * `imageUrl` 의 내부 주소 검사(`checkUrlRules`)는 server-only 라 여기 없다 — 서비스가 저장 전에 한다(W3).
 */
export const createItemInputSchema = z
  .object({
    title: requiredText(ITEM_TEXT_MAX.title),
    description: nullByDefault(nullableText(ITEM_TEXT_MAX.description)),
    productUrl: linkUrl,
    imageUrl: nullByDefault(z.nullable(linkUrl)),
    siteName: nullByDefault(nullableText(ITEM_TEXT_MAX.siteName)),
    price: nullByDefault(price),
    currency: nullByDefault(currency),
  })
  .check(
    // 가격 없이 통화만 있는 값은 의미가 없다(data-model D5)
    z.refine((item) => item.price !== null || item.currency === null, { path: ['currency'] }),
  )

/** 검증 뒤의 값 — 생략한 필드가 `null` 로 채워져 있다 */
export type CreateItemInput = z.infer<typeof createItemInputSchema>

/**
 * 아이템 수정 — `PATCH /api/items/{id}` 본문(받음 표시 포함). 보낸 필드만 바꾸고, `null` 은 비우기다. 바꿀 필드가 없으면 거부한다(W22).
 * 여기서는 본문 안의 모순(가격을 비우면서 통화를 보냄)만 거른다. 저장된 가격과 맞춰 보는 것은 저장소가 한다(W23).
 */
export const updateItemInputSchema = z
  .object({
    title: z.optional(requiredText(ITEM_TEXT_MAX.title)),
    description: z.optional(nullableText(ITEM_TEXT_MAX.description)),
    productUrl: z.optional(linkUrl),
    imageUrl: z.optional(z.nullable(linkUrl)),
    siteName: z.optional(nullableText(ITEM_TEXT_MAX.siteName)),
    price: z.optional(price),
    currency: z.optional(currency),
    isReceived: z.optional(z.boolean()),
  })
  .check(
    z.refine(hasAnyField),
    z.refine((item) => item.price !== null || typeof item.currency !== 'string', {
      path: ['currency'],
    }),
  )

export type UpdateItemInput = z.infer<typeof updateItemInputSchema>

/**
 * 아이템 id 목록 — 1~100개, 중복 없음(W16·W17). UUID 는 대소문자를 가리지 않으므로 소문자로 맞춘 뒤 중복을 본다.
 */
const itemIds = z.array(z.guid().check(z.toLowerCase())).check(
  z.minLength(1),
  z.maxLength(MAX_ITEMS_PER_WISHLIST),
  z.refine((ids) => new Set(ids).size === ids.length),
  z.meta({ description: '아이템 id(UUID) 목록, 중복 불가' }),
)

/** 아이템 일괄 삭제 — `POST /api/wishlists/{id}/item-deletions` 본문(W16) */
export const deleteItemsInputSchema = z.object({ itemIds })

export type DeleteItemsInput = z.infer<typeof deleteItemsInputSchema>

/** 아이템 순서 변경 — `PUT /api/wishlists/{id}/items/order` 본문(W17). 배열 순서가 새 순서다 */
export const reorderItemsInputSchema = z.object({ itemIds })

export type ReorderItemsInput = z.infer<typeof reorderItemsInputSchema>

/**
 * 위시리스트 생성 — `POST /api/wishlists` 본문(W5·W6). 첫 아이템은 0개 또는 1개다.
 * 설명·카테고리·공개 여부는 생성 때 받지 않는다 — 상세의 `PATCH` 로 바꾼다.
 */
export const createWishlistInputSchema = z.object({
  title: requiredText(WISHLIST_TEXT_MAX.title),
  item: z.optional(createItemInputSchema),
})

export type CreateWishlistInput = z.infer<typeof createWishlistInputSchema>

/** 계기 카테고리(decisions/category.md) — Prisma enum `WishlistCategory` 와 같은 목록인지 테스트가 확인한다 */
export const WISHLIST_CATEGORIES = ['birthday', 'occasion', 'someday'] as const

/** 위시리스트 수정 — `PATCH /api/wishlists/{id}` 본문. 보낸 필드만 바꾸고, `null` 은 비우기다. 바꿀 필드가 없으면 거부한다(W22) */
export const updateWishlistInputSchema = z
  .object({
    title: z.optional(requiredText(WISHLIST_TEXT_MAX.title)),
    description: z.optional(nullableText(WISHLIST_TEXT_MAX.description)),
    category: z.optional(z.nullable(z.enum(WISHLIST_CATEGORIES))),
    isPublic: z.optional(z.boolean()),
  })
  .check(z.refine(hasAnyField))

export type UpdateWishlistInput = z.infer<typeof updateWishlistInputSchema>
