// 이미지 업로드 상한 — FEATURES F20, decisions/image-upload.md I1·I3. 서버 검사와 화면 안내가 이 상수를 같이 쓴다(server-only 아님).

/** 파일 하나의 최대 바이트 수(4MB). Vercel 함수의 요청 본문 상한(4.5MB)보다 작아야 한다 */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024

/** 사용자 한 명이 올린 파일의 바이트 합계 상한(200MB). 넘으면 422 LIMIT_REACHED */
export const MAX_IMAGE_BYTES_PER_USER = 200 * 1024 * 1024
