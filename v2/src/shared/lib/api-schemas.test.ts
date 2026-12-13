import { describe, expect, expectTypeOf, it } from 'vitest'
import * as z from 'zod/mini'

import { type ApiDataBody, type ApiErrorBody, type ApiListBody, ERROR_CODES } from './api-error'
import { apiErrorBodySchema, dataBodySchema, listBodySchema } from './api-schemas'

// decisions/api-spec.md D2 — 문서·계약 테스트용 스키마가 api-error.ts 의 타입·응답 헬퍼의 실제 모양과 같은지

describe('타입이 api-error.ts 와 같다', () => {
  it('에러 본문·봉투', () => {
    expectTypeOf<z.infer<typeof apiErrorBodySchema>>().toEqualTypeOf<ApiErrorBody>()
    type Data = ReturnType<typeof dataBodySchema<z.ZodMiniString>>
    type List = ReturnType<typeof listBodySchema<z.ZodMiniString>>
    expectTypeOf<z.infer<Data>>().toEqualTypeOf<ApiDataBody<string>>()
    expectTypeOf<z.infer<List>>().toEqualTypeOf<ApiListBody<string>>()
  })
})

describe('apiErrorBodySchema', () => {
  it.each(ERROR_CODES)('%s 를 받는다', (code) => {
    expect(apiErrorBodySchema.safeParse({ error: { code, message: 'x' } }).success).toBe(true)
  })

  it('details 는 { path, code } 배열이거나 없다', () => {
    const body = {
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: [{ path: 'url', code: 'not_allowed' }],
      },
    }
    expect(apiErrorBodySchema.safeParse(body).success).toBe(true)
    expect(
      apiErrorBodySchema.safeParse({
        error: { code: 'VALIDATION_FAILED', message: 'x', details: [{ path: 1 }] },
      }).success,
    ).toBe(false)
  })

  it.each([
    ['모르는 code', { error: { code: 'NETWORK', message: 'x' } }],
    ['message 없음', { error: { code: 'INTERNAL' } }],
    ['error 없음', { message: 'Too many requests' }],
  ])('%s → 거절', (_label, body) => {
    expect(apiErrorBodySchema.safeParse(body).success).toBe(false)
  })
})

describe('봉투', () => {
  it('목록은 nextCursor 가 null 또는 문자열', () => {
    const list = listBodySchema(z.string())
    expect(list.safeParse({ data: ['a'], nextCursor: null }).success).toBe(true)
    expect(list.safeParse({ data: [], nextCursor: 'c' }).success).toBe(true)
    expect(list.safeParse({ data: ['a'] }).success).toBe(false)
    expect(dataBodySchema(z.string()).safeParse({ data: 'a' }).success).toBe(true)
    expect(dataBodySchema(z.string()).safeParse({}).success).toBe(false)
  })
})
