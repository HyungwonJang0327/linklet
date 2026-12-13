import { describe, expect, it } from 'vitest'

import { createMemoryRateLimiter } from './rate-limit'

const RULE = { max: 3, windowSeconds: 60 }

function setup(start = 1_000_000) {
  let now = start
  return {
    limiter: createMemoryRateLimiter(() => now),
    advance: (ms: number) => {
      now += ms
    },
  }
}

describe('createMemoryRateLimiter', () => {
  it('창 안에서 max 회까지 허용하고 그다음부터 거절한다', async () => {
    const { limiter } = setup()
    const results = []
    for (let i = 0; i < 5; i++) results.push((await limiter.consume('k', RULE)).allowed)
    expect(results).toEqual([true, true, true, false, false])
  })

  it('retryAfterSeconds 는 창이 끝날 때까지 남은 초(올림)', async () => {
    const { limiter, advance } = setup()
    expect((await limiter.consume('k', RULE)).retryAfterSeconds).toBe(60)
    advance(20_500)
    expect((await limiter.consume('k', RULE)).retryAfterSeconds).toBe(40)
    advance(39_400)
    expect((await limiter.consume('k', RULE)).retryAfterSeconds).toBe(1)
  })

  it('창이 지나면 1 부터 다시 센다 — 창은 첫 요청 시각 기준 고정이다', async () => {
    const { limiter, advance } = setup()
    for (let i = 0; i < 4; i++) await limiter.consume('k', RULE)
    advance(59_999)
    expect((await limiter.consume('k', RULE)).allowed).toBe(false)
    advance(1)
    expect(await limiter.consume('k', RULE)).toEqual({ allowed: true, retryAfterSeconds: 60 })
  })

  it('키마다 따로 센다', async () => {
    const { limiter } = setup()
    for (let i = 0; i < 4; i++) await limiter.consume('a', RULE)
    expect((await limiter.consume('a', RULE)).allowed).toBe(false)
    expect((await limiter.consume('b', RULE)).allowed).toBe(true)
  })

  it('거절된 요청도 센다(창은 늘어나지 않는다)', async () => {
    const { limiter, advance } = setup()
    for (let i = 0; i < 3; i++) await limiter.consume('k', RULE)
    advance(30_000)
    expect(await limiter.consume('k', RULE)).toEqual({ allowed: false, retryAfterSeconds: 30 })
  })
})
