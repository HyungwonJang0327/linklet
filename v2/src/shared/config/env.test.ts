import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'

import { KNOWN_DUMMY_SECRETS } from './dummy-secrets'

// FEATURES F01 — 필수 키 누락 시 부팅(모듈 로드) 실패, 출력에 값 없음.
// 모듈이 로드 시 1회 파싱하므로 케이스마다 vi.resetModules() 후 동적 import 로 새로 로드한다.

const REQUIRED_KEYS = [
  'NEXT_PUBLIC_APP_URL',
  'DATABASE_URL',
  'DATABASE_URL_UNPOOLED',
  'BETTER_AUTH_SECRET',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
] as const
const OPTIONAL_KEYS = [
  'VERCEL_ENV',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
  'R2_PUBLIC_BASE_URL',
  'NEXT_PUBLIC_SENTRY_DSN',
  'SENTRY_AUTH_TOKEN',
  'NEXT_PUBLIC_GA_MEASUREMENT_ID',
  'LINKLET_E2E',
] as const

/** 테스트용 더미 — 실제 접속 정보가 아니다. 토큰을 섞어 출력 누출을 추적한다 */
function validValues(token: string) {
  return {
    NODE_ENV: 'test',
    NEXT_PUBLIC_APP_URL: `https://${token}.example`,
    DATABASE_URL: `postgresql://user:${token}@127.0.0.1:5433/db`,
    DATABASE_URL_UNPOOLED: `postgres://user:${token}@127.0.0.1:5433/db`,
    BETTER_AUTH_SECRET: `secret-${token}`,
    GOOGLE_CLIENT_ID: `${token}.apps.googleusercontent.example`,
    GOOGLE_CLIENT_SECRET: `gsecret-${token}`,
  }
}

/** 배포된 앱(production + 외부 호스트)에는 R2 설정이 필수다(F20) */
function r2Values(token: string) {
  return {
    R2_ACCOUNT_ID: token.replaceAll('-', ''),
    R2_ACCESS_KEY_ID: `r2-key-${token}`,
    R2_SECRET_ACCESS_KEY: `r2-secret-${token}`,
    R2_BUCKET: 'test-bucket',
    R2_PUBLIC_BASE_URL: 'https://images.example',
  }
}

function stubAll(values: Record<string, string | undefined>) {
  // 개발자 셸에 같은 이름의 변수가 있어도 테스트 결과가 달라지지 않게 전부 명시한다
  for (const key of ['NODE_ENV', ...REQUIRED_KEYS, ...OPTIONAL_KEYS]) {
    vi.stubEnv(key, values[key])
  }
}

async function loadEnv() {
  return import('./env')
}

function logLines(spy: MockInstance<typeof console.error>): string[] {
  return spy.mock.calls.map((call) => call.map(String).join(' '))
}

