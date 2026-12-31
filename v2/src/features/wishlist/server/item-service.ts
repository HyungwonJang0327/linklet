import 'server-only'

import { requireOwner, requireOwnerOrAdmin, type Requester } from '@/features/auth'
import { AppError } from '@/shared/lib/api-error'

import type { ItemDto } from '../dto'
import { MAX_ITEMS_PER_WISHLIST } from '../limits'
import type { CreateItemInput, UpdateItemInput } from '../schema'
import { toItemDto } from './dto-mapper'
import { assertImageUrlAllowed, loadExisting } from './guards'
import { createItemWithinLimit, deleteItem, findItemOwnership, updateItem } from './item-repository'
import { findWishlistOwnership } from './repository'

// 아이템 서비스 — 권한은 아이템이 속한 위시리스트 기준으로 판정한다(AUDIT M1). 결정: decisions/wishlist.md, decisions/authorization.md.

/**
 * 위시리스트 맨 앞에 아이템을 추가한다(F19). 소유자만 — 관리자도 남의 것에는 추가하지 못한다(P3).
 * 이미지 주소 차단 → 400 · 상한(100개) 초과 → 422 `LIMIT_REACHED` · 확인과 추가 사이에 지워졌으면 404
 */
export async function addItem(
  requester: Requester,
  wishlistId: string,
  input: CreateItemInput,
): Promise<ItemDto> {
  requireOwner(requester, await loadExisting(requester, wishlistId, findWishlistOwnership))
  assertImageUrlAllowed(input.imageUrl, 'imageUrl')

  const result = await createItemWithinLimit(wishlistId, input, MAX_ITEMS_PER_WISHLIST)
  if (!result.ok) throw new AppError(result.reason === 'limit' ? 'LIMIT_REACHED' : 'NOT_FOUND')
  return toItemDto(result.item)
}

/**
 * 아이템의 보낸 필드만 바꾼다(F21, 받음 표시 포함). 권한은 위시리스트 기준이고 소유자만(P3·P5).
 * 이미지 주소 차단 → 400 · 가격이 없는 아이템에 통화만 → 400(W23) · 확인과 수정 사이에 지워졌으면 404
 */
export async function editItem(
  requester: Requester,
  id: string,
  input: UpdateItemInput,
): Promise<ItemDto> {
  const ownership = await loadExisting(requester, id, findItemOwnership)
  requireOwner(requester, ownership)
  assertImageUrlAllowed(input.imageUrl, 'imageUrl')

  const result = await updateItem(id, ownership.wishlistId, input)
  if (result.ok) return toItemDto(result.item)
  if (result.reason === 'not_found') throw new AppError('NOT_FOUND')
  // 스키마의 같은 규칙(W3)과 같은 details — 화면이 한 가지로 처리한다
  throw new AppError('VALIDATION_FAILED', [{ path: 'currency', code: 'custom' }])
}

/** 아이템 하나를 지운다(F21). 위시리스트 소유자, 또는 제재하는 관리자(P3). 먼저 지워져 없으면 404 */
export async function removeItem(requester: Requester, id: string): Promise<void> {
  const ownership = await loadExisting(requester, id, findItemOwnership)
  requireOwnerOrAdmin(requester, ownership)
  if (!(await deleteItem(id, ownership.wishlistId))) throw new AppError('NOT_FOUND')
}
