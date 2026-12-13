import * as z from 'zod/mini'

import { LINK_PREVIEW_TEXT_MAX } from './schema'

// 링크 미리보기 응답 DTO — 타입은 이 스키마에서 만든다(decisions/api-spec.md D2). 문서(OpenAPI)와 계약 테스트가 같은 스키마를 쓴다.
// 서비스는 타입만 쓰고 응답을 이 스키마로 다시 검증하지 않는다. server-only 를 붙이지 않는다 — 화면 코드도 타입을 import 한다.
// 텍스트 길이 상한은 코드 포인트 기준이라(P13) UTF-16 길이를 재는 maxLength 로 걸지 않고 설명에만 적는다.

/**
 * `POST /api/link-previews` 응답의 `data`. 못 찾은 값은 키를 생략하지 않고 `null` 이다(api-response R6).
 * 제목·설명·이미지·가격을 하나도 못 찾아도 실패가 아니다 — `url`·`siteName` 만 채워진 채 200 으로 간다(link-preview P8).
 */
export const linkPreviewDtoSchema = z
  .object({
    url: z.string().check(z.meta({ description: '리다이렉트를 따라간 뒤의 최종 주소' })),
    title: z.nullable(
      z
        .string()
        .check(z.meta({ description: `최대 ${LINK_PREVIEW_TEXT_MAX.title} 자(코드 포인트)` })),
    ),
    description: z.nullable(
      z
        .string()
        .check(
          z.meta({ description: `최대 ${LINK_PREVIEW_TEXT_MAX.description} 자(코드 포인트)` }),
        ),
    ),
    imageUrl: z.nullable(z.string().check(z.meta({ description: '절대 http(s) URL' }))),
    siteName: z.nullable(
      z
        .string()
        .check(z.meta({ description: `최대 ${LINK_PREVIEW_TEXT_MAX.siteName} 자(코드 포인트)` })),
    ),
    price: z.nullable(
      z.string().check(
        z.regex(/^\d+(?:\.\d{1,2})?$/),
        z.meta({
          description:
            '천 단위 구분자가 없는 10진 문자열 — `"59000"`·`"1299.50"`. 숫자 타입이 아니다(Decimal 정밀도)',
          examples: ['59000', '1299.50'],
        }),
      ),
    ),
    currency: z.nullable(
      z.string().check(
        z.regex(/^[A-Z]{3}$/),
        z.meta({
          description:
            'ISO 4217 — `"KRW"`. 가격이 있어도 통화를 못 정하면 null, 가격이 null 이면 항상 null',
        }),
      ),
    ),
  })
  .check(z.meta({ id: 'LinkPreviewDto' }))

export type LinkPreviewDto = z.infer<typeof linkPreviewDtoSchema>
