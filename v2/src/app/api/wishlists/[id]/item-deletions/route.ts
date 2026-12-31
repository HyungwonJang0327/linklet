import * as z from 'zod/mini'

import { getRequester } from '@/features/auth'
import { deleteItemsInputSchema } from '@/features/wishlist'
import { removeItems } from '@/features/wishlist/server'
import { createHandler, parseBody, parseParams } from '@/server/api-handler'
import { noContent } from '@/shared/lib/api-response'

// 아이템 일괄 삭제 — FEATURES F21, decisions/wishlist.md W16·W20. `DELETE` 본문은 의미가 정해져 있지 않아 POST 로 받는다.
// POST `{ itemIds }` → 204 · 400 VALIDATION_FAILED · 401 · 403 · 404
//   409 CONFLICT: 이 위시리스트에 없는 id 가 하나라도 있음 — 아무것도 지우지 않고, 어떤 id 인지 알려주지 않는다

// 형식은 서비스가 본다 — UUID 가 아니어도 404(W19)
const paramsSchema = z.object({ id: z.string() })

export const POST = createHandler<{ id: string }>(async ({ request, params }) => {
  const { id } = await parseParams(params, paramsSchema)
  const input = await parseBody(request, deleteItemsInputSchema)
  await removeItems(await getRequester(), id, input)
  return noContent()
})
