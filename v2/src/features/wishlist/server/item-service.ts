import 'server-only'

import { requireOwner, requireOwnerOrAdmin, type Requester } from '@/features/auth'
import { purgeReleasedUploads } from '@/features/image-upload/server'
import { logger } from '@/server/logger'
import { AppError } from '@/shared/lib/api-error'

import type { ItemDto } from '../dto'
import { MAX_ITEMS_PER_WISHLIST } from '../limits'
import type {
  CreateItemInput,
  DeleteItemsInput,
  ReorderItemsInput,
  UpdateItemInput,
} from '../schema'
import { toItemDto } from './dto-mapper'
import {
  assertItemLinksAllowed,
  loadExisting,
  requireWriteAllowance,
  saveWithImageLink,
} from './guards'
import {
  createItemWithinLimit,
  deleteItem,
  deleteItems,
  findItemOwnership,
  reorderItems,
  updateItem,
} from './item-repository'
import { findWishlistOwnership } from './repository'

// 아이템 서비스 — 권한은 아이템이 속한 위시리스트 기준으로 판정한다(AUDIT M1). 쓰기는 전부 빈도 제한(W24)부터. 결정: decisions/wishlist.md, decisions/authorization.md.

/** 일괄 삭제 409 의 경고 로그 이벤트(W20) */
export const ITEM_SET_CONFLICT_EVENT = 'wishlist.item_set_conflict'

/**
 * 위시리스트 맨 앞에 아이템을 추가한다(F19). 소유자만 — 관리자도 남의 것에는 추가하지 못한다(P3).
 * 막힌 링크 → 400 · 상한(100개) 초과 → 422 `LIMIT_REACHED` · 확인과 추가 사이에 지워졌으면 404
 */
export async function addItem(
  requester: Requester,
  wishlistId: string,
  input: CreateItemInput,
): Promise<ItemDto> {
  const { userId } = await requireWriteAllowance(requester)
  requireOwner(requester, await loadExisting(requester, wishlistId, findWishlistOwnership))
  assertItemLinksAllowed(input)

  const result = await saveWithImageLink(userId, input.imageUrl, (link) =>
    createItemWithinLimit(wishlistId, { ...input, ...link }, MAX_ITEMS_PER_WISHLIST),
  )
  if (!result.ok) throw new AppError(result.reason === 'limit' ? 'LIMIT_REACHED' : 'NOT_FOUND')
  return toItemDto(result.item)
}

/**
 * 아이템의 보낸 필드만 바꾼다(F21, 받음 표시 포함). 권한은 위시리스트 기준이고 소유자만(P3·P5).
 * 막힌 링크 → 400 · 가격이 없는 아이템에 통화만 → 400(W23) · 확인과 수정 사이에 지워졌으면 404
 */
export async function editItem(
  requester: Requester,
  id: string,
  input: UpdateItemInput,
): Promise<ItemDto> {
  await requireWriteAllowance(requester)
  const ownership = await loadExisting(requester, id, findItemOwnership)
  requireOwner(requester, ownership)
  assertItemLinksAllowed(input)

  const { userId, wishlistId } = ownership
  const result = await saveWithImageLink(userId, input.imageUrl, (link) =>
    updateItem(id, wishlistId, { ...input, ...link }),
  )
  if (result.ok) {
    if (input.imageUrl !== undefined) await purgeReleasedUploads(userId)
    return toItemDto(result.item)
  }
  if (result.reason === 'not_found') throw new AppError('NOT_FOUND')
  // 스키마의 같은 규칙(W3)과 같은 details — 화면이 한 가지로 처리한다
  throw new AppError('VALIDATION_FAILED', [{ path: 'currency', code: 'custom' }])
}

/** 아이템 하나를 지운다(F21). 위시리스트 소유자, 또는 제재하는 관리자(P3). 먼저 지워져 없으면 404 */
export async function removeItem(requester: Requester, id: string): Promise<void> {
  await requireWriteAllowance(requester)
  const ownership = await loadExisting(requester, id, findItemOwnership)
  requireOwnerOrAdmin(requester, ownership)
  if (!(await deleteItem(id, ownership.wishlistId))) throw new AppError('NOT_FOUND')
  await purgeReleasedUploads(ownership.userId)
}

/**
 * 아이템 여러 개를 지운다(F21). 위시리스트 소유자, 또는 제재하는 관리자(P3).
 * 하나라도 이 위시리스트의 아이템이 아니면 이유를 구분하지 않고 409 로 전부 거부한다(W16) — 남의 것이 섞였는지 드러내지 않는다
 */
export async function removeItems(
  requester: Requester,
  wishlistId: string,
  input: DeleteItemsInput,
): Promise<void> {
  await requireWriteAllowance(requester)
  const ownership = await loadExisting(requester, wishlistId, findWishlistOwnership)
  const { userId } = requireOwnerOrAdmin(requester, ownership)

  const result = await deleteItems(wishlistId, input.itemIds)
  if (result.ok) return purgeReleasedUploads(ownership.userId)
  if (result.reason === 'not_found') throw new AppError('NOT_FOUND')
  // 예상된 실패지만 문의 대응·조작 반복 확인용으로 남긴다(W20). itemIds 는 요청 본문이라 개수만
  logger.warn(ITEM_SET_CONFLICT_EVENT, {
    route: `/api/wishlists/${wishlistId}/item-deletions`,
    userId,
    wishlistId,
    count: result.mismatchCount,
  })
  throw new AppError('CONFLICT')
}

/**
 * 아이템 순서를 바꾼다(F22). 소유자만 — 관리자도 남의 것은 바꾸지 못한다(P3).
 * `itemIds` 가 지금 아이템 전체와 다르면 이유를 구분하지 않고 409(W17). 일괄 삭제와 달리 경고 로그는 남기지 않는다(W20)
 */
export async function changeItemOrder(
  requester: Requester,
  wishlistId: string,
  input: ReorderItemsInput,
): Promise<void> {
  await requireWriteAllowance(requester)
  requireOwner(requester, await loadExisting(requester, wishlistId, findWishlistOwnership))
  const result = await reorderItems(wishlistId, input.itemIds)
  if (!result.ok) throw new AppError(result.reason === 'mismatch' ? 'CONFLICT' : 'NOT_FOUND')
}
