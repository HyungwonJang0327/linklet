import 'server-only'

import { lockUploads, releaseUnusedUploads } from '@/features/image-upload/server'
import type { Prisma } from '@/generated/prisma/client'
import { db } from '@/server/db'

import type { CreateItemInput, UpdateItemInput } from '../schema'
import type { ImageLink } from './guards'

// 아이템 저장소 — FEATURES F19·F21·F22·F39, decisions/wishlist.md. 규칙은 ./repository 와 같다(권한 판정 없음·select 명시·변환 없음).

export const ITEM_SELECT = {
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

export type ItemRow = Prisma.WishlistItemGetPayload<{ select: typeof ITEM_SELECT }>

/**
 * 위시리스트 행을 잠근다. 없으면 false. 아이템을 바꾸는 트랜잭션은 **전부 이것부터** 부른다 —
 * 같은 위시리스트의 변경이 줄을 서고, 잠그는 순서(위시리스트 → 아이템)가 같아 교착이 생기지 않는다
 */
export async function lockWishlist(tx: Prisma.TransactionClient, id: string): Promise<boolean> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "wishlists" WHERE "id" = ${id}::uuid FOR UPDATE
  `
  return locked.length > 0
}

/** 아이템들이 쓰는 업로드 id — 지우기 전에 읽어 둔다 */
export async function findLinkedUploadIds(
  tx: Prisma.TransactionClient,
  where: Prisma.WishlistItemWhereInput,
): Promise<string[]> {
  const rows = await tx.wishlistItem.findMany({
    where: { ...where, imageUploadId: { not: null } },
    select: { imageUploadId: true },
  })
  return rows.flatMap(({ imageUploadId }) => imageUploadId ?? [])
}

/** 아이템을 지우고, 쓰지 않게 된 이미지를 지우기로 표시한다. 위시리스트를 잠근 뒤 부른다. 지운 개수 */
async function deleteItemsAndReleaseImages(
  tx: Prisma.TransactionClient,
  where: Prisma.WishlistItemWhereInput,
): Promise<number> {
  const uploadIds = await findLinkedUploadIds(tx, where)
  await lockUploads(tx, uploadIds)
  const { count } = await tx.wishlistItem.deleteMany({ where })
  await releaseUnusedUploads(tx, uploadIds)
  return count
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
  input: CreateItemInput & ImageLink,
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
    await lockUploads(tx, [], input.imageUploadId)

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
  input: UpdateItemInput & ImageLink,
): Promise<UpdateItemResult> {
  return db.$transaction(async (tx): Promise<UpdateItemResult> => {
    const locked = await lockWishlist(tx, wishlistId)
    const current = locked
      ? await tx.wishlistItem.findUnique({
          where: { id, wishlistId },
          select: { price: true, imageUrl: true, imageUploadId: true },
        })
      : null
    if (current === null) return { ok: false, reason: 'not_found' }
    if (typeof input.currency === 'string' && input.price === undefined && current.price === null) {
      return { ok: false, reason: 'currency_without_price' }
    }

    // 이미지를 바꾸면 이전 파일은 쓰지 않게 된다 — 새것과 이전 것을 함께 잠근다.
    // 주소가 저장된 값과 같으면 연결을 건드리지 않는다 — 공개 주소 설정이 바뀌어 옛 주소가 외부 주소로 보여도 파일을 잃지 않게
    const keepsImage = input.imageUrl === undefined || input.imageUrl === current.imageUrl
    const imageUploadId = keepsImage ? current.imageUploadId : (input.imageUploadId ?? null)
    const replaced = keepsImage ? null : current.imageUploadId
    await lockUploads(tx, [replaced], keepsImage ? null : imageUploadId)
    const item = await tx.wishlistItem.update({
      where: { id, wishlistId },
      data: { ...input, imageUploadId, ...(input.price === null && { currency: null }) },
      select: ITEM_SELECT,
    })
    await releaseUnusedUploads(tx, [replaced])
    await touchWishlist(tx, wishlistId)
    return { ok: true, item }
  })
}

/** 아이템 하나를 지운다. 이미 없으면 false */
export function deleteItem(id: string, wishlistId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    if (!(await lockWishlist(tx, wishlistId))) return false
    if ((await deleteItemsAndReleaseImages(tx, { id, wishlistId })) === 0) return false
    await touchWishlist(tx, wishlistId)
    return true
  })
}

export type DeleteItemsResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'not_found' }
  | { readonly ok: false; readonly reason: 'mismatch'; readonly mismatchCount: number }

/**
 * 여러 개를 한 번에 지운다(W16). 하나라도 이 위시리스트의 아이템이 아니면 **아무것도 지우지 않고** 맞지 않은 개수만 돌려준다.
 * `itemIds` 는 중복이 없어야 한다(스키마가 보장) — 개수로 비교한다. 잠근 뒤에 세므로 확인과 삭제 사이에 바뀌지 않는다.
 */
export function deleteItems(
  wishlistId: string,
  itemIds: readonly string[],
): Promise<DeleteItemsResult> {
  return db.$transaction(async (tx): Promise<DeleteItemsResult> => {
    if (!(await lockWishlist(tx, wishlistId))) return { ok: false, reason: 'not_found' }

    const where = { wishlistId, id: { in: [...itemIds] } }
    const mismatchCount = itemIds.length - (await tx.wishlistItem.count({ where }))
    if (mismatchCount > 0) return { ok: false, reason: 'mismatch', mismatchCount }

    await deleteItemsAndReleaseImages(tx, where)
    await touchWishlist(tx, wishlistId)
    return { ok: true }
  })
}

export type ReorderItemsResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: 'not_found' | 'mismatch' }

/**
 * `itemIds` 순서대로 자리를 0부터 다시 매긴다(W17). 지금 아이템 전체와 정확히 같은 집합이 아니면 아무것도 바꾸지 않고 `mismatch`.
 * `itemIds` 는 중복이 없어야 한다(스키마가 보장) — 전체 개수와 맞는 개수가 둘 다 같으면 같은 집합이다.
 * 자리만 바뀌므로 아이템의 `updatedAt` 은 그대로 둔다.
 */
export function reorderItems(
  wishlistId: string,
  itemIds: readonly string[],
): Promise<ReorderItemsResult> {
  return db.$transaction(async (tx): Promise<ReorderItemsResult> => {
    if (!(await lockWishlist(tx, wishlistId))) return { ok: false, reason: 'not_found' }

    const ids = [...itemIds]
    const total = await tx.wishlistItem.count({ where: { wishlistId } })
    const matched = await tx.wishlistItem.count({ where: { wishlistId, id: { in: ids } } })
    if (total !== ids.length || matched !== ids.length) return { ok: false, reason: 'mismatch' }

    await tx.$executeRaw`
      UPDATE "wishlist_items" AS item
      SET "position" = (ordered.ordinal - 1)::int
      FROM unnest(${ids}::uuid[]) WITH ORDINALITY AS ordered(id, ordinal)
      WHERE item."id" = ordered.id AND item."wishlistId" = ${wishlistId}::uuid
    `
    await touchWishlist(tx, wishlistId)
    return { ok: true }
  })
}
