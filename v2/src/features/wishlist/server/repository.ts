import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { db } from '@/server/db'

import type {
  CreateItemInput,
  CreateWishlistInput,
  UpdateItemInput,
  UpdateWishlistInput,
} from '../schema'

// 위시리스트 저장소 — FEATURES F13~F17·F19·F21·F39, decisions/wishlist.md. DB 접근만 하고 권한은 판정하지 않는다(서비스가 한다 — architecture A3).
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
export type ItemRow = Prisma.WishlistItemGetPayload<{ select: typeof ITEM_SELECT }>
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

/**
 * 위시리스트를 만든다. 이미 `max` 개면 만들지 않고 null(서비스가 `LIMIT_REACHED` 로 바꾼다).
 * 사용자 행을 잠근 뒤 센다(W9) — 같은 사용자의 동시 생성은 줄을 서서 상한을 넘지 못하고, 다른 사용자는 기다리지 않는다.
 * 첫 아이템(W5)은 같은 트랜잭션이라 실패하면 위시리스트도 남지 않는다.
 */
export function createWishlistWithinLimit(
  userId: string,
  { title, item }: CreateWishlistInput,
  max: number,
): Promise<WishlistDetailRow | null> {
  return db.$transaction(async (tx) => {
    // 잠금을 얻은 다음 문장에서 세야 먼저 커밋된 생성이 보인다(READ COMMITTED 는 문장마다 새 스냅숏)
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId}::uuid FOR UPDATE`
    if ((await tx.wishlist.count({ where: { userId } })) >= max) return null
    return tx.wishlist.create({
      data: { userId, title, ...(item !== undefined && { items: { create: item } }) },
      select: DETAIL_SELECT,
    })
  })
}

/**
 * 보낸 필드만 바꾸고 바뀐 상세를 돌려준다. 그 사이 지워졌으면 null.
 * 없는 행에 `update` 를 쓰면 예외(P2025)가 되어 예상된 실패가 섞이므로 `updateMany` 로 개수를 본다.
 */
export async function updateWishlist(
  id: string,
  input: UpdateWishlistInput,
): Promise<WishlistDetailRow | null> {
  const { count } = await db.wishlist.updateMany({ where: { id }, data: input })
  return count === 0 ? null : findWishlistDetail(id)
}

/** 위시리스트와 아이템(FK cascade)을 지운다. 이미 없으면 false */
export async function deleteWishlist(id: string): Promise<boolean> {
  const { count } = await db.wishlist.deleteMany({ where: { id } })
  return count > 0
}

/**
 * 위시리스트 행을 잠근다. 없으면 false. 아이템을 바꾸는 트랜잭션은 **전부 이것부터** 부른다 —
 * 같은 위시리스트의 변경이 줄을 서고, 잠그는 순서(위시리스트 → 아이템)가 같아 교착이 생기지 않는다
 */
async function lockWishlist(tx: Prisma.TransactionClient, id: string): Promise<boolean> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "wishlists" WHERE "id" = ${id}::uuid FOR UPDATE
  `
  return locked.length > 0
}

/** 아이템 변경도 위시리스트의 수정 시각을 올린다(W13) — 목록 맨 위로 */
async function touchWishlist(tx: Prisma.TransactionClient, id: string): Promise<void> {
  await tx.wishlist.update({ where: { id }, data: { updatedAt: new Date() } })
}

export type CreateItemResult =
  | { readonly ok: true; readonly item: ItemRow }
  | { readonly ok: false; readonly reason: 'not_found' | 'limit' }

/**
 * 아이템을 맨 앞에 추가한다(W18). 이미 `max` 개면 `limit`, 위시리스트가 그 사이 지워졌으면 `not_found`.
 * 위시리스트 행을 잠근 뒤 개수와 가장 앞 자리를 읽는다(W9) — 동시 추가는 줄을 서서 상한을 넘거나 같은 자리를 쓰지 못한다.
 */
export function createItemWithinLimit(
  wishlistId: string,
  input: CreateItemInput,
  max: number,
): Promise<CreateItemResult> {
  return db.$transaction(async (tx): Promise<CreateItemResult> => {
    if (!(await lockWishlist(tx, wishlistId))) return { ok: false, reason: 'not_found' }

    const { _count, _min } = await tx.wishlistItem.aggregate({
      where: { wishlistId },
      _count: true,
      _min: { position: true },
    })
    if (_count >= max) return { ok: false, reason: 'limit' }

    const item = await tx.wishlistItem.create({
      data: { ...input, wishlistId, position: (_min.position ?? 1) - 1 },
      select: ITEM_SELECT,
    })
    await touchWishlist(tx, wishlistId)
    return { ok: true, item }
  })
}

export type ItemOwnership = {
  readonly wishlistId: string
  readonly userId: string
  readonly isPublic: boolean
}

/** 아이템의 권한은 위시리스트의 소유자·공개 여부로 판정한다(AUDIT M1 — 아이템 id 만으로 남의 것을 바꾸던 문제). 없으면 null */
export async function findItemOwnership(id: string): Promise<ItemOwnership | null> {
  const row = await db.wishlistItem.findUnique({
    where: { id },
    select: { wishlistId: true, wishlist: { select: { userId: true, isPublic: true } } },
  })
  return row === null ? null : { wishlistId: row.wishlistId, ...row.wishlist }
}

export type UpdateItemResult =
  | { readonly ok: true; readonly item: ItemRow }
  | { readonly ok: false; readonly reason: 'not_found' | 'currency_without_price' }

/**
 * 보낸 필드만 바꾼다. 가격을 비우면 통화도 비우고, 가격이 없는 아이템에 통화만 보내면 거절한다(W23).
 * 저장된 가격은 잠근 뒤에 읽는다 — 동시에 가격을 비우는 요청과 겹쳐 통화만 남지 않게.
 */
export function updateItem(
  id: string,
  wishlistId: string,
  input: UpdateItemInput,
): Promise<UpdateItemResult> {
  return db.$transaction(async (tx): Promise<UpdateItemResult> => {
    const locked = await lockWishlist(tx, wishlistId)
    const current = locked
      ? await tx.wishlistItem.findUnique({ where: { id }, select: { price: true } })
      : null
    if (current === null) return { ok: false, reason: 'not_found' }
    if (typeof input.currency === 'string' && input.price === undefined && current.price === null) {
      return { ok: false, reason: 'currency_without_price' }
    }

    const item = await tx.wishlistItem.update({
      where: { id },
      data: input.price === null ? { ...input, currency: null } : input,
      select: ITEM_SELECT,
    })
    await touchWishlist(tx, wishlistId)
    return { ok: true, item }
  })
}

/** 아이템 하나를 지운다. 이미 없으면 false */
export function deleteItem(id: string, wishlistId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    if (!(await lockWishlist(tx, wishlistId))) return false
    const { count } = await tx.wishlistItem.deleteMany({ where: { id, wishlistId } })
    if (count === 0) return false
    await touchWishlist(tx, wishlistId)
    return true
  })
}
