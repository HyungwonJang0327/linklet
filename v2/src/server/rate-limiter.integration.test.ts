import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { canConnect } from '../../prisma/lib/tcp-probe.mts'

import type { db as Db } from './db'
import type { postgresRateLimiter as Limiter } from './rate-limiter'

// FEATURES F12 통합 — Postgres 구현이 실제 테스트 DB 에서 원자적으로 세는지(decisions/link-preview.md R3).
// 테스트 DB 가 떠 있지 않으면 skip.

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

const RULE = { max: 3, windowSeconds: 60 }
const KEY = 'test:user-1'

describe.skipIf(!reachable)('postgresRateLimiter — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let limiter: typeof Limiter
  let resetTestDatabase: (client: typeof Db) => Promise<void>

  beforeAll(async () => {
    ;({ db } = await import('./db'))
    ;({ postgresRateLimiter: limiter } = await import('./rate-limiter'))
    ;({ resetTestDatabase } = await import('./test-db'))
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  it('max 회까지 허용하고 그다음부터 거절한다 — 키마다 한 행', async () => {
    const allowed = []
    for (let i = 0; i < 5; i++) allowed.push((await limiter.consume(KEY, RULE)).allowed)
    expect(allowed).toEqual([true, true, true, false, false])

    const rows = await db.requestRateLimit.findMany()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ key: KEY, count: 5 })
    expect(rows[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/)
  })

  it('retryAfterSeconds 는 창이 끝날 때까지 남은 초 — 1 이상 창 길이 이하', async () => {
    const first = await limiter.consume(KEY, RULE)
    expect(first.retryAfterSeconds).toBeGreaterThanOrEqual(59)
    expect(first.retryAfterSeconds).toBeLessThanOrEqual(60)

    // 창이 40 초 전에 시작한 것처럼 옮긴다
    await db.requestRateLimit.updateMany({ data: { windowStart: new Date(Date.now() - 40_000) } })
    const later = await limiter.consume(KEY, RULE)
    expect(later.retryAfterSeconds).toBeGreaterThanOrEqual(19)
    expect(later.retryAfterSeconds).toBeLessThanOrEqual(21)
  })

  it('창이 지나면 같은 행에서 1 부터 다시 센다', async () => {
    for (let i = 0; i < 4; i++) await limiter.consume(KEY, RULE)
    const before = await db.requestRateLimit.findFirstOrThrow()
    await db.requestRateLimit.updateMany({ data: { windowStart: new Date(Date.now() - 61_000) } })

    expect((await limiter.consume(KEY, RULE)).allowed).toBe(true)
    const after = await db.requestRateLimit.findFirstOrThrow()
    expect(after.id).toBe(before.id)
    expect(after.count).toBe(1)
    expect(Date.now() - after.windowStart.getTime()).toBeLessThan(5_000)
  })

  it('키마다 따로 센다', async () => {
    for (let i = 0; i < 4; i++) await limiter.consume(KEY, RULE)
    expect((await limiter.consume('test:user-2', RULE)).allowed).toBe(true)
    expect(await db.requestRateLimit.count()).toBe(2)
  })

  it('동시에 들어온 요청도 빠짐없이 센다 — 허용은 정확히 max 회', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => limiter.consume(KEY, { max: 7, windowSeconds: 60 })),
    )
    expect(results.filter((result) => result.allowed)).toHaveLength(7)
    expect((await db.requestRateLimit.findFirstOrThrow()).count).toBe(20)
  })

  it('키에 든 따옴표·SQL 조각은 값으로만 쓰인다', async () => {
    const hostile = `x'); DROP TABLE "request_rate_limits"; --`
    expect((await limiter.consume(hostile, RULE)).allowed).toBe(true)
    expect((await db.requestRateLimit.findFirstOrThrow()).key).toBe(hostile)
  })
})
