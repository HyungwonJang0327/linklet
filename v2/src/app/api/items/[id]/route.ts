import * as z from 'zod/mini'

import { getRequester } from '@/features/auth'
import { updateItemInputSchema } from '@/features/wishlist'
import { editItem, removeItem } from '@/features/wishlist/server'
import { createHandler, parseBody, parseParams } from '@/server/api-handler'
import { noContent, ok } from '@/shared/lib/api-response'

// 아이템 하나 — FEATURES F21, decisions/url-design.md. 권한은 서비스가 **위시리스트 기준**으로 판정한다(authorization P3·P5).
//   공통: 401 UNAUTHENTICATED · 타인은 공개 위시리스트 403 / 비공개 404 · 없는 id 와 UUID 가 아닌 id 는 404(W19)
// PATCH 보낸 필드만(받음 표시 `isReceived` 포함) → 200 `{ data: ItemDto }` · 400 VALIDATION_FAILED. 소유자만
// DELETE → 204. 소유자 또는 관리자(제재)

// 형식은 서비스가 본다 — 여기서 거르면 400 이 되어 없는 리소스와 구분된다
const paramsSchema = z.object({ id: z.string() })

export const PATCH = createHandler<{ id: string }>(async ({ request, params }) => {
  const { id } = await parseParams(params, paramsSchema)
  const input = await parseBody(request, updateItemInputSchema)
  return ok(await editItem(await getRequester(), id, input))
})

export const DELETE = createHandler<{ id: string }>(async ({ params }) => {
  const { id } = await parseParams(params, paramsSchema)
  await removeItem(await getRequester(), id)
  return noContent()
})
