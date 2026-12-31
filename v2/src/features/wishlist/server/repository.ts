import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { db } from '@/server/db'

// 위시리스트 저장소 — FEATURES F13~F17·F39, decisions/wishlist.md. DB 접근만 하고 권한은 판정하지 않는다(서비스가 한다 — architecture A3).
// - select 를 명시한다. `user` 관계는 붙이지 않는다(CLAUDE.md 함정 3). `userId` 는 서비스의 소유자 판정용이고 DTO 로 내보내지 않는다
// - Date·Decimal 을 그대로 돌려준다. ISO 문자열·10진 문자열로 바꾸는 것은 서비스의 DTO 변환이 한다
// - id 는 UUID 형식이어야 한다. 형식이 아니면 Prisma 가 throw 하므로 호출하는 쪽이 먼저 거른다(W19)

const ITEM_SELECT = {
  id: true,
  title: true,
  description: true,
  productUrl: true,
  imageUrl: true,
  siteName: true,
  price: true,
  currency: true,
  isReceived: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.WishlistItemSelect

const DETAIL_SELECT = {
  id: true,
  userId: true,
  title: true,
  description: true,
  category: true,
  isPublic: true,
  shareId: true,
  createdAt: true,
  updatedAt: true,
  // position 이 같은 경우에도 순서가 흔들리지 않게 id 를 덧붙인다
  items: { select: ITEM_SELECT, orderBy: [{ position: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.WishlistSelect

const SUMMARY_SELECT = {
  id: true,
  title: true,
  category: true,
  isPublic: true,
  shareId: true,
  updatedAt: true,
  _count: { select: { items: true } },
} satisfies Prisma.WishlistSelect

export type WishlistDetailRow = Prisma.WishlistGetPayload<{ select: typeof DETAIL_SELECT }>
export type WishlistSummaryRow = Prisma.WishlistGetPayload<{ select: typeof SUMMARY_SELECT }>

/** 사용자의 위시리스트 전부 — 최근 수정순(W12). 상한이 20개라 페이지를 나누지 않는다 */
export function listWishlistsByOwner(userId: string): Promise<WishlistSummaryRow[]> {
  return db.wishlist.findMany({
    where: { userId },
    select: SUMMARY_SELECT,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
  })
}

/** 위시리스트 하나와 아이템 전부(순서대로, W14). 없으면 null */
export function findWishlistDetail(id: string): Promise<WishlistDetailRow | null> {
  return db.wishlist.findUnique({ where: { id }, select: DETAIL_SELECT })
}

/** 권한 판정에 필요한 값만 — 아이템을 읽지 않는다(수정·삭제 전). 없으면 null */
export function findWishlistOwnership(
  id: string,
): Promise<{ userId: string; isPublic: boolean } | null> {
  return db.wishlist.findUnique({ where: { id }, select: { userId: true, isPublic: true } })
}
