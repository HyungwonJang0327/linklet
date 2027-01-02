import 'server-only'

import { env, type ServerEnv } from '@/shared/config/env'

import { createR2Storage, type ObjectStorage, type R2Config } from './r2-storage'

// 앱이 쓰는 파일 저장소 — 환경변수로 R2 를 연결한다. R2 설정은 전부 있거나 전부 없다(shared/config/env 가 확인).

function r2ConfigOf(source: ServerEnv): R2Config | null {
  const {
    R2_ACCOUNT_ID: accountId,
    R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey,
    R2_BUCKET: bucket,
    R2_PUBLIC_BASE_URL: publicBaseUrl,
  } = source
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicBaseUrl) return null
  return { accountId, accessKeyId, secretAccessKey, bucket, publicBaseUrl }
}

let storage: ObjectStorage | null | undefined

function connect(): ObjectStorage | null {
  if (storage === undefined) {
    const config = r2ConfigOf(env)
    storage = config === null ? null : createR2Storage(config)
  }
  return storage
}

/** 처음 부를 때 연결을 만든다. R2 설정이 없는 환경(CI·E2E)은 부팅은 되고, 저장소를 쓰는 요청만 실패한다 */
export function getStorage(): ObjectStorage {
  const connected = connect()
  if (connected === null) throw new Error('R2 storage is not configured (R2_* env)')
  return connected
}

/** 우리 저장소의 공개 주소면 그 키, 아니면 null. 저장소 설정이 없으면 모든 주소가 외부 주소다 */
export function storageKeyOf(url: string): string | null {
  return connect()?.keyOf(url) ?? null
}

/** 저장 키의 첫 폴더(image-upload I7). `NODE_ENV` 는 프리뷰 배포도 production 이라 쓰지 않는다 */
export const STORAGE_ENVIRONMENT = env.VERCEL_ENV ?? 'development'
