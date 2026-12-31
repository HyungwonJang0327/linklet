import * as z from 'zod/mini'

import { getRequester } from '@/features/auth'
import { getMyWishlist } from '@/features/wishlist/server'
import { createHandler, parseParams } from '@/server/api-handler'
import { ok } from '@/shared/lib/api-response'

// 위시리스트 하나 — FEATURES F15·F17, decisions/url-design.md. 권한은 서비스가 판정한다(authorization P3·P5).
//   공통: 401 UNAUTHENTICATED · 타인은 공개 403 FORBIDDEN / 비공개 404 · 없는 id 와 UUID 가 아닌 id 는 404 NOT_FOUND(W19)
// GET → 200 `{ data: WishlistDetailDto }`. 소유자 편집 화면용이다 — 공유 페이지는 다른 경로(Phase 5)

// 형식은 서비스가 본다 — 여기서 거르면 400 이 되어 없는 리소스와 구분된다
const paramsSchema = z.object({ id: z.string() })

export const GET = createHandler<{ id: string }>(async ({ params }) => {
  const { id } = await parseParams(params, paramsSchema)
  return ok(await getMyWishlist(await getRequester(), id))
})
