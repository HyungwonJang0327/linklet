import { type DictionaryKey, errorMessageKey } from '@/shared/i18n'
import type { FieldError } from '@/shared/lib/api-error'

import type { UploadIssueCode } from './issue-codes'

// 업로드 실패 → 사전 키 — decisions/image-upload.md I14. 공용 문구(errors.*)는 링크 미리보기·위시리스트 기준이라 업로드에 맞지 않는 코드만 바꾼다.

const ISSUE_KEYS = {
  invalid_content_type: 'imageUpload.unsupportedType',
  invalid_image: 'imageUpload.unsupportedType',
  too_big: 'imageUpload.tooBig',
  unreadable_body: 'imageUpload.interrupted',
} as const satisfies Record<UploadIssueCode, DictionaryKey>

const CODE_KEYS = {
  LIMIT_REACHED: 'imageUpload.storageFull',
  UPSTREAM_FAILED: 'imageUpload.saveFailed',
} as const satisfies Record<string, DictionaryKey>

function lookUp<T extends object>(table: T, key: string | undefined): T[keyof T] | undefined {
  return key !== undefined && Object.hasOwn(table, key) ? table[key as keyof T] : undefined
}

/** 업로드 API 실패의 사용자 문구 키. `ApiClientError` 를 그대로 넘긴다. 따로 정하지 않은 코드는 공용 문구 */
export function uploadErrorMessageKey(error: {
  readonly code: string
  readonly details?: readonly FieldError[] | undefined
}): DictionaryKey {
  const specific =
    error.code === 'VALIDATION_FAILED'
      ? lookUp(ISSUE_KEYS, error.details?.[0]?.code)
      : lookUp(CODE_KEYS, error.code)
  return specific ?? errorMessageKey(error.code)
}
