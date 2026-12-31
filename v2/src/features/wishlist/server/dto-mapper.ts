import 'server-only'

import type { ItemDto, WishlistDetailDto, WishlistSummaryDto } from '../dto'
import type { ItemRow } from './item-repository'
import type { WishlistDetailRow, WishlistSummaryRow } from './repository'

// 저장소의 행 → 응답 DTO. Date 는 ISO 문자열, Decimal 은 10진 문자열로 바꾼다.
// 필드를 하나씩 옮긴다 — 저장소의 select 가 늘어도 응답으로 새지 않는다.

export function toSummaryDto(row: WishlistSummaryRow): WishlistSummaryDto {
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

export function toItemDto(row: ItemRow): ItemDto {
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

export function toDetailDto(row: WishlistDetailRow): WishlistDetailDto {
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
