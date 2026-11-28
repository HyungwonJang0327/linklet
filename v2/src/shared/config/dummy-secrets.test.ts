import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { KNOWN_DUMMY_SECRETS } from './dummy-secrets'

// 더미 시크릿 목록과 그 값을 쓰는 곳(CI yml)의 드리프트 방지 — yml 은 import 를 못 하므로 파일을 읽어 대조한다.
// 목록에 없는 더미가 생기면 env.ts 의 배포 운영 거부(security-reviewer 2026-11-28 Low 4)가 그 값을 놓친다

describe('공개 더미 시크릿 목록 (dummy-secrets.ts)', () => {
  it('모두 env 스키마 길이(32자)를 넘고 서로 다르다', () => {
    const values = [...KNOWN_DUMMY_SECRETS]
    expect(values.length).toBeGreaterThanOrEqual(3)
    for (const value of values) expect(value.length).toBeGreaterThanOrEqual(32)
    expect(new Set(values).size).toBe(values.length)
  })

  it('.github/workflows/v2-ci.yml 의 BETTER_AUTH_SECRET 값은 전부 목록에 있다', () => {
    const yml = readFileSync(
      fileURLToPath(new URL('../../../../.github/workflows/v2-ci.yml', import.meta.url)),
      'utf8',
    )
    const found = [...yml.matchAll(/^\s*BETTER_AUTH_SECRET:\s*(\S+)\s*$/gm)].map((m) => m[1])
    expect(found.length).toBeGreaterThanOrEqual(1)
    for (const value of found) expect(KNOWN_DUMMY_SECRETS.has(value ?? '')).toBe(true)
  })
})
