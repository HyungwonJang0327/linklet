import { getRequester } from '@/features/auth'
import { createWishlistInputSchema } from '@/features/wishlist'
import { createWishlist, listMyWishlists } from '@/features/wishlist/server'
import { createHandler, parseBody } from '@/server/api-handler'
import { ok, okList } from '@/shared/lib/api-response'

// 내 위시리스트 — FEATURES F13~F16·F39, decisions/url-design.md. 권한·정렬·상한은 서비스가 한다.
// GET → 200 `{ data: WishlistSummaryDto[], nextCursor: null }` · 401 UNAUTHENTICATED. 상한이 20개라 다음 페이지가 없다
// POST `{ title, item? }` → 201 + `Location` `{ data: WishlistDetailDto }` · 400 VALIDATION_FAILED · 401 · 422 LIMIT_REACHED

export const GET = createHandler(async () =>
  okList(await listMyWishlists(await getRequester()), null),
)

export const POST = createHandler(async ({ request }) => {
  const input = await parseBody(request, createWishlistInputSchema)
  const wishlist = await createWishlist(await getRequester(), input)
  return ok(wishlist, { status: 201, location: `/api/wishlists/${wishlist.id}` })
})
