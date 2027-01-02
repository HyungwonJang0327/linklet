import 'server-only'

import { requireOwner, requireOwnerOrAdmin, requireUser, type Requester } from '@/features/auth'
import { purgeReleasedUploads } from '@/features/image-upload/server'
import { AppError } from '@/shared/lib/api-error'

import type { WishlistDetailDto, WishlistSummaryDto } from '../dto'
import { MAX_WISHLISTS_PER_USER } from '../limits'
import type { CreateWishlistInput, UpdateWishlistInput } from '../schema'
import { toDetailDto, toSummaryDto } from './dto-mapper'
import {
  assertItemLinksAllowed,
  loadExisting,
  requireWriteAllowance,
  saveWithImageLink,
} from './guards'
import {
  createWishlistWithinLimit,
  deleteWishlist,
  findWishlistDetail,
  findWishlistOwnership,
  listWishlistsByOwner,
  updateWishlist,
} from './repository'

// 위시리스트 서비스 — (쓰기면 빈도 제한 W24) → 권한 판정 → 저장소 → DTO. 아이템은 ./item-service. 결정: decisions/wishlist.md, decisions/authorization.md.

/** 로그인한 사용자 본인의 위시리스트 전부(F13) — 최근 수정순. 비로그인 → 401. 관리자도 자기 것만 본다 */
export async function listMyWishlists(requester: Requester): Promise<WishlistSummaryDto[]> {
  const { userId } = requireUser(requester)
  return (await listWishlistsByOwner(userId)).map(toSummaryDto)
}

/**
 * 위시리스트를 만든다(F14·F15·F16) — 첫 아이템이 있으면 같이. 공개가 기본이고 카테고리는 비어 있다(W6).
 * 비로그인 → 401 · 막힌 링크 → 400 · 상한(20개) 초과 → 422 `LIMIT_REACHED`(W10)
 */
export async function createWishlist(
  requester: Requester,
  input: CreateWishlistInput,
): Promise<WishlistDetailDto> {
  const { userId } = await requireWriteAllowance(requester)
  const { title, item } = input
  if (item !== undefined) assertItemLinksAllowed(item, 'item.')

  const row = await saveWithImageLink(
    userId,
    item?.imageUrl,
    (link) =>
      createWishlistWithinLimit(
        userId,
        { title, item: item && { ...item, ...link } },
        MAX_WISHLISTS_PER_USER,
      ),
    'item.',
  )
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
  await requireWriteAllowance(requester)
  requireOwner(requester, await loadExisting(requester, id, findWishlistOwnership))
  const row = await updateWishlist(id, input)
  if (row === null) throw new AppError('NOT_FOUND')
  return toDetailDto(row)
}

/** 위시리스트와 아이템을 지운다(F17). 소유자, 또는 제재하는 관리자(P3). 먼저 지워져 없으면 404 */
export async function removeWishlist(requester: Requester, id: string): Promise<void> {
  await requireWriteAllowance(requester)
  const ownership = await loadExisting(requester, id, findWishlistOwnership)
  requireOwnerOrAdmin(requester, ownership)
  if (!(await deleteWishlist(id))) throw new AppError('NOT_FOUND')
  await purgeReleasedUploads(ownership.userId)
}
