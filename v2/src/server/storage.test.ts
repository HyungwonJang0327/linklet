import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 환경변수 → 저장소 연결. 모듈이 로드될 때 env 를 읽으므로 케이스마다 새로 불러온다.

const R2_ENV = {
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  R2_ACCESS_KEY_ID: 'test-access-key',
  R2_SECRET_ACCESS_KEY: 'test-only',
  R2_BUCKET: 'test-bucket',
  R2_PUBLIC_BASE_URL: 'https://images.example',
}

describe('server/storage (F20)', () => {
  beforeEach(() => {
    vi.resetModules()
    for (const key of [...Object.keys(R2_ENV), 'VERCEL_ENV']) vi.stubEnv(key, undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('R2 설정이 있으면 그 공개 주소로 연결하고, 한 번만 만든다', async () => {
    for (const [key, value] of Object.entries(R2_ENV)) vi.stubEnv(key, value)
    const { getStorage } = await import('./storage')

    expect(getStorage().publicUrl('a.png')).toBe('https://images.example/a.png')
    expect(getStorage()).toBe(getStorage())
  })

  it('R2 설정이 없으면 모듈은 불러와지고, 쓸 때 던진다', async () => {
    const { getStorage } = await import('./storage')
    expect(() => getStorage()).toThrow('R2 storage is not configured')
  })

  it('storageKeyOf — 설정이 없으면 모든 주소가 외부 주소다', async () => {
    const url = 'https://images.example/development/items/a.png'
    expect((await import('./storage')).storageKeyOf(url)).toBeNull()

    vi.resetModules()
    for (const [key, value] of Object.entries(R2_ENV)) vi.stubEnv(key, value)
    expect((await import('./storage')).storageKeyOf(url)).toBe('development/items/a.png')
  })

  it.each([
    ['production', 'production'],
    ['preview', 'preview'],
    [undefined, 'development'],
  ])('VERCEL_ENV %s → 폴더 %s — NODE_ENV 는 보지 않는다 (I7)', async (vercelEnv, folder) => {
    vi.stubEnv('VERCEL_ENV', vercelEnv)
    expect((await import('./storage')).STORAGE_ENVIRONMENT).toBe(folder)
  })
})
