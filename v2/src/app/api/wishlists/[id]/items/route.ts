import * as z from 'zod/mini'

import { getRequester } from '@/features/auth'
import { createItemInputSchema } from '@/features/wishlist'
import { addItem } from '@/features/wishlist/server'
import { createHandler, parseBody, parseParams } from '@/server/api-handler'
import { ok } from '@/shared/lib/api-response'

// 아이템 추가 — FEATURES F19·F39, decisions/url-design.md. 권한·이미지 주소 검사·상한·자리는 서비스가 한다.
// POST → 201 + `Location: /api/items/{id}` `{ data: ItemDto }` · 400 VALIDATION_FAILED · 401 · 403 · 404 · 422 LIMIT_REACHED
// 미리보기 값은 클라이언트가 보낸 것을 검사해 저장한다 — 서버가 상품 링크를 다시 가져오지 않는다(wishlist W5)

// 형식은 서비스가 본다 — UUID 가 아니어도 404(W19)
const paramsSchema = z.object({ id: z.string() })

export const POST = createHandler<{ id: string }>(async ({ request, params }) => {
  const { id } = await parseParams(params, paramsSchema)
  const input = await parseBody(request, createItemInputSchema)
  const item = await addItem(await getRequester(), id, input)
  return ok(item, { status: 201, location: `/api/items/${item.id}` })
})
