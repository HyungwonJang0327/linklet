import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'

import { loadEnvFiles } from '../prisma/lib/load-env-files.mts'
import { createR2Storage } from '../src/server/r2-storage.ts'

// `pnpm storage:check` — .env.local 의 R2 설정이 실제로 되는지 확인한다 (FEATURES F20).
// 앱과 같은 모듈로 작은 파일 하나를 올리고, 공개 주소로 읽고, 지운다. 자기가 만든 파일만 건드린다.
// 값(키·계정 ID·주소)은 출력하지 않는다. `--conditions=react-server` 는 `server-only` 를 Next 밖에서 불러오기 위한 것이다.

const KEYS = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
  'R2_PUBLIC_BASE_URL',
] as const

const PUBLIC_READ_TIMEOUT_MS = 10_000

/** 1×1 투명 PNG */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

function fail(message: string): never {
  console.error(`[storage:check] ${message}`)
  process.exit(1)
}

/** 에러 종류와 상태 코드만 — SDK 메시지에는 주소가 들어갈 수 있다 */
function describeError(error: unknown): string {
  const { name, code, $metadata } = error as {
    name?: string
    code?: string
    $metadata?: { httpStatusCode?: number }
  }
  return `${name ?? 'Error'} (${$metadata?.httpStatusCode ?? code ?? '응답 없음'})`
}

async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    const result = await run()
    console.log(`✓ ${label}`)
    return result
  } catch (error) {
    console.error(`✗ ${label} — ${describeError(error)}`)
    throw error
  }
}

loadEnvFiles(resolve(import.meta.dirname, '..'))
const value = (key: (typeof KEYS)[number]) => process.env[key]?.trim() ?? ''

const missing = KEYS.filter((key) => value(key) === '')
if (missing.length > 0) fail(`비어 있는 설정: ${missing.join(', ')} (v2/.env.local)`)
if (!/^[0-9a-f]{32}$/.test(value('R2_ACCOUNT_ID'))) {
  fail('R2_ACCOUNT_ID 는 https:// 와 .r2.cloudflarestorage.com 을 뺀 32자리 계정 ID 여야 합니다')
}
if (!/^https:\/\//.test(value('R2_PUBLIC_BASE_URL'))) {
  fail('R2_PUBLIC_BASE_URL 은 https:// 로 시작해야 합니다')
}

const storage = createR2Storage({
  accountId: value('R2_ACCOUNT_ID'),
  accessKeyId: value('R2_ACCESS_KEY_ID'),
  secretAccessKey: value('R2_SECRET_ACCESS_KEY'),
  bucket: value('R2_BUCKET'),
  publicBaseUrl: value('R2_PUBLIC_BASE_URL'),
})
const key = `check/${randomUUID()}.png`

let ok = true
try {
  await step('올리기', () => storage.put(key, PNG, 'image/png'))
  try {
    await step('공개 주소로 읽기', async () => {
      const response = await fetch(storage.publicUrl(key), {
        signal: AbortSignal.timeout(PUBLIC_READ_TIMEOUT_MS),
      })
      const body = Buffer.from(await response.arrayBuffer())
      if (response.ok && body.equals(PNG) && response.headers.get('content-type') === 'image/png') {
        return
      }
      throw Object.assign(new Error(), {
        name: 'UnexpectedResponse',
        $metadata: { httpStatusCode: response.status },
      })
    })
  } finally {
    await step('지우기', () => storage.remove(key))
  }
} catch {
  ok = false
}

if (!ok) fail('실패한 단계가 있습니다')
console.log('R2 연결이 정상입니다')
