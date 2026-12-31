import 'server-only'

import { requireOwner, requireOwnerOrAdmin, requireUser, type Requester } from '@/features/auth'
import { AppError } from '@/shared/lib/api-error'
import { checkUrlRules } from '@/shared/lib/safe-fetch'
import { isUuid, URL_NOT_ALLOWED_CODE } from '@/shared/lib/validation'

import type { ItemDto, WishlistDetailDto, WishlistSummaryDto } from '../dto'
import { MAX_ITEMS_PER_WISHLIST, MAX_WISHLISTS_PER_USER } from '../limits'
import type {
  CreateItemInput,
  CreateWishlistInput,
  UpdateItemInput,
  UpdateWishlistInput,
} from '../schema'
import {
  createItemWithinLimit,
  createWishlistWithinLimit,
  deleteItem,
  deleteWishlist,
  findItemOwnership,
  findWishlistDetail,
  findWishlistOwnership,
  type ItemRow,
  listWishlistsByOwner,
  updateItem,
  updateWishlist,
  type WishlistDetailRow,
  type WishlistSummaryRow,
} from './repository'

// 위시리스트 서비스 — 권한 판정 → 저장소 → DTO. 결정: decisions/wishlist.md, decisions/authorization.md.

/** DTO 필드를 하나씩 옮긴다 — 저장소의 select 가 늘어도 응답으로 새지 않는다 */
function toSummaryDto(row: WishlistSummaryRow): WishlistSummaryDto {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    isPublic: row.isPublic,
    shareId: row.shareId,
    itemCount: row._count.items,
    updatedAt: row.updatedAt.toISOString(),
  }
}

function toItemDto(row: ItemRow): ItemDto {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    productUrl: row.productUrl,
    imageUrl: row.imageUrl,
    siteName: row.siteName,
    price: row.price?.toString() ?? null,
    currency: row.currency,
    isReceived: row.isReceived,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function toDetailDto(row: WishlistDetailRow): WishlistDetailDto {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    category: row.category,
    isPublic: row.isPublic,
    shareId: row.shareId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    items: row.items.map(toItemDto),
  }
}

/**
 * 저장할 이미지 주소가 내부망 주소·userinfo·비표준 포트면 400 `not_allowed`(W3, 보안 M-3). 보는 사람의 브라우저가 그대로 요청하는 값이다.
 * 미리보기가 이미 거르지만 클라이언트가 직접 보낼 수 있어 저장할 때 다시 본다. 규칙이 server-only 라 스키마가 아니라 여기서 한다.
 */
function assertImageUrlAllowed(imageUrl: string | null | undefined, path: string): void {
  if (imageUrl === null || imageUrl === undefined || checkUrlRules(imageUrl).ok) return
  throw new AppError('VALIDATION_FAILED', [{ path, code: URL_NOT_ALLOWED_CODE }])
}

/**
 * id 하나로 위시리스트나 아이템을 `find` 로 읽는다. 비로그인 → 401(있는지 없는지 알려주기 전에), 없는 id·UUID 가 아닌 id → 404(W19).
 * 소유자 판정은 하지 않는다 — 부르는 쪽이 `requireOwner`·`requireOwnerOrAdmin` 중 하나를 이어서 부른다
 */
async function loadExisting<T>(
  requester: Requester,
  id: string,
  find: (id: string) => Promise<T | null>,
): Promise<T> {
  requireUser(requester)
  const row = isUuid(id) ? await find(id) : null
  if (row === null) throw new AppError('NOT_FOUND')
  return row
}

/** 로그인한 사용자 본인의 위시리스트 전부(F13) — 최근 수정순. 비로그인 → 401. 관리자도 자기 것만 본다 */
export async function listMyWishlists(requester: Requester): Promise<WishlistSummaryDto[]> {
  const { userId } = requireUser(requester)
  return (await listWishlistsByOwner(userId)).map(toSummaryDto)
}

/**
 * 위시리스트를 만든다(F14·F15·F16) — 첫 아이템이 있으면 같이. 공개가 기본이고 카테고리는 비어 있다(W6).
 * 비로그인 → 401 · 이미지 주소 차단 → 400 · 상한(20개) 초과 → 422 `LIMIT_REACHED`(W10)
 */
export async function createWishlist(
  requester: Requester,
  input: CreateWishlistInput,
): Promise<WishlistDetailDto> {
  const { userId } = requireUser(requester)
  assertImageUrlAllowed(input.item?.imageUrl, 'item.imageUrl')

  const row = await createWishlistWithinLimit(userId, input, MAX_WISHLISTS_PER_USER)
  if (row === null) throw new AppError('LIMIT_REACHED')
  return toDetailDto(row)
}

/** 내 위시리스트 하나와 아이템 전부(F17 편집 화면). 소유자만 — 관리자도 남의 것은 읽지 못한다(P5: 공개 403 · 비공개 404) */
export async function getMyWishlist(requester: Requester, id: string): Promise<WishlistDetailDto> {
  const row = await loadExisting(requester, id, findWishlistDetail)
  requireOwner(requester, row)
  return toDetailDto(row)
}

/** 보낸 필드만 바꾼다(F15·F17). 소유자만 — 관리자도 남의 것은 고치지 못한다(P3). 확인과 수정 사이에 지워졌으면 404 */
export async function updateMyWishlist(
  requester: Requester,
  id: string,
  input: UpdateWishlistInput,
): Promise<WishlistDetailDto> {
  requireOwner(requester, await loadExisting(requester, id, findWishlistOwnership))
  const row = await updateWishlist(id, input)
  if (row === null) throw new AppError('NOT_FOUND')
  return toDetailDto(row)
}

/** 위시리스트와 아이템을 지운다(F17). 소유자, 또는 제재하는 관리자(P3). 먼저 지워져 없으면 404 */
export async function removeWishlist(requester: Requester, id: string): Promise<void> {
  requireOwnerOrAdmin(requester, await loadExisting(requester, id, findWishlistOwnership))
  if (!(await deleteWishlist(id))) throw new AppError('NOT_FOUND')
}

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
