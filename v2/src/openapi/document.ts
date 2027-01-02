import {
  createDocument,
  type ZodOpenApiObject,
  type ZodOpenApiOperationObject,
  type ZodOpenApiResponsesObject,
} from 'zod-openapi'
import * as z from 'zod/mini'

import { IMAGE_EXTENSIONS, uploadedImageDtoSchema } from '@/features/image-upload'
import { linkPreviewDtoSchema, linkPreviewInputSchema } from '@/features/link-preview'
import {
  createItemInputSchema,
  createWishlistInputSchema,
  deleteItemsInputSchema,
  itemDtoSchema,
  reorderItemsInputSchema,
  updateItemInputSchema,
  updateWishlistInputSchema,
  wishlistDetailDtoSchema,
  wishlistSummaryDtoSchema,
} from '@/features/wishlist'
import { ERROR_CODE_TABLE, type ErrorCode, statusOf } from '@/shared/lib/api-error'
import { apiErrorBodySchema, dataBodySchema, listBodySchema } from '@/shared/lib/api-schemas'

import packageJson from '../../package.json'

// API 명세서(OpenAPI 3.1) 조립 — decisions/api-spec.md D1~D5.
// 결과는 v2/openapi.json 에 커밋되고 document.test.ts 가 같은지 확인한다(갱신: pnpm openapi).
// 앱 런타임은 이 모듈을 import 하지 않는다 — zod-openapi 는 테스트·생성에서만(dev 의존성). `/api/auth/*` 는 범위 밖(Better Auth 형식).
// 새 API: features/{x}/schema.ts(요청)·dto.ts(응답) → 아래 paths 에 항목 하나 → pnpm openapi

/** 세션 쿠키 이름 — Better Auth 기본. https 에서는 `__Secure-` 접두사가 붙는다 */
const SESSION_COOKIE = 'better-auth.session_token'

const json = <T extends z.ZodMiniType>(schema: T) => ({ 'application/json': { schema } })

/** 쓰기 요청 출처 검사의 403 설명 (error-handling E7) */
const CROSS_ORIGIN_WRITE =
  '다른 출처에서 온 쓰기 요청(`Sec-Fetch-Site` cross-site·same-site, 또는 `Origin` 이 요청 host 와 다름)'

/** 단일 리소스 성공 응답 */
function okResponse(description: string, data: z.ZodMiniType) {
  return { description, content: json(dataBodySchema(data)) }
}

/** 생성 성공 응답 — 201 + `Location`(api-response R10) */
function createdResponse(description: string, data: z.ZodMiniType) {
  return {
    ...okResponse(description, data),
    headers: z.object({
      Location: z.string().check(z.meta({ description: '만든 리소스의 API 경로' })),
    }),
  }
}

/** 목록 성공 응답 */
function okListResponse(description: string, item: z.ZodMiniType) {
  return { description, content: json(listBodySchema(item)) }
}

/**
 * 이 API 가 낼 수 있는 실패 코드들 → 상태별 응답. 설명은 코드 목록과 사용처. `INTERNAL`(예상 못한 실패)은 모든 API 에 붙는다.
 * 429 는 `Retry-After` 헤더를 함께 문서화한다(link-preview R2).
 * 쓰기 메서드(`{ write: true }`)는 `createHandler` 의 출처 검사 403 을 붙인다(error-handling E7) — 빠지면 document.test 가 실패한다.
 */
