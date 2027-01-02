// 업로드 400 의 `details[].code` — decisions/image-upload.md I14. 서버가 보내고 화면 문구(./i18n-keys)가 읽는다(server-only 아님). path 는 본문 전체(`''`).

export const UPLOAD_ISSUE_CODE = {
  /** `Content-Type` 이 받는 형식(JPEG·PNG·WebP)이 아님 */
  invalidContentType: 'invalid_content_type',
  /** 내용이 받는 형식이 아니거나 `Content-Type` 과 다름, 또는 깨진 파일. 빈 본문 포함 */
  invalidImage: 'invalid_image',
  tooBig: 'too_big',
  /** 본문을 끝까지 받지 못함 */
  unreadable: 'unreadable_body',
} as const

export type UploadIssueCode = (typeof UPLOAD_ISSUE_CODE)[keyof typeof UPLOAD_ISSUE_CODE]
