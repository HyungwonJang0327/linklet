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
import { MAX_IMAGE_BYTES, MAX_IMAGE_BYTES_PER_USER } from '../limits'
import { readBodyWithin } from './read-body'
import { deleteUploadRecord, markUploadReleased, reserveUpload } from './repository'

// 이미지 업로드 서비스 — 결정: decisions/image-upload.md.

/** 사용자 한 명당 60초 고정 창에 20회(I13). 바꿀 때는 이 상수만 */
export const UPLOAD_RATE_LIMIT: RateLimitRule = { max: 20, windowSeconds: 60 }

/** 내부 사용자 ID 로만 센다 */
export const uploadRateLimitKeyOf = (userId: string): string => `image-upload:${userId}`

/** 400 의 `details[].code` — path 는 본문 전체(`''`) */
export const UPLOAD_ISSUE_CODE = {
  /** `Content-Type` 이 받는 형식(JPEG·PNG·WebP)이 아님 */
  invalidContentType: 'invalid_content_type',
  /** 내용이 받는 형식이 아니거나 `Content-Type` 과 다름. 빈 본문 포함 */
  invalidImage: 'invalid_image',
  tooBig: 'too_big',
  /** 본문을 끝까지 받지 못함 */
  unreadable: 'unreadable_body',
} as const

export type UploadRequest = {
  readonly contentType: string | null
  readonly body: ReadableStream<Uint8Array> | null
}

const invalid = (code: (typeof UPLOAD_ISSUE_CODE)[keyof typeof UPLOAD_ISSUE_CODE]) =>
  new AppError('VALIDATION_FAILED', [{ path: '', code }])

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
    bytes = await readBodyWithin(body, MAX_IMAGE_BYTES)
  } catch {
    throw invalid(UPLOAD_ISSUE_CODE.unreadable)
  }
  if (bytes === null) throw invalid(UPLOAD_ISSUE_CODE.tooBig)
  if (detectImageType(bytes) !== declaredType) throw invalid(UPLOAD_ISSUE_CODE.invalidImage)
  return { bytes, type: declaredType }
}

/**
 * 이미지를 저장하고 공개 주소를 돌려준다(F20). 본문은 로그인·빈도 확인을 통과한 뒤에 읽는다.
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
    await discardUpload(record.id, key)
    throw new AppError('UPSTREAM_FAILED')
  }
  return { url: storage.publicUrl(key) }
}

/**
 * 기록과 파일을 지운다 — 표시 → 파일 → 행(I9). 올리기가 시간 초과로 끝났으면 파일은 올라가 있을 수 있다.
 * 실패해도 던지지 않는다. 표시된 행이 남아 다음 정리가 이어서 한다
 */
async function discardUpload(id: string, key: string): Promise<void> {
  try {
    await markUploadReleased(id)
    await getStorage().remove(key)
    await deleteUploadRecord(id)
  } catch (error) {
    logger.unexpected(error, { route: '/api/uploads', method: 'POST' })
  }
}
