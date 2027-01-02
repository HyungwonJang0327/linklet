import { describe, expect, it } from 'vitest'

import { getDictionary, LOCALES } from '@/shared/i18n'
import { ERROR_CODES } from '@/shared/lib/api-error'

import { uploadErrorMessageKey } from './i18n-keys'
import { UPLOAD_ISSUE_CODE } from './issue-codes'
import { MAX_IMAGE_BYTES } from './limits'

const invalid = (code: string) => ({ code: 'VALIDATION_FAILED', details: [{ path: '', code }] })

describe('uploadErrorMessageKey (F20, image-upload I14)', () => {
  it.each([
    [UPLOAD_ISSUE_CODE.invalidContentType, 'imageUpload.unsupportedType'],
    [UPLOAD_ISSUE_CODE.invalidImage, 'imageUpload.unsupportedType'],
    [UPLOAD_ISSUE_CODE.tooBig, 'imageUpload.tooBig'],
    [UPLOAD_ISSUE_CODE.unreadable, 'imageUpload.interrupted'],
  ])('400 %s → %s', (issue, key) => {
    expect(uploadErrorMessageKey(invalid(issue))).toBe(key)
  })

  it.each([
    ['LIMIT_REACHED', 'imageUpload.storageFull'],
    ['UPSTREAM_FAILED', 'imageUpload.saveFailed'],
  ])('%s → %s — 공용 문구는 링크·개수 이야기라 쓰지 않는다', (code, key) => {
    expect(uploadErrorMessageKey({ code })).toBe(key)
  })

  it('그 밖의 코드는 공용 문구', () => {
    const others = ERROR_CODES.filter(
      (code) => !['LIMIT_REACHED', 'UPSTREAM_FAILED'].includes(code),
    )
    for (const code of [...others, 'NETWORK']) {
      expect(uploadErrorMessageKey({ code })).toBe(`errors.${code}`)
    }
  })

  it.each(['unknown_issue', 'toString'])('모르는 세부 코드 %s 는 공용 검증 문구', (issue) => {
    expect(uploadErrorMessageKey(invalid(issue))).toBe('errors.VALIDATION_FAILED')
  })

  it.each(LOCALES)('%s 문구의 최대 크기가 실제 상한과 같다', async (locale) => {
    const { imageUpload } = await getDictionary(locale)
    expect(imageUpload.tooBig).toContain(`${MAX_IMAGE_BYTES / 1024 / 1024}MB`)
  })
})
