import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { db } from '@/server/db'
import { storageKeyOf } from '@/server/storage'

// 업로드한 이미지를 아이템에 연결하고, 쓰이지 않게 되면 지우기로 표시한다 — decisions/image-upload.md I9·I15·I16.
// 잠그는 순서는 어디서나 사용자 → 위시리스트 → 업로드(id 순)다. 어기면 교착이 생길 수 있다.

/** 연결하려던 업로드가 그 사이 지우기로 정해졌다. 던지면 트랜잭션이 되돌아간다 */
export class UploadUnavailableError extends Error {
  constructor() {
    super('upload is no longer available')
    this.name = 'UploadUnavailableError'
  }
}

/**
 * 저장할 `imageUrl` 이 우리 저장소의 파일이면 그 업로드의 id. 외부 주소면 null.
 * 우리 주소인데 본인이 올린 것이 아니거나 이미 지우기로 한 파일이면 `UploadUnavailableError` —
 * 연결 없이 저장하면 주인이 지울 때 이미지가 깨진다
 */
export async function findOwnUploadId(userId: string, imageUrl: string): Promise<string | null> {
  const key = storageKeyOf(imageUrl)
  if (key === null) return null
  const upload = await db.imageUpload.findFirst({
    where: { key, userId, releasedAt: null },
    select: { id: true },
  })
  if (upload === null) throw new UploadUnavailableError()
  return upload.id
}

/**
 * 연결하거나 끊을 업로드를 잠근다. 아이템을 바꾸기 **전에** 부른다.
 * `linkId` 가 이미 지우기로 표시됐으면 `UploadUnavailableError`
 */
export async function lockUploads(
  tx: Prisma.TransactionClient,
  ids: readonly (string | null | undefined)[],
  linkId?: string | null,
): Promise<void> {
  const targets = [...ids, linkId].filter((id) => typeof id === 'string')
  if (targets.length === 0) return
  const rows = await tx.$queryRaw<{ id: string; releasedAt: Date | null }[]>`
    SELECT "id", "releasedAt" FROM "image_uploads"
    WHERE "id" = ANY(${targets}::uuid[]) ORDER BY "id" FOR UPDATE
  `
  if (typeof linkId === 'string' && !rows.some((r) => r.id === linkId && r.releasedAt === null)) {
    throw new UploadUnavailableError()
  }
}

/**
 * 이제 어떤 아이템도 쓰지 않는 업로드만 지우기로 표시한다. `lockUploads` 로 잠근 뒤 부른다 —
 * 잠금을 얻은 다음 문장에서 세야 동시에 커밋된 연결이 보인다. 파일은 커밋 뒤 `purgeReleasedUploads` 가 지운다
 */
export async function releaseUnusedUploads(
  tx: Prisma.TransactionClient,
  ids: readonly (string | null)[],
): Promise<void> {
  const targets = ids.filter((id) => id !== null)
  if (targets.length === 0) return
  await tx.imageUpload.updateMany({
    where: { id: { in: targets }, releasedAt: null, items: { none: {} } },
    data: { releasedAt: new Date() },
  })
}
