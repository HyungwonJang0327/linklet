// 이미지 형식 판정 — decisions/image-upload.md I4·I5. 클라이언트가 보낸 형식·파일명은 믿지 않고 앞부분의 바이트로 정한다.
// SVG(스크립트를 담을 수 있다, AUDIT M20)·GIF 는 받지 않는다.

/** 받는 형식과 저장할 때의 확장자. 화면의 파일 선택(`accept`)도 이 목록을 쓴다 */
export const IMAGE_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const

export type ImageType = keyof typeof IMAGE_EXTENSIONS

const JPEG = [0xff, 0xd8, 0xff]
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const RIFF = [0x52, 0x49, 0x46, 0x46]
const WEBP = [0x57, 0x45, 0x42, 0x50]

const hasBytesAt = (bytes: Uint8Array, offset: number, expected: readonly number[]): boolean =>
  expected.every((byte, index) => bytes[offset + index] === byte)

/** 바이트로 형식을 정한다. 받지 않는 형식이면 null */
export function detectImageType(bytes: Uint8Array): ImageType | null {
  if (hasBytesAt(bytes, 0, JPEG)) return 'image/jpeg'
  if (hasBytesAt(bytes, 0, PNG)) return 'image/png'
  // RIFF 는 WAV·AVI 도 쓰는 틀이다 — 4바이트 크기 뒤의 이름까지 봐야 WebP 다(기존 앱은 RIFF 만 봤다)
  if (hasBytesAt(bytes, 0, RIFF) && hasBytesAt(bytes, 8, WEBP)) return 'image/webp'
  return null
}
