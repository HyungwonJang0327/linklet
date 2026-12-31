import * as z from 'zod/mini'

import { getRequester } from '@/features/auth'
import { updateWishlistInputSchema } from '@/features/wishlist'
import { getMyWishlist, removeWishlist, updateMyWishlist } from '@/features/wishlist/server'
import { createHandler, parseBody, parseParams } from '@/server/api-handler'
import { noContent, ok } from '@/shared/lib/api-response'

// 위시리스트 하나 — FEATURES F15·F17, decisions/url-design.md. 권한은 서비스가 판정한다(authorization P3·P5).
//   공통: 401 UNAUTHENTICATED · 타인은 공개 403 FORBIDDEN / 비공개 404 · 없는 id 와 UUID 가 아닌 id 는 404 NOT_FOUND(W19)
// GET → 200 `{ data: WishlistDetailDto }`. 소유자 편집 화면용이다 — 공유 페이지는 다른 경로(Phase 5)
// PATCH 보낸 필드만 → 200 `{ data: WishlistDetailDto }` · 400 VALIDATION_FAILED(바꿀 필드가 없는 본문 포함, W22). 소유자만
// DELETE → 204. 소유자 또는 관리자(제재)

// 형식은 서비스가 본다 — 여기서 거르면 400 이 되어 없는 리소스와 구분된다
const paramsSchema = z.object({ id: z.string() })

export const GET = createHandler<{ id: string }>(async ({ params }) => {
  const { id } = await parseParams(params, paramsSchema)
  return ok(await getMyWishlist(await getRequester(), id))
})

export const PATCH = createHandler<{ id: string }>(async ({ request, params }) => {
  const { id } = await parseParams(params, paramsSchema)
  const input = await parseBody(request, updateWishlistInputSchema)
  return ok(await updateMyWishlist(await getRequester(), id, input))
})

export const DELETE = createHandler<{ id: string }>(async ({ params }) => {
  const { id } = await parseParams(params, paramsSchema)
  await removeWishlist(await getRequester(), id)
  return noContent()
})
