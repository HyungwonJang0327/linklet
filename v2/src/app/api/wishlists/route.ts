import { getRequester } from '@/features/auth'
import { listMyWishlists } from '@/features/wishlist/server'
import { createHandler } from '@/server/api-handler'
import { okList } from '@/shared/lib/api-response'

// 내 위시리스트 — FEATURES F13, decisions/url-design.md. 권한·정렬은 서비스가 한다.
// GET → 200 `{ data: WishlistSummaryDto[], nextCursor: null }` · 401 UNAUTHENTICATED. 상한이 20개라 다음 페이지가 없다(F39)

export const GET = createHandler(async () =>
  okList(await listMyWishlists(await getRequester()), null),
)
