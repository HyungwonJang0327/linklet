// 요청 빈도 제한의 인터페이스와 메모리 구현 — decisions/link-preview.md R4.
// 호출부(서비스)는 `RateLimiter` 에만 의존한다. 운영 구현은 server/rate-limiter(Postgres), 이 파일의 메모리 구현은 테스트용이다.
// 메모리 구현을 운영에 쓰지 않는다 — 서버리스 인스턴스는 메모리를 공유하지 않아 인스턴스마다 따로 센다.

/** 고정 창: `windowSeconds` 동안 `max` 회까지 */
export type RateLimitRule = { readonly max: number; readonly windowSeconds: number }

export type RateLimitResult = {
  readonly allowed: boolean
  /** 창이 끝날 때까지 남은 초(올림, 1 이상). 허용된 요청에도 채워진다 */
  readonly retryAfterSeconds: number
}

export type RateLimiter = {
  /** 한 번 센다. 허용 여부와 상관없이 횟수는 올라간다 */
  consume(key: string, rule: RateLimitRule): Promise<RateLimitResult>
}

/** 테스트용 — 시계를 주입한다. Postgres 구현과 같은 규칙(창이 지났으면 1 로 초기화, 아니면 +1) */
export function createMemoryRateLimiter(now: () => number = Date.now): RateLimiter {
  const windows = new Map<string, { startedAt: number; count: number }>()

  return {
    consume(key, rule) {
      const windowMs = rule.windowSeconds * 1000
      const current = now()
      const existing = windows.get(key)
      const entry =
        existing === undefined || current - existing.startedAt >= windowMs
          ? { startedAt: current, count: 1 }
          : { startedAt: existing.startedAt, count: existing.count + 1 }
      windows.set(key, entry)

      const remainingMs = entry.startedAt + windowMs - current
      return Promise.resolve({
        allowed: entry.count <= rule.max,
        retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
      })
    },
  }
}