describe('서버 환경변수 스키마 (env.ts)', () => {
  let errorSpy: MockInstance<typeof console.error>

  beforeEach(() => {
    vi.resetModules()
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('정상 — 필수 키만 있으면 로드되고 optional 은 undefined, 객체는 frozen', async () => {
    const token = randomUUID()
    stubAll(validValues(token))

    const { env } = await loadEnv()

    expect(env.NODE_ENV).toBe('test')
    expect(env.NEXT_PUBLIC_APP_URL).toBe(`https://${token}.example`)
    expect(env.DATABASE_URL).toBe(`postgresql://user:${token}@127.0.0.1:5433/db`)
    for (const key of OPTIONAL_KEYS) expect(env[key]).toBeUndefined()
    expect(Object.isFrozen(env)).toBe(true)
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('optional 키가 빈 문자열(`KEY=`)이면 undefined 로, 값이 있으면 그대로', async () => {
    stubAll({
      ...validValues(randomUUID()),
      SENTRY_AUTH_TOKEN: '',
      NEXT_PUBLIC_GA_MEASUREMENT_ID: 'G-TEST',
      NEXT_PUBLIC_SENTRY_DSN: 'https://public@o0.ingest.sentry.example/1',
    })

    const { env } = await loadEnv()

    expect(env.SENTRY_AUTH_TOKEN).toBeUndefined()
    expect(env.NEXT_PUBLIC_GA_MEASUREMENT_ID).toBe('G-TEST')
    expect(env.NEXT_PUBLIC_SENTRY_DSN).toBe('https://public@o0.ingest.sentry.example/1')
  })

  it('LINKLET_E2E 는 선택 키 — 없으면 undefined, "1" 이면 "1", 다른 값은 부팅 실패 (F06 E2E 전용 가드)', async () => {
    stubAll(validValues(randomUUID()))
    expect((await loadEnv()).env.LINKLET_E2E).toBeUndefined()

    vi.resetModules()
    stubAll({ ...validValues(randomUUID()), LINKLET_E2E: '1' })
    expect((await loadEnv()).env.LINKLET_E2E).toBe('1')

    vi.resetModules()
    stubAll({ ...validValues(randomUUID()), LINKLET_E2E: 'true' })
    await expect(loadEnv()).rejects.toThrow('LINKLET_E2E')
  })

  it.each(REQUIRED_KEYS)('필수 키 %s 누락 → throw, 메시지에 키 이름', async (missing) => {
    stubAll({ ...validValues(randomUUID()), [missing]: undefined })

    await expect(loadEnv()).rejects.toThrow(`Invalid environment variables (server): ${missing}`)
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })

  it('필수 키가 빈 문자열이어도 누락으로 본다', async () => {
    stubAll({ ...validValues(randomUUID()), DATABASE_URL: '' })

    await expect(loadEnv()).rejects.toThrow('DATABASE_URL')
  })

  it('형식 오류 — URL 이 아니면 details 에 키·code 만 (값·Zod message 없음)', async () => {
    const bad = randomUUID()
    stubAll({
      ...validValues(randomUUID()),
      NEXT_PUBLIC_APP_URL: `not-a-url-${bad}`,
      DATABASE_URL: `mysql://${bad}@h/db`,
    })

    await expect(loadEnv()).rejects.toThrow(
      'Invalid environment variables (server): NEXT_PUBLIC_APP_URL, DATABASE_URL',
    )

    const [line] = logLines(errorSpy)
    const parsed = JSON.parse(line ?? '')
    expect(Object.keys(parsed).sort()).toEqual(['details', 'event', 'level'])
    expect(parsed).toMatchObject({ level: 'error', event: 'env.invalid.server' })
    expect(parsed.details).toEqual([
      { path: 'NEXT_PUBLIC_APP_URL', code: 'invalid_format' },
      { path: 'DATABASE_URL', code: 'invalid_format' },
    ])
    expect(line).not.toContain(bad)
  })

  it('공백만인 값은 미설정으로, 앞뒤 공백은 잘라 읽는다', async () => {
    const token = randomUUID()
    stubAll({ ...validValues(randomUUID()), BETTER_AUTH_SECRET: `  ${token}\t`, R2_BUCKET: '   ' })
    const { env } = await loadEnv()
    expect(env.BETTER_AUTH_SECRET).toBe(token)
    expect(env.R2_BUCKET).toBeUndefined()

    vi.resetModules()
    stubAll({ ...validValues(randomUUID()), DATABASE_URL: ' \n ' })
    await expect(loadEnv()).rejects.toThrow('DATABASE_URL')
  })

  it('BETTER_AUTH_SECRET 은 32자 미만이면 부팅 실패 — 키 이름만 (security-reviewer 2026-11-12)', async () => {
    stubAll({ ...validValues(randomUUID()), BETTER_AUTH_SECRET: 'short-secret-under-32' })

    await expect(loadEnv()).rejects.toThrow(
      'Invalid environment variables (server): BETTER_AUTH_SECRET',
    )
    expect(logLines(errorSpy).join('\n')).not.toContain('short-secret-under-32')
  })

  describe('운영이면 외부 URL 은 https (F08 — Better Auth Secure 쿠키)', () => {
    it('production + http 외부 호스트 NEXT_PUBLIC_APP_URL → 실패, 키 이름만', async () => {
      const token = randomUUID()
      stubAll({
        ...validValues(token),
        ...r2Values(token),
        NODE_ENV: 'production',
        NEXT_PUBLIC_APP_URL: `http://${token}.example`,
      })

      await expect(loadEnv()).rejects.toThrow(
        'Invalid environment variables (server): NEXT_PUBLIC_APP_URL',
      )
      expect(logLines(errorSpy).join('\n')).not.toContain(token)
    })

    it('production + http://localhost 는 통과 (로컬 운영 빌드 E2E·CI 빌드)', async () => {
      stubAll({
        ...validValues(randomUUID()),
        NODE_ENV: 'production',
        NEXT_PUBLIC_APP_URL: 'http://localhost:3002',
      })
      expect((await loadEnv()).env.NEXT_PUBLIC_APP_URL).toBe('http://localhost:3002')
    })

    it('production + https 는 통과, R2_PUBLIC_BASE_URL·NEXT_PUBLIC_SENTRY_DSN 이 http 면 실패', async () => {
      const deployed = { ...validValues(randomUUID()), ...r2Values(randomUUID()) }
      stubAll({ ...deployed, NODE_ENV: 'production' })
      expect((await loadEnv()).env.NODE_ENV).toBe('production')

      vi.resetModules()
      stubAll({
        ...deployed,
        NODE_ENV: 'production',
        R2_PUBLIC_BASE_URL: 'http://cdn.example',
      })
      await expect(loadEnv()).rejects.toThrow('R2_PUBLIC_BASE_URL')

      vi.resetModules()
      stubAll({
        ...deployed,
        NODE_ENV: 'production',
        NEXT_PUBLIC_SENTRY_DSN: 'http://public@sentry.example/1',
      })
      await expect(loadEnv()).rejects.toThrow('NEXT_PUBLIC_SENTRY_DSN')
    })

    it('production + 외부 호스트 + LINKLET_E2E=1 → 실패, 키 이름만 (security-reviewer 2026-11-28)', async () => {
      const token = randomUUID()
      stubAll({
        ...validValues(token),
        ...r2Values(token),
        NODE_ENV: 'production',
        LINKLET_E2E: '1',
      })

      await expect(loadEnv()).rejects.toThrow('Invalid environment variables (server): LINKLET_E2E')
      expect(logLines(errorSpy).join('\n')).not.toContain(token)
    })

    it('production + http://localhost + LINKLET_E2E=1 은 통과 (E2E 운영 빌드)', async () => {
      stubAll({
        ...validValues(randomUUID()),
        NODE_ENV: 'production',
        NEXT_PUBLIC_APP_URL: 'http://localhost:3002',
        LINKLET_E2E: '1',
      })
      expect((await loadEnv()).env.LINKLET_E2E).toBe('1')
    })

    it.each([...KNOWN_DUMMY_SECRETS])(
      'production + 외부 호스트 + 공개 더미 시크릿 → 실패, 키 이름만 (security-reviewer 2026-11-28)',
      async (dummy) => {
        const token = randomUUID()
        stubAll({
          ...validValues(token),
          ...r2Values(token),
          NODE_ENV: 'production',
          BETTER_AUTH_SECRET: dummy,
        })

        await expect(loadEnv()).rejects.toThrow(
          'Invalid environment variables (server): BETTER_AUTH_SECRET',
        )
        expect(logLines(errorSpy).join('\n')).not.toContain(dummy)
      },
    )

    it('production + http://localhost + 공개 더미 시크릿은 통과 (E2E 운영 빌드·CI 빌드)', async () => {
      stubAll({
        ...validValues(randomUUID()),
        NODE_ENV: 'production',
        NEXT_PUBLIC_APP_URL: 'http://localhost:3002',
        BETTER_AUTH_SECRET: [...KNOWN_DUMMY_SECRETS][0],
      })
      expect((await loadEnv()).env.NODE_ENV).toBe('production')
    })

    it('development 에서는 http 외부 호스트도 통과', async () => {
      const token = randomUUID()
      stubAll({
        ...validValues(token),
        NODE_ENV: 'development',
        NEXT_PUBLIC_APP_URL: `http://${token}.example`,
      })
      expect((await loadEnv()).env.NEXT_PUBLIC_APP_URL).toBe(`http://${token}.example`)
    })
  })

  describe('R2 설정은 전부 있거나 전부 없다 (F20)', () => {
    it.each(Object.keys(r2Values('')))('%s 하나만 빠지면 그 키 이름으로 실패', async (missing) => {
      const token = randomUUID()
      stubAll({ ...validValues(token), ...r2Values(token), [missing]: undefined })
      await expect(loadEnv()).rejects.toThrow(
        new Error(`Invalid environment variables (server): ${missing}`),
      )
    })

    it('배포된 앱에 R2 설정이 없으면 실패', async () => {
      stubAll({ ...validValues(randomUUID()), NODE_ENV: 'production' })
      await expect(loadEnv()).rejects.toThrow('R2_ACCOUNT_ID')
    })

    it('계정 ID 자리에 주소 전체를 넣으면 실패, 출력에 값 없음', async () => {
      const token = randomUUID()
      const accountId = token.replaceAll('-', '')
      stubAll({
        ...validValues(randomUUID()),
        ...r2Values(token),
        R2_ACCOUNT_ID: `https://${accountId}.r2.cloudflarestorage.com`,
      })
      await expect(loadEnv()).rejects.toThrow('R2_ACCOUNT_ID')
      expect(logLines(errorSpy).join('\n')).not.toContain(accountId)
    })
  })

  it('NODE_ENV 는 development·test·production 만', async () => {
    stubAll({ ...validValues(randomUUID()), NODE_ENV: 'prod' })

    await expect(loadEnv()).rejects.toThrow('NODE_ENV')
    expect(JSON.parse(logLines(errorSpy)[0] ?? '').details).toEqual([
      { path: 'NODE_ENV', code: 'invalid_value' },
    ])
  })

  it('실패 출력·에러 메시지 어디에도 값이 없다 (F01: 앞 10자 출력 재발 금지)', async () => {
    // 모든 키에 서로 다른 토큰을 넣고 — 유효한 것, 형식이 틀린 것, 비어 있는 것을 섞는다
    const tokens: Record<string, string> = {}
    const values: Record<string, string | undefined> = { NODE_ENV: 'test' }
    for (const key of [...REQUIRED_KEYS, ...OPTIONAL_KEYS]) {
      tokens[key] = randomUUID()
      values[key] = `value-${tokens[key]}` // URL 키는 전부 형식 오류, 나머지는 유효
    }
    values.DATABASE_URL_UNPOOLED = undefined
    stubAll(values)

    let thrown: unknown
    try {
      await loadEnv()
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(Error)
    const message = (thrown as Error).message
    const output = logLines(errorSpy).join('\n')
    expect(output).not.toBe('')
    for (const token of Object.values(tokens)) {
      expect(output).not.toContain(token)
      expect(message).not.toContain(token)
    }
    // 틀린 키는 메시지에 있다 (디버깅용) — 값은 없다
    expect(message).toContain('NEXT_PUBLIC_APP_URL')
    expect(message).toContain('DATABASE_URL_UNPOOLED')
  })

  it('.env.example 의 키 목록 == SERVER_ENV_KEYS − NODE_ENV·VERCEL_ENV (문서·코드 드리프트 방지)', async () => {
    stubAll(validValues(randomUUID()))
    const { SERVER_ENV_KEYS } = await loadEnv()

    const examplePath = fileURLToPath(new URL('../../../.env.example', import.meta.url))
    const exampleKeys = readFileSync(examplePath, 'utf8')
      .split('\n')
      .map((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1])
      .filter((key): key is string => key !== undefined)

    const schemaKeys = SERVER_ENV_KEYS.filter((key) => key !== 'NODE_ENV' && key !== 'VERCEL_ENV')
    expect([...exampleKeys].sort()).toEqual([...schemaKeys].sort())
  })
})
