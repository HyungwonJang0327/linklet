import * as z from 'zod/mini'

import { WISHLIST_CATEGORIES } from './schema'

// 위시리스트·아이템 응답 DTO — 타입은 이 스키마에서 만든다(decisions/api-spec.md D2). 모양: decisions/wishlist.md W11·W14·W15.
// 소유자 화면용이다. 사용자 정보(userId·이메일 등)는 넣지 않는다(CLAUDE.md 함정 3). 공유 페이지의 공개 DTO 는 Phase 5 에서 따로 둔다.
// 값이 없으면 키를 생략하지 않고 null, 시각은 UTC ISO 8601. server-only 를 붙이지 않는다 — 화면 코드도 타입을 import 한다.

const timestamp = z.iso.datetime()

/** 아이템 하나. 순서는 배열 순서라 `position` 을 내보내지 않는다 */
export const itemDtoSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    description: z.nullable(z.string()),
    productUrl: z.string().check(z.meta({ description: '표준 형태의 http(s) URL' })),
    imageUrl: z.nullable(z.string().check(z.meta({ description: '표준 형태의 http(s) URL' }))),
    siteName: z.nullable(z.string()),
    price: z.nullable(
      z.string().check(
        z.regex(/^\d+(?:\.\d{1,2})?$/),
        z.meta({
          description: '천 단위 구분자가 없는 10진 문자열 — 숫자 타입이 아니다(Decimal 정밀도)',
          examples: ['59000', '1299.5'],
        }),
      ),
    ),
    currency: z.nullable(
      z.string().check(
        z.regex(/^[A-Z]{3}$/),
        z.meta({
          description:
            'ISO 4217 — `"KRW"`. 가격이 있어도 null 일 수 있고, 가격이 null 이면 항상 null',
        }),
      ),
    ),
    isReceived: z.boolean(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .check(z.meta({ id: 'ItemDto' }))

export type ItemDto = z.infer<typeof itemDtoSchema>

/** 목록·상세가 같이 갖는 필드 */
const wishlistBase = {
  id: z.uuid(),
  title: z.string(),
  category: z.nullable(z.enum(WISHLIST_CATEGORIES)),
  isPublic: z.boolean(),
  shareId: z
    .string()
    .check(z.meta({ description: '공유 ID — 경로 접두사 없이 ID 만. 공유 주소는 `/w/{shareId}`' })),
  updatedAt: timestamp.check(
    z.meta({ description: '아이템 추가·수정·삭제·순서 변경에도 올라간다' }),
  ),
}

/** 내 위시리스트 목록의 한 줄(W11) — `GET /api/wishlists` */
export const wishlistSummaryDtoSchema = z
  .object({ ...wishlistBase, itemCount: z.int().check(z.minimum(0)) })
  .check(z.meta({ id: 'WishlistSummaryDto' }))

export type WishlistSummaryDto = z.infer<typeof wishlistSummaryDtoSchema>

/** 위시리스트 상세(W14) — 아이템 전부를 순서대로. 생성 응답(W7)도 이 모양이다 */
export const wishlistDetailDtoSchema = z
  .object({
    ...wishlistBase,
    description: z.nullable(z.string()),
    createdAt: timestamp,
    items: z.array(itemDtoSchema),
  })
  .check(z.meta({ id: 'WishlistDetailDto' }))

export type WishlistDetailDto = z.infer<typeof wishlistDetailDtoSchema>
