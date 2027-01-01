import * as z from 'zod/mini'

import { AppError, type FieldError } from './api-error'
import { removeInvisible } from './invisible-text'

// Zod 검증 실패 → AppError('VALIDATION_FAILED', details) 변환 — decisions/api-response.md V2, error-handling.md E1
// 서버(Route Handler 래퍼)와 클라이언트 폼이 같은 변환을 쓰므로 server-only 를 붙이지 않는다.
// zod 는 `zod/mini` 만 import 한다 (decisions/dependencies.md, ESLint no-restricted-imports).

/** details[].path 최대 길이 — 깊은 중첩·악의적 키로 응답이 부풀지 않게 자른다 (security-reviewer low 3) */
export const FIELD_PATH_MAX = 100

/** details 최대 개수 — 배열 입력의 원소마다 이슈가 생겨 응답이 요청보다 커지지 않게 앞에서부터 자른다 */
export const FIELD_ERRORS_MAX = 100

/**
 * zod/mini issue → `{ path, code }[]`.
 * - path: `['items', 0, 'productUrl']` → `'items.0.productUrl'`, 루트 이슈는 `''`
 * - code: Zod issue code 그대로 (`invalid_type`·`too_small`·`invalid_format`·`custom` …)
 * - Zod `message` 는 넣지 않는다 — 사용자 문구는 프론트가 path·code 로 만든다 (E3), 서버 로케일 문구가 본문에 섞이지 않게
 * - `invalid_union` 안의 하위 issue 는 펼치지 않는다 (최상위 이슈만)
 */
export function toFieldErrors(issues: readonly z.core.$ZodIssue[]): FieldError[] {
  return issues.slice(0, FIELD_ERRORS_MAX).map((issue) => ({
    path: issue.path.map(String).join('.').slice(0, FIELD_PATH_MAX),
    code: issue.code,
  }))
}

/** 성공이면 파싱된 값, 실패면 `AppError('VALIDATION_FAILED', toFieldErrors(issues))` throw */
export function parseOrThrow<T extends z.core.$ZodType>(schema: T, data: unknown): z.output<T> {
  const result = z.safeParse(schema, data)
  if (result.success) return result.data
  throw new AppError('VALIDATION_FAILED', toFieldErrors(result.error.issues))
}

/** URL 입력 최대 길이(문자 수). 브라우저·CDN 이 실제로 다루는 범위이고, 요청 본문·로그·DB 가 부풀지 않게 한다 */
export const HTTP_URL_MAX = 2048

/**
 * 형식은 맞지만 서버 정책(`checkUrlRules` — 내부망 주소 등)이 막은 URL 의 `details[].code`.
 * 어느 규칙에 걸렸는지는 응답에 담지 않는다(decisions/link-preview.md S10)
 */
export const URL_NOT_ALLOWED_CODE = 'not_allowed'

/**
 * 사용자가 넣는 웹 주소의 공통 규칙 — 앞뒤 공백 제거 → 길이 상한 → `http:`·`https:` URL.
 * 상품 링크(`productUrl`)·링크 미리보기 입력이 같이 쓴다. URL 규칙을 기능마다 따로 만들지 않는다(AUDIT M3 `isValidUrl` 5벌).
 * 출력은 공백만 정리한 **입력 문자열 그대로**다(정규화하지 않는다).
 * 여기서 보는 것은 형식뿐이다 — 내부망 주소 차단은 서버가 실제로 요청할 때 `shared/lib/safe-fetch` 가 한다.
 */
export const httpUrl = z
  .string()
  .check(z.trim(), z.maxLength(HTTP_URL_MAX), z.url({ protocol: /^https?$/ }))

/**
 * 문자열 길이 상한 — **코드 포인트** 기준(이모지 1자, decisions/wishlist.md W2). 링크 미리보기가 자르는 단위(P13)와 같다.
 * Zod `maxLength` 는 UTF-16 길이라 이모지를 2로 센다. 실패 code 는 `maxLength` 와 같은 `too_big` 이라 화면이 구분할 필요가 없다.
 */
export function maxCodePoints(max: number) {
  return z.check<string>((payload) => {
    const text = payload.value
    // 코드 포인트 수는 UTF-16 길이의 절반 이상·그 길이 이하 — 이 범위 밖이면 세지 않고 정해진다(긴 입력을 펼치지 않는다)
    if (text.length <= max) return
    if (text.length <= max * 2 && [...text].length <= max) return
    payload.issues.push({
      code: 'too_big',
      origin: 'string',
      maximum: max,
      inclusive: true,
      input: text,
    })
  })
}

/**
 * NUL 문자(U+0000)가 있으면 거부한다(code `custom`, decisions/wishlist.md W21). Postgres `text` 가 저장하지 못해
 * 검사하지 않으면 DB 에러(500)가 된다. DB 에 저장하는 텍스트 입력에 건다 — 링크는 `new URL()` 이 `%00` 으로 바꿔 필요 없다.
 */
export const noNullChar = z.refine<string>((text) => !text.includes('\u0000'))

/**
 * 저장하는 텍스트의 보이지 않는 문자를 지우고 NEL 은 줄바꿈으로 바꾼다(decisions/wishlist.md W26). 길이·필수 검사보다 **먼저** 건다.
 * NUL 이 있으면 손대지 않는다 — 지우면 `noNullChar` 가 거부하지 못한다(W21).
 */
export const stripInvisible = z.overwrite<string>((text) =>
  text.includes('\u0000') ? text : removeInvisible(text).replaceAll('\u0085', '\n'),
)

/**
 * 저장하는 링크 — `httpUrl` 검사 뒤 표준 형태(`new URL(x).href`, 퍼센트 인코딩·퓨니코드)로 바꾼다(decisions/wishlist.md W4).
 * 인코딩으로 길어질 수 있어 바꾼 뒤의 길이도 다시 본다. `httpUrl` 이 실패하면 변환은 실행되지 않는다.
 */
export const storedHttpUrl = z.pipe(
  httpUrl,
  z.pipe(
    z.transform((value: string) => new URL(value).href),
    z.string().check(z.maxLength(HTTP_URL_MAX)),
  ),
)

/**
 * UUID 모양인지 — 버전은 보지 않는다(Postgres `uuid` 가 받는 표준 표기). 경로 id 를 DB 에 넘기기 전에 거른다.
 * 모양이 아니면 없는 리소스와 같이 404 다(decisions/wishlist.md W19)
 */
export function isUuid(value: string): boolean {
  return z.safeParse(z.guid(), value).success
}
