import {
  type ApiDataBody,
  type ApiListBody,
  ERROR_CODE_TABLE,
  ERROR_CODES,
  type ErrorCode,
  type FieldError,
  isRetryable,
} from './api-error'

// 클라이언트 → 우리 API 요청 — decisions/fetch-client.md C1~C6
// 기능 훅(TanStack Query)은 이 함수로만 요청한다. 실패는 전부 ApiClientError 로 throw, 취소는 원래 에러 그대로.
// 브라우저·서버 어디서 import 해도 되게 순수 모듈로 둔다(server-only·'use client' 없음).

/** 서버 코드 표(E1) + 클라이언트 전용 2종(C2). 서버 코드 표에는 넣지 않는다 — AppError('NETWORK') 를 막는다 */
export type ClientErrorCode = ErrorCode | 'NETWORK' | 'UNKNOWN'

const CLIENT_ONLY_CODES = {
  NETWORK: { retryable: true, message: 'Network request failed' },
  UNKNOWN: { retryable: false, message: 'Unexpected response' },
} as const satisfies Record<
  Exclude<ClientErrorCode, ErrorCode>,
  { retryable: boolean; message: string }
>

/** 같은 출처의 우리 API 만 (C6). `/api/auth/*` 는 Better Auth SDK 가 부른다 */
export type ApiPath = `/api/${string}`

/** 본문은 쓰기 메서드에만 — GET 본문은 fetch 가 TypeError 로 거절해 NETWORK 로 오인된다 */
export type ApiRequestOptions =
  | { method?: 'GET' | 'DELETE'; body?: never; signal?: AbortSignal }
  | { method: 'POST' | 'PUT' | 'PATCH'; body?: unknown; signal?: AbortSignal }

/** 성공 응답 봉투 (C5). 204 는 null */
export type ApiSuccessBody = ApiDataBody<unknown> | ApiListBody<unknown> | null

type ApiClientErrorInit = {
  status: number | null
  details?: FieldError[]
  retryAfterSeconds?: number
  cause?: unknown
}

/** 우리 API 요청 실패 (C1). message 는 개발자용 고정 문구 — 화면에는 errorMessageKey(code) 로 사전 문구를 쓴다 */
export class ApiClientError extends Error {
  readonly code: ClientErrorCode
  /** HTTP 상태. 응답을 끝까지 받지 못했으면(NETWORK) null */
  readonly status: number | null
  readonly details: FieldError[] | undefined
  /** `Retry-After` 헤더를 1 이상의 정수 초로. 없거나 읽을 수 없으면 undefined */
  readonly retryAfterSeconds: number | undefined

  constructor(code: ClientErrorCode, init: ApiClientErrorInit) {
    super(messageOf(code), init.cause === undefined ? undefined : { cause: init.cause })
    this.name = 'ApiClientError'
    this.code = code
    this.status = init.status
    this.details = init.details
    this.retryAfterSeconds = init.retryAfterSeconds
  }
}

export function isApiClientError(value: unknown): value is ApiClientError {
  return value instanceof ApiClientError
}

/** 재시도 가능 여부 — 서버 코드는 E1 표, NETWORK ✓, UNKNOWN ✗ (C2) */
export function isRetryableClientError(code: ClientErrorCode): boolean {
  return isClientOnlyCode(code) ? CLIENT_ONLY_CODES[code].retryable : isRetryable(code)
}

/**
 * 우리 API 를 부르고 성공 봉투를 그대로 돌려준다 (C5). 타입 인자는 호출자가 아는 응답 봉투 — 런타임에는 `data` 키만 확인한다.
 * 실패: 응답 없음 → NETWORK (C3), 2xx 아님 → 본문 code 또는 상태로 (C4), 형식 어긋난 2xx → UNKNOWN (C5).
 */
