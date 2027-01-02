import 'server-only'

import { db } from '@/server/db'

import type { ImageType } from '../image-type'

// 업로드 기록 저장소 — decisions/image-upload.md I8~I10. 권한 판정은 서비스가 한다.

export type NewUpload = {
  readonly key: string
  readonly contentType: ImageType
  readonly byteSize: number
}

/**
 * 파일을 올리기 전에 기록부터 만든다(I9). 합계가 `maxTotalBytes` 를 넘으면 만들지 않고 null.
 * 사용자 행을 잠근 뒤 센다 — 같은 사용자의 동시 업로드가 상한을 함께 넘지 못한다.
 * 지우기로 한(`releasedAt`) 기록도 파일이 남아 있을 수 있으므로 행이 지워질 때까지 센다
 */
export function reserveUpload(
  userId: string,
  upload: NewUpload,
  maxTotalBytes: number,
): Promise<{ id: string } | null> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId}::uuid FOR UPDATE`
    const { _sum } = await tx.imageUpload.aggregate({ where: { userId }, _sum: { byteSize: true } })
    if ((_sum.byteSize ?? 0) + upload.byteSize > maxTotalBytes) return null
    return tx.imageUpload.create({ data: { ...upload, userId }, select: { id: true } })
  })
}

/** 지우기로 표시한다 — 파일을 지우다 실패해도 다음 정리가 이어서 한다(I9) */
export async function markUploadReleased(id: string): Promise<void> {
  await db.imageUpload.updateMany({ where: { id }, data: { releasedAt: new Date() } })
}

/** 파일을 지운 뒤에만 부른다(I9) */
export async function deleteUploadRecord(id: string): Promise<void> {
  await db.imageUpload.deleteMany({ where: { id } })
}
