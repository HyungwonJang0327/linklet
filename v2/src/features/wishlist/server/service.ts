import 'server-only'

import { requireUser, type Requester } from '@/features/auth'

import type { WishlistSummaryDto } from '../dto'
import { listWishlistsByOwner, type WishlistSummaryRow } from './repository'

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

/** 로그인한 사용자 본인의 위시리스트 전부(F13) — 최근 수정순. 비로그인 → 401. 관리자도 자기 것만 본다 */
export async function listMyWishlists(requester: Requester): Promise<WishlistSummaryDto[]> {
  const { userId } = requireUser(requester)
  return (await listWishlistsByOwner(userId)).map(toSummaryDto)
}