export async function apiFetch<TBody extends ApiSuccessBody>(
  path: ApiPath,
  options: ApiRequestOptions = {},
): Promise<TBody> {
  if (!path.startsWith('/api/')) throw new TypeError('apiFetch: path must start with /api/')
  const init = buildInit(options)

  let response: Response
  try {
    response = await fetch(path, init)
  } catch (error) {
    throw toRequestError(error, options.signal)
  }

  if (response.ok && response.status === 204) return null as TBody

  let text: string
  try {
    text = await response.text()
  } catch (error) {
    throw toRequestError(error, options.signal)
  }
  const body = parseJson(text)

  if (!response.ok) throw toResponseError(response, body)
  if (!isRecord(body) || !('data' in body)) {
    throw new ApiClientError('UNKNOWN', { status: response.status })
  }
  return body as TBody
}

function buildInit(options: ApiRequestOptions): RequestInit {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const init: RequestInit = {
    method: options.method ?? 'GET',
    headers,
    credentials: 'same-origin',
  }
  if (options.signal !== undefined) init.signal = options.signal
  // 직렬화 실패(BigInt·순환 참조)는 개발자 실수 — fetch 밖에서 원래 에러로 던져 NETWORK 와 섞이지 않게 한다
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }
  return init
}

/** fetch·본문 읽기의 reject → 취소면 원래 에러, TypeError(응답 없음)면 NETWORK, 그 밖은 그대로 (C3) */
function toRequestError(error: unknown, signal: AbortSignal | undefined): unknown {
  if (signal?.aborted === true) return error
  if (error instanceof TypeError)
    return new ApiClientError('NETWORK', { status: null, cause: error })
  return error
}

/** 2xx 가 아닌 응답 (C4) — 우리 스키마의 아는 code 면 그대로, 아니면 429·5xx·그 밖 */
function toResponseError(response: Response, body: unknown): ApiClientError {
  const retryAfterSeconds = parseRetryAfter(response.headers.get('Retry-After'))
  const error = isRecord(body) && isRecord(body.error) ? body.error : undefined
  const code = typeof error?.code === 'string' && isErrorCode(error.code) ? error.code : undefined
  if (code !== undefined) {
    return new ApiClientError(code, {
      status: response.status,
      details: parseDetails(error?.details),
      retryAfterSeconds,
    })
  }
  return new ApiClientError(codeFromStatus(response.status), {
    status: response.status,
    retryAfterSeconds,
  })
}

function codeFromStatus(status: number): ClientErrorCode {
  if (status === 429) return 'RATE_LIMITED' // link-preview R6 — 본문과 상관없이
  if (status >= 500) return 'INTERNAL'
  return 'UNKNOWN'
}

/** `Retry-After = HTTP-date / delay-seconds` (RFC 9110 §10.2.3) → 1 이상의 정수 초 */
export function parseRetryAfter(
  value: string | null,
  now: number = Date.now(),
): number | undefined {
  if (value === null) return undefined
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed)
    return Number.isSafeInteger(seconds) ? Math.max(1, seconds) : undefined
  }
  // HTTP-date 는 요일·월 이름이 있다. 글자가 없는 값(`-5`·`1.5`)은 Date.parse 가 연도로 읽을 수 있어 거른다
  if (!/[A-Za-z]/.test(trimmed)) return undefined
  const at = Date.parse(trimmed)
  if (Number.isNaN(at)) return undefined
  return Math.max(1, Math.ceil((at - now) / 1000))
}

/** details 는 `{ path, code }` 문자열 쌍의 배열만 받는다 — 우리 스키마가 아닌 값은 버린다 */
function parseDetails(value: unknown): FieldError[] | undefined {
  if (!Array.isArray(value)) return undefined
  const details = value.filter(
    (item): item is FieldError =>
      isRecord(item) && typeof item.path === 'string' && typeof item.code === 'string',
  )
  return details.length === value.length
    ? details.map(({ path, code }) => ({ path, code }))
    : undefined
}

function parseJson(text: string): unknown {
  if (text === '') return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isErrorCode(value: string): value is ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(value)
}

function isClientOnlyCode(code: ClientErrorCode): code is keyof typeof CLIENT_ONLY_CODES {
  return Object.hasOwn(CLIENT_ONLY_CODES, code)
}

function messageOf(code: ClientErrorCode): string {
  return isClientOnlyCode(code) ? CLIENT_ONLY_CODES[code].message : ERROR_CODE_TABLE[code].message
}
