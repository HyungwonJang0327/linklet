import { getRequester } from '@/features/auth'
import { uploadImage } from '@/features/image-upload/server'
import { createHandler } from '@/server/api-handler'
import { ok } from '@/shared/lib/api-response'

// 이미지 업로드 — FEATURES F20, decisions/image-upload.md. 본문이 곧 파일이다(I6).

// 함수 실행 시간 상한(초) — 본문 받기 + 저장 10초 + 실패 때 지우기 10초(server/r2-storage)
export const maxDuration = 30

export const POST = createHandler(async ({ request }) => {
  const image = await uploadImage(await getRequester(), {
    contentType: request.headers.get('content-type'),
    body: request.body,
  })
  return ok(image, { status: 201, location: image.url })
})
