import * as z from 'zod/mini'

// 이미지 업로드 응답 DTO — server-only 를 붙이지 않는다(화면 코드도 타입을 import 한다).

/** `POST /api/uploads` 응답의 `data` */
export const uploadedImageDtoSchema = z
  .object({
    url: z
      .string()
      .check(z.meta({ description: '올린 이미지의 공개 주소 — 아이템의 `imageUrl` 로 보낸다' })),
  })
  .check(z.meta({ id: 'UploadedImageDto' }))

export type UploadedImageDto = z.infer<typeof uploadedImageDtoSchema>
