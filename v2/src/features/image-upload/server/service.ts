import 'server-only'

import { randomUUID } from 'node:crypto'

import { requireUser, type Requester } from '@/features/auth'
import { logger } from '@/server/logger'
import { postgresRateLimiter } from '@/server/rate-limiter'
import { getStorage, STORAGE_ENVIRONMENT } from '@/server/storage'
import { AppError } from '@/shared/lib/api-error'
import type { RateLimitRule } from '@/shared/lib/rate-limit'

import type { UploadedImageDto } from '../dto'
import { detectImageType, IMAGE_EXTENSIONS, type ImageType } from '../image-type'
import { UPLOAD_ISSUE_CODE, type UploadIssueCode } from '../issue-codes'
import { MAX_IMAGE_BYTES, MAX_IMAGE_BYTES_PER_USER } from '../limits'
import { cleanUpUploads, purgeReleasedUploads } from './cleanup'
import { readBodyWithin } from './read-body'
import { markUploadReleased, reserveUpload } from './repository'
import { stripMetadata } from './strip-metadata'

// 이미지 업로드 서비스 — 결정: decisions/image-upload.md.

/** 사용자 한 명당 60초 고정 창에 20회(I13). 바꿀 때는 이 상수만 */
export const UPLOAD_RATE_LIMIT: RateLimitRule = { max: 20, windowSeconds: 60 }

/** 내부 사용자 ID 로만 센다 */
export const uploadRateLimitKeyOf = (userId: string): string => `image-upload:${userId}`

/** 본문을 받는 시간 상한 — 느리게 보내는 요청이 함수를 오래 붙잡지 못하게. 4MB 를 약 1.7Mbps 로 올리는 시간이다 */
const BODY_TIMEOUT_MS = 20_000

export type UploadRequest = {
  readonly contentType: string | null
  readonly body: ReadableStream<Uint8Array> | null
}

const invalid = (code: UploadIssueCode) => new AppError('VALIDATION_FAILED', [{ path: '', code }])

function parseImageType(header: string | null): ImageType {
  const mediaType = header?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!Object.hasOwn(IMAGE_EXTENSIONS, mediaType)) {
    throw invalid(UPLOAD_ISSUE_CODE.invalidContentType)
  }
  return mediaType as ImageType
}

async function readImage({ contentType, body }: UploadRequest) {
  const declaredType = parseImageType(contentType)
  let bytes: Uint8Array | null
  try {
    bytes = await readBodyWithin(body, MAX_IMAGE_BYTES, BODY_TIMEOUT_MS)
  } catch {
    throw invalid(UPLOAD_ISSUE_CODE.unreadable)
  }
  if (bytes === null) throw invalid(UPLOAD_ISSUE_CODE.tooBig)
  if (detectImageType(bytes) !== declaredType) throw invalid(UPLOAD_ISSUE_CODE.invalidImage)
  const stripped = stripMetadata(bytes, declaredType)
  if (stripped === null) throw invalid(UPLOAD_ISSUE_CODE.invalidImage)
  return { bytes: stripped, type: declaredType }
}

/**
 * 이미지를 저장하고 공개 주소를 돌려준다(F20). 사진의 부가 정보(촬영 위치 등)는 지우고 저장한다(I18). 본문은 로그인·빈도 확인을 통과한 뒤에 읽는다.
 * 비로그인 → 401 · 빈도 초과 → 429 · 형식·크기 → 400(`UPLOAD_ISSUE_CODE`) · 사용자 합계 초과 → 422 `LIMIT_REACHED` · 저장소 실패 → 502
 */
export async function uploadImage(
  requester: Requester,
  request: UploadRequest,
): Promise<UploadedImageDto> {
  const { userId } = requireUser(requester)
  const limit = await postgresRateLimiter.consume(uploadRateLimitKeyOf(userId), UPLOAD_RATE_LIMIT)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', undefined, { retryAfterSeconds: limit.retryAfterSeconds })
  }

  const { bytes, type } = await readImage(request)
  const storage = getStorage()
  // 공개 주소라 짐작할 수 없어야 한다 — 만든 시각이 드러나는 v7 이 아니라 v4(I7)
  const key = `${STORAGE_ENVIRONMENT}/items/${randomUUID()}.${IMAGE_EXTENSIONS[type]}`

  // 한도를 세기 전에 — 정리된 만큼 자리가 생긴다
  await cleanUpUploads(userId)

  const record = await reserveUpload(
    userId,
    { key, contentType: type, byteSize: bytes.byteLength },
    MAX_IMAGE_BYTES_PER_USER,
  )
  if (record === null) throw new AppError('LIMIT_REACHED')

  try {
    await storage.put(key, bytes, type)
  } catch (error) {
    logger.unexpected(error, { route: '/api/uploads', method: 'POST' })
    // 시간 초과로 끝났으면 파일은 올라가 있을 수 있다 — 기록만 지우지 않고 파일부터 지운다(I9)
    await markUploadReleased(record.id)
    await purgeReleasedUploads(userId)
    throw new AppError('UPSTREAM_FAILED')
  }
  return { url: storage.publicUrl(key) }
}
