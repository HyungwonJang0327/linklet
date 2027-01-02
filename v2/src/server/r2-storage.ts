import 'server-only'

import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

// Cloudflare R2 저장소 — FEATURES F20, decisions/image-upload.md. S3 호환 API 를 AWS SDK 로 부른다.
// 환경변수를 읽지 않는다 — 앱은 ./storage, 연결 확인 스크립트는 scripts/check-storage.mts 가 설정을 넘긴다.
// 그 스크립트는 Node 가 직접 실행하므로 여기서는 `@/` 별칭을 쓰지 않는다.

export type R2Config = {
  readonly accountId: string
  readonly accessKeyId: string
  readonly secretAccessKey: string
  readonly bucket: string
  /** 공개 주소의 앞부분(`https://….r2.dev` 또는 연결한 도메인) */
  readonly publicBaseUrl: string
  /** 테스트에서 로컬 서버로 바꿀 때만 */
  readonly endpoint?: string
}

/** 파일 저장소. 실패하면 SDK 의 에러를 그대로 던진다 */
export type ObjectStorage = {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>
  /** 이미 없는 파일이면 아무 일도 하지 않는다 — 정리를 다시 시도해도 안전하다(image-upload I9) */
  remove(key: string): Promise<void>
  publicUrl(key: string): string
  /** 공개 주소 → 키. 이 저장소의 주소가 아니면 null. 쿼리·해시·포트·http/https·호스트 끝의 점은 무시한다 — 같은 파일을 가리키는 다른 표기로 연결 검사를 피하지 못하게 */
  keyOf(url: string): string | null
}

/** 재시도를 포함한 호출 하나의 시간 상한. R2 가 멈춰도 요청이 함수 실행 시간 끝까지 매달리지 않는다 */
const OPERATION_TIMEOUT_MS = 10_000

/** 키가 무작위라 같은 주소의 내용이 바뀌지 않는다 */
const CACHE_CONTROL = 'public, max-age=31536000, immutable'

const HTTP_NOT_FOUND = 404

function isNotFound(error: unknown): boolean {
  const metadata = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata
  return metadata?.httpStatusCode === HTTP_NOT_FOUND
}

export function createR2Storage(config: R2Config): ObjectStorage {
  const client = new S3Client({
    region: 'auto',
    endpoint: config.endpoint ?? `https://${config.accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    maxAttempts: 2,
    // SDK 가 기본으로 붙이는 CRC32 체크섬은 R2 의 PutObject 지원 표에 없다(2027-01-02 확인) — 필요한 요청에만 붙인다
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
  const publicBaseUrl = config.publicBaseUrl.replace(/\/+$/, '')
  const timeout = () => ({ abortSignal: AbortSignal.timeout(OPERATION_TIMEOUT_MS) })

  return {
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: CACHE_CONTROL,
        }),
        timeout(),
      )
    },

    async remove(key) {
      try {
        await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }), timeout())
      } catch (error) {
        // 버킷 이름이 틀려도 404 다 — 그때는 정리할 파일을 잃지 않게 실패로 올린다
        if (isNotFound(error) && (error as Error).name !== 'NoSuchBucket') return
        throw error
      }
    },

    publicUrl: (key) => `${publicBaseUrl}/${key}`,

    keyOf(url) {
      const base = new URL(`${publicBaseUrl}/`)
      const { hostname, pathname } = new URL(url)
      if (hostname.replace(/\.+$/, '') !== base.hostname || !pathname.startsWith(base.pathname))
        return null
      return pathname.slice(base.pathname.length)
    },
  }
}