function errorResponses(
  codes: Partial<Record<ErrorCode, string>>,
  options: { write?: boolean } = {},
): ZodOpenApiResponsesObject {
  const all: Partial<Record<ErrorCode, string>> = { ...codes, INTERNAL: '예상 못한 실패' }
  if (options.write === true) {
    all.FORBIDDEN = [codes.FORBIDDEN, CROSS_ORIGIN_WRITE].filter(Boolean).join(' · ')
  }
  const byStatus = new Map<number, string[]>()
  for (const [code, when] of Object.entries(all)) {
    const status = statusOf(code as ErrorCode)
    byStatus.set(status, [...(byStatus.get(status) ?? []), `\`${code}\` — ${when}`])
  }
  const responses: ZodOpenApiResponsesObject = {}
  for (const [status, lines] of [...byStatus].sort(([a], [b]) => a - b)) {
    responses[`${status}` as `${4 | 5}${string}`] = {
      description: lines.join('\n\n'),
      content: json(apiErrorBodySchema),
      ...(status === ERROR_CODE_TABLE.RATE_LIMITED.status && {
        headers: z.object({
          // 우리 코드의 429 는 항상 보내지만 WAF 의 429 에는 없을 수 있다(link-preview R6)
          'Retry-After': z.optional(
            z
              .int()
              .check(
                z.minimum(1),
                z.meta({ description: '다시 시도할 수 있을 때까지 남은 초 (1 이상의 정수)' }),
              ),
          ),
        }),
      }),
    }
  }
  return responses
}

const loginRequired = {
  security: [{ sessionCookie: [] }],
} satisfies Partial<ZodOpenApiOperationObject>

/** 헬스 체크 응답 — 인프라 API 라 기능 폴더가 없어 여기에 둔다(FEATURES I01) */
const healthDtoSchema = z.object({ status: z.literal('ok') }).check(z.meta({ id: 'HealthDto' }))

/** 경로의 위시리스트 id */
const wishlistIdParams = {
  requestParams: {
    path: z.object({
      id: z
        .string()
        .check(z.meta({ description: '위시리스트 id(UUID). 형식이 틀려도 404 다(wishlist W19)' })),
    }),
  },
} satisfies Partial<ZodOpenApiOperationObject>

/** 위시리스트 하나를 다루는 API 의 공통 실패(authorization P5) */
const WISHLIST_ACCESS_ERRORS = {
  UNAUTHENTICATED: '로그인 필요',
  FORBIDDEN: '남의 공개 위시리스트',
  NOT_FOUND: '없는 위시리스트, 또는 남의 비공개 위시리스트(구분하지 않는다)',
} satisfies Partial<Record<ErrorCode, string>>

/** 경로의 아이템 id */
const itemIdParams = {
  requestParams: {
    path: z.object({
      id: z
        .string()
        .check(z.meta({ description: '아이템 id(UUID). 형식이 틀려도 404 다(wishlist W19)' })),
    }),
  },
} satisfies Partial<ZodOpenApiOperationObject>

/** 아이템 하나를 다루는 API 의 공통 실패 — 위시리스트 기준(authorization P5) */
const ITEM_ACCESS_ERRORS = {
  UNAUTHENTICATED: '로그인 필요',
  FORBIDDEN: '남의 공개 위시리스트의 아이템',
  NOT_FOUND: '없는 아이템, 또는 남의 비공개 위시리스트의 아이템(구분하지 않는다)',
} satisfies Partial<Record<ErrorCode, string>>

/** 위시리스트·아이템 쓰기 공통(wishlist W24) */
const WRITE_RATE_LIMIT_ERROR = {
  RATE_LIMITED: '쓰기 빈도 제한 초과 — 위시리스트·아이템 쓰기를 합쳐 사용자당 60초 120회',
} satisfies Partial<Record<ErrorCode, string>>

