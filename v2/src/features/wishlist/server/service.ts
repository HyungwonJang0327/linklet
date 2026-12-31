import 'server-only'

import { requireUser, type Requester } from '@/features/auth'
import { AppError } from '@/shared/lib/api-error'
import { checkUrlRules } from '@/shared/lib/safe-fetch'
import { URL_NOT_ALLOWED_CODE } from '@/shared/lib/validation'

import type { ItemDto, WishlistDetailDto, WishlistSummaryDto } from '../dto'
import { MAX_WISHLISTS_PER_USER } from '../limits'
import type { CreateWishlistInput } from '../schema'
import {
  createWishlistWithinLimit,
  listWishlistsByOwner,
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

function toItemDto(row: WishlistDetailRow['items'][number]): ItemDto {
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
