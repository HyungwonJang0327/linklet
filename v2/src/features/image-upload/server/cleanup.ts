import 'server-only'

import { db } from '@/server/db'
import { logger } from '@/server/logger'
import { getStorage } from '@/server/storage'

import { lockUploads, releaseUnusedUploads } from './linking'

// 쓰지 않는 파일 정리 — decisions/image-upload.md I3·I9. 예약 작업 없이 사용자의 요청에 얹어서 한다.

/** 올리고 이 시간 안에 아이템에 저장하지 않으면 버린 파일로 본다(I3) */
export const UNSAVED_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000

/** 한 번에 정리하는 수 — 위시리스트 하나의 아이템 상한과 같다. 남은 것은 다음에 이어서 한다 */
const CLEANUP_BATCH = 100

/** 하루가 지나도록 아이템에 저장하지 않은 파일을 지우기로 표시한다 */
async function releaseUnsavedUploads(userId: string): Promise<void> {
  const unsaved = await db.imageUpload.findMany({
    where: {
      userId,
      releasedAt: null,
      createdAt: { lt: new Date(Date.now() - UNSAVED_UPLOAD_TTL_MS) },
      items: { none: {} },
    },
    select: { id: true },
    take: CLEANUP_BATCH,
  })
  if (unsaved.length === 0) return
  const ids = unsaved.map(({ id }) => id)
  await db.$transaction(async (tx) => {
    await lockUploads(tx, ids)
    await releaseUnusedUploads(tx, ids)
  })
}

/**
 * 지우기로 표시한 사용자의 파일을 지우고, 지워진 것만 기록을 지운다. 지난번에 실패한 것도 다시 한다.
 * **던지지 않는다** — 사용자의 삭제·업로드는 이미 끝났고, 표시가 남아 다음에 이어진다
 */
export async function purgeReleasedUploads(userId: string): Promise<void> {
  try {
    const released = await db.imageUpload.findMany({
      where: { userId, releasedAt: { not: null } },
      select: { id: true, key: true },
      orderBy: { releasedAt: 'asc' },
      take: CLEANUP_BATCH,
    })
    if (released.length === 0) return

    const storage = getStorage()
    const results = await Promise.allSettled(released.map(({ key }) => storage.remove(key)))
    const removed = released.filter((_, index) => results[index]?.status === 'fulfilled')
    const ids = removed.map(({ id }) => id)
    // deleteMany 는 행을 잠그는 순서가 정해져 있지 않다 — 같은 사용자의 동시 정리와 교착하지 않게 먼저 id 순으로 잠근다
    await db.$transaction(async (tx) => {
      await lockUploads(tx, ids)
      await tx.imageUpload.deleteMany({ where: { id: { in: ids } } })
    })

    // 저장소가 멈추면 전부 같은 이유로 실패한다 — 하나만 남긴다
    const failure = results.find((result) => result.status === 'rejected')
    if (failure !== undefined) logger.unexpected(failure.reason)
  } catch (error) {
    logger.unexpected(error)
  }
}

/** 업로드 전 정리 — 미저장 파일을 표시하고, 표시된 파일을 지운다. 실패해도 업로드를 막지 않는다 */
export async function cleanUpUploads(userId: string): Promise<void> {
  try {
    await releaseUnsavedUploads(userId)
  } catch (error) {
    logger.unexpected(error)
  }
  await purgeReleasedUploads(userId)
}