const paths: ZodOpenApiObject['paths'] = {
  '/api/health': {
    get: {
      operationId: 'getHealth',
      summary: '헬스 체크',
      description: 'DB 에 `SELECT 1` 이 성공하면 200. 외부 업타임 모니터용 — 캐시하지 않는다(I01).',
      tags: ['infra'],
      responses: {
        '200': okResponse('정상', healthDtoSchema),
        ...errorResponses({ UNAVAILABLE: 'DB 에 닿지 못함 (DB 메시지는 본문에 넣지 않는다)' }),
      },
    },
  },
  '/api/link-previews': {
    post: {
      operationId: 'createLinkPreview',
      summary: '링크 미리보기',
      description:
        '상품 링크의 제목·설명·이미지·사이트명·가격을 읽는다(F11·F18). 조회지만 URL 을 쿼리스트링에 남기지 않으려고 POST.\n\n' +
        '순서: 본문 검증 → 로그인 → 사용자별 빈도 제한(60 초 20 회) → 외부 요청. 못 찾은 값은 null 이고 실패가 아니다.',
      tags: ['link-preview'],
      ...loginRequired,
      requestBody: { required: true, content: json(linkPreviewInputSchema) },
      responses: {
        '200': okResponse('미리보기', linkPreviewDtoSchema),
        ...errorResponses(
          {
            VALIDATION_FAILED:
              '본문 형식 오류(`invalid_format` 등), 또는 내부망 등 차단된 주소(`details[].code: not_allowed` — 차단 이유는 알려주지 않는다)',
            UNAUTHENTICATED: '로그인 필요',
            RATE_LIMITED:
              '사용자별 빈도 제한 초과. WAF 가 막으면 본문이 이 형식이 아닐 수 있다(link-preview R6)',
            UPSTREAM_FAILED: '대상 사이트 4xx·5xx·시간 초과·HTML 아님·크기 초과',
          },
          { write: true },
        ),
      },
    },
  },
  '/api/uploads': {
    post: {
      operationId: 'uploadImage',
      summary: '이미지 업로드',
      description:
        '본문이 곧 파일이다(`multipart/form-data` 아님). JPEG·PNG·WebP, 최대 4MB(F20).\n\n' +
        '순서: 로그인 → 사용자별 빈도 제한(60 초 20 회) → 형식·크기 검사 → 사용자 합계(200MB) → 저장. ' +
        '촬영 위치 등 사진의 부가 정보는 서버가 지운다. 회전 정보도 지워지므로 화면이 canvas 로 방향을 적용해 다시 그려 보낸다.',
      tags: ['upload'],
      ...loginRequired,
      requestBody: {
        required: true,
        content: Object.fromEntries(Object.keys(IMAGE_EXTENSIONS).map((type) => [type, {}])),
      },
      responses: {
        '201': {
          ...okResponse('올린 이미지', uploadedImageDtoSchema),
          headers: z.object({
            Location: z.string().check(z.meta({ description: '올린 이미지의 공개 주소' })),
          }),
        },
        ...errorResponses(
          {
            VALIDATION_FAILED:
              '`details[].code` — `invalid_content_type`(받지 않는 `Content-Type`), `invalid_image`(내용이 그 형식이 아니거나 깨짐), `too_big`(4MB 초과), `unreadable_body`(끝까지 받지 못함)',
            UNAUTHENTICATED: '로그인 필요',
            LIMIT_REACHED: '올린 파일의 합계가 200MB 를 넘음',
            RATE_LIMITED: '사용자별 빈도 제한 초과',
            UPSTREAM_FAILED: '파일 저장소에 저장하지 못함',
          },
          { write: true },
        ),
      },
    },
  },
  '/api/wishlists': {
    get: {
      operationId: 'listMyWishlists',
      summary: '내 위시리스트 목록',
      description:
        '로그인한 사용자 본인의 위시리스트 전부를 최근 수정순으로(F13). 상한이 20개라 `nextCursor` 는 항상 null.',
      tags: ['wishlist'],
      ...loginRequired,
      responses: {
        '200': okListResponse('목록 — 없으면 빈 배열', wishlistSummaryDtoSchema),
        ...errorResponses({ UNAUTHENTICATED: '로그인 필요' }),
      },
    },
    post: {
      operationId: 'createWishlist',
      summary: '위시리스트 생성',
      description:
        '제목과 선택적인 첫 아이템 1개로 만든다(F14). 공개가 기본이고 설명·카테고리·공개 여부는 만든 뒤에 바꾼다.\n\n' +
        '첫 아이템은 같은 트랜잭션이라 실패하면 위시리스트도 만들어지지 않는다. 미리보기 값은 클라이언트가 보낸 것을 검사해 저장한다.',
      tags: ['wishlist'],
      ...loginRequired,
      requestBody: { required: true, content: json(createWishlistInputSchema) },
      responses: {
        '201': createdResponse('만든 위시리스트', wishlistDetailDtoSchema),
        ...errorResponses(
          {
            ...WRITE_RATE_LIMIT_ERROR,
            VALIDATION_FAILED:
              '본문 형식 오류, 또는 저장할 수 없는 첫 아이템 링크(`not_allowed` — 계정 정보가 붙은 `item.productUrl`, 내부망 등의 `item.imageUrl`)',
            UNAUTHENTICATED: '로그인 필요',
            LIMIT_REACHED: '위시리스트 20개 상한(F39)',
          },
          { write: true },
        ),
      },
    },
  },
  '/api/wishlists/{id}': {
    get: {
      operationId: 'getMyWishlist',
      summary: '내 위시리스트 상세',
      description:
        '위시리스트와 아이템 전부를 순서대로(F17). 소유자의 편집 화면용이라 관리자도 남의 것은 읽지 못한다. 공유 페이지는 이 API 를 쓰지 않는다.',
      tags: ['wishlist'],
      ...loginRequired,
      ...wishlistIdParams,
      responses: {
        '200': okResponse('위시리스트 상세', wishlistDetailDtoSchema),
        ...errorResponses(WISHLIST_ACCESS_ERRORS),
      },
    },
    patch: {
      operationId: 'updateMyWishlist',
      summary: '위시리스트 수정',
      description:
        '보낸 필드만 바꾼다(F15·F17). `description`·`category` 의 null 은 비우기. 소유자만 — 관리자도 남의 것은 고치지 못한다.',
      tags: ['wishlist'],
      ...loginRequired,
      ...wishlistIdParams,
      requestBody: { required: true, content: json(updateWishlistInputSchema) },
      responses: {
        '200': okResponse('바뀐 위시리스트 상세', wishlistDetailDtoSchema),
        ...errorResponses(
          {
            ...WRITE_RATE_LIMIT_ERROR,
            VALIDATION_FAILED: '본문 형식 오류, 또는 바꿀 필드가 하나도 없음(`path` 빈 문자열)',
            ...WISHLIST_ACCESS_ERRORS,
          },
          { write: true },
        ),
      },
    },
    delete: {
      operationId: 'removeWishlist',
      summary: '위시리스트 삭제',
      description: '아이템까지 지운다(F17). 소유자, 또는 제재하는 관리자(authorization P3).',
      tags: ['wishlist'],
      ...loginRequired,
      ...wishlistIdParams,
      responses: {
        '204': { description: '삭제됨 — 본문 없음' },
        ...errorResponses(
          { ...WRITE_RATE_LIMIT_ERROR, ...WISHLIST_ACCESS_ERRORS },
          { write: true },
        ),
      },
    },
  },
  '/api/wishlists/{id}/items': {
    post: {
      operationId: 'addItem',
      summary: '아이템 추가',
      description:
        '위시리스트 맨 앞에 아이템을 추가한다(F19). 소유자만. 미리보기 값은 클라이언트가 보낸 것을 검사해 저장하고, 서버가 상품 링크를 다시 가져오지 않는다.',
      tags: ['item'],
      ...loginRequired,
      ...wishlistIdParams,
      requestBody: { required: true, content: json(createItemInputSchema) },
      responses: {
        '201': createdResponse('추가한 아이템', itemDtoSchema),
        ...errorResponses(
          {
            ...WRITE_RATE_LIMIT_ERROR,
            VALIDATION_FAILED:
              '본문 형식 오류, 또는 저장할 수 없는 링크(`not_allowed` — 계정 정보가 붙은 `productUrl`, 내부망 등의 `imageUrl`)',
            ...WISHLIST_ACCESS_ERRORS,
            LIMIT_REACHED: '위시리스트당 아이템 100개 상한(F39)',
          },
          { write: true },
        ),
      },
    },
  },
  '/api/wishlists/{id}/items/order': {
    put: {
      operationId: 'changeItemOrder',
      summary: '아이템 순서 변경',
      description:
        '`itemIds` 의 순서가 새 순서가 된다(F22). **지금 아이템 전체**를 보낸다(wishlist W17). 소유자만.',
      tags: ['item'],
      ...loginRequired,
      ...wishlistIdParams,
      requestBody: { required: true, content: json(reorderItemsInputSchema) },
      responses: {
        '204': { description: '순서 변경됨 — 본문 없음' },
        ...errorResponses(
          {
            ...WRITE_RATE_LIMIT_ERROR,
            VALIDATION_FAILED: '`itemIds` 가 비었거나 100개 초과, 중복, UUID 아님',
            ...WISHLIST_ACCESS_ERRORS,
            CONFLICT:
              '지금 아이템 전체와 다름(다른 탭에서 추가·삭제된 경우 포함) — 순서를 바꾸지 않았다. 새로고침 안내',
          },
          { write: true },
        ),
      },
    },
  },
  '/api/wishlists/{id}/item-deletions': {
    post: {
      operationId: 'removeItems',
      summary: '아이템 일괄 삭제',
      description:
        '고른 아이템을 한 번에 지운다(F21). 소유자, 또는 제재하는 관리자. **전부 지우거나 하나도 지우지 않는다**(wishlist W16).',
      tags: ['item'],
      ...loginRequired,
      ...wishlistIdParams,
      requestBody: { required: true, content: json(deleteItemsInputSchema) },
      responses: {
        '204': { description: '모두 삭제됨 — 본문 없음' },
        ...errorResponses(
          {
            ...WRITE_RATE_LIMIT_ERROR,
            VALIDATION_FAILED: '`itemIds` 가 비었거나 100개 초과, 중복, UUID 아님',
            ...WISHLIST_ACCESS_ERRORS,
            CONFLICT:
              '이 위시리스트에 없는 id 가 섞임(먼저 지워진 것 포함) — 아무것도 지우지 않았고, 어떤 id 인지는 알려주지 않는다. 새로고침 안내',
          },
          { write: true },
        ),
      },
    },
  },
  '/api/items/{id}': {
    patch: {
      operationId: 'editItem',
      summary: '아이템 수정 · 받음 표시',
      description:
        '보낸 필드만 바꾼다(F21). null 은 비우기. 소유자만 — 관리자도 남의 것은 고치지 못한다.\n\n' +
        '`price: null` 이면 통화도 같이 비운다. 가격이 없는 아이템에 `currency` 만 보내면 400(wishlist W23).',
      tags: ['item'],
      ...loginRequired,
      ...itemIdParams,
      requestBody: { required: true, content: json(updateItemInputSchema) },
      responses: {
        '200': okResponse('바뀐 아이템', itemDtoSchema),
        ...errorResponses(
          {
            ...WRITE_RATE_LIMIT_ERROR,
            VALIDATION_FAILED:
              '본문 형식 오류, 바꿀 필드가 하나도 없음(`path` 빈 문자열), 가격 없이 통화만(`currency`), 또는 저장할 수 없는 링크(`not_allowed` — 계정 정보가 붙은 `productUrl`, 내부망 등의 `imageUrl`)',
            ...ITEM_ACCESS_ERRORS,
          },
          { write: true },
        ),
      },
    },
    delete: {
      operationId: 'removeItem',
      summary: '아이템 삭제',
      description: '아이템 하나를 지운다(F21). 소유자, 또는 제재하는 관리자(authorization P3).',
      tags: ['item'],
      ...loginRequired,
      ...itemIdParams,
      responses: {
        '204': { description: '삭제됨 — 본문 없음' },
        ...errorResponses({ ...WRITE_RATE_LIMIT_ERROR, ...ITEM_ACCESS_ERRORS }, { write: true }),
      },
    },
  },
}

/** 지금 코드의 API 명세서. 같은 입력이면 항상 같은 결과(정렬·순서 고정) — 스냅숏 비교가 흔들리지 않게 */
export function buildOpenApiDocument() {
  return createDocument({
    openapi: '3.1.0',
    info: {
      title: 'Linklet v2 API',
      version: packageJson.version,
      description:
        '응답은 `{ data }`·`{ data, nextCursor }`·`{ error }` 셋뿐이다(decisions/api-response.md). ' +
        '실패 code 는 화면에서 `errors.{CODE}` 문구로 바꾼다(error-handling E3). `/api/auth/*` 는 Better Auth 형식이라 여기 없다.',
    },
    components: {
      securitySchemes: {
        sessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: SESSION_COOKIE,
          description: `Better Auth 세션 쿠키. https 에서는 \`__Secure-${SESSION_COOKIE}\``,
        },
      },
    },
    paths,
  })
}
