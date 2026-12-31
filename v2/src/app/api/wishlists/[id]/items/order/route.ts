import * as z from 'zod/mini'

import { getRequester } from '@/features/auth'
import { reorderItemsInputSchema } from '@/features/wishlist'
import { changeItemOrder } from '@/features/wishlist/server'
import { createHandler, parseBody, parseParams } from '@/server/api-handler'
import { noContent } from '@/shared/lib/api-response'

// 아이템 순서 변경 — FEATURES F22, decisions/wishlist.md W17. 배열 순서가 새 순서다.
// PUT `{ itemIds }` → 204 · 400 VALIDATION_FAILED · 401 · 403 · 404
//   409 CONFLICT: 지금 아이템 전체와 같은 집합이 아님 — 순서를 바꾸지 않고, 무엇이 다른지 알려주지 않는다

// 형식은 서비스가 본다 — UUID 가 아니어도 404(W19)
const paramsSchema = z.object({ id: z.string() })

export const PUT = createHandler<{ id: string }>(async ({ request, params }) => {
  const { id } = await parseParams(params, paramsSchema)
  const input = await parseBody(request, reorderItemsInputSchema)
  await changeItemOrder(await getRequester(), id, input)
  return noContent()
})
