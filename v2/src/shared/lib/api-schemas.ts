import * as z from 'zod/mini'

import { ERROR_CODES, type ErrorCode } from './api-error'

// 응답 봉투·에러 본문의 Zod 스키마 — API 명세서(OpenAPI)와 계약 테스트용 (decisions/api-spec.md D2).
// 타입의 출처는 api-error.ts 그대로다. 스키마가 그 타입과 같은지는 api-schemas.test.ts 의 타입 테스트가 맞춘다.
// 응답 헬퍼·fetch 클라이언트는 이 파일을 쓰지 않는다 — 런타임 검증에 쓰지 않는다.

/** 검증 실패 필드 (error-handling E1) */
export const fieldErrorSchema = z.object({
  path: z.string().check(z.meta({ description: '입력 필드 경로 — 예: `url`' })),
  code: z
    .string()
    .check(z.meta({ description: '실패 이유 코드 — 예: `invalid_format`·`not_allowed`' })),
})

/** 에러 응답 본문 (E1). `details` 는 검증 실패에만 있고 없으면 키가 없다 */
export const apiErrorBodySchema = z
  .object({
    error: z.object({
      code: z.enum(ERROR_CODES as readonly [ErrorCode, ...ErrorCode[]]),
      message: z.string().check(
        z.meta({
          description: '개발자용 고정 영어 문구 — 화면에 쓰지 않는다(code 로 사전 문구)',
        }),
      ),
      details: z.optional(z.array(fieldErrorSchema)),
    }),
  })
  .check(z.meta({ id: 'ApiError', description: '실패 응답 (error-handling E1)' }))

/** 단일 리소스 봉투 `{ data }` (api-response R3) */
export function dataBodySchema<T extends z.ZodMiniType>(data: T) {
  return z.object({ data })
}

/** 목록 봉투 `{ data, nextCursor }` (R1·R2) — 목록은 항상 배열, 다음 페이지가 없으면 `nextCursor: null` */
export function listBodySchema<T extends z.ZodMiniType>(item: T) {
  return z.object({ data: z.array(item), nextCursor: z.nullable(z.string()) })
}
