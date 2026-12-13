import 'server-only'

import { randomUUIDv7 } from 'node:crypto'

import type { RateLimiter, RateLimitResult } from '@/shared/lib/rate-limit'

import { db } from './db'

// 요청 빈도 제한의 Postgres 구현 — FEATURES F12, decisions/link-preview.md R3.
// 한 문장으로 원자적으로 센다: 행이 없으면 만들고(1), 창이 지났으면 창을 새로 열고(1), 아니면 +1. 요청당 쿼리 1회, 경쟁 조건 없음.
// 시각은 전부 DB 의 now() — 서버리스 인스턴스 사이의 시계 차이가 창에 섞이지 않는다.
// 남은 초는 [1, 창 길이] 로 자른다 — windowStart 컬럼은 ms 로 반올림되고 now() 는 µs 라, 방금 연 창의 남은 시간이 창 길이를 0.5ms 까지 넘을 수 있다(올림하면 61).
// id 는 M5(UUID v7)에 맞춰 여기서 만든다(Prisma 의 @default(uuid(7)) 는 raw SQL 에 적용되지 않는다). 새 행을 만들 때만 쓰인다.

type Row = { count: number; retryAfterSeconds: number }

export const postgresRateLimiter: RateLimiter = {
  async consume(key, rule): Promise<RateLimitResult> {
    const rows = await db.$queryRaw<Row[]>`
      INSERT INTO "request_rate_limits" AS r ("id", "key", "windowStart", "count")
      VALUES (${randomUUIDv7()}::uuid, ${key}, now(), 1)
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE
          WHEN r."windowStart" + make_interval(secs => ${rule.windowSeconds}) <= now() THEN 1
          ELSE r."count" + 1
        END,
        "windowStart" = CASE
          WHEN r."windowStart" + make_interval(secs => ${rule.windowSeconds}) <= now() THEN now()
          ELSE r."windowStart"
        END
      RETURNING
        r."count" AS "count",
        LEAST(
          ${rule.windowSeconds}::int,
          GREATEST(
            1,
            CEIL(EXTRACT(EPOCH FROM (r."windowStart" + make_interval(secs => ${rule.windowSeconds}) - now())))
          )
        )::int AS "retryAfterSeconds"
    `
    const row = rows[0]
    // RETURNING 은 항상 한 행이다 — 없으면 예상 못한 실패로 올린다(응답 헬퍼가 500 으로 바꾸고 기록)
    if (row === undefined) throw new Error('rate limiter returned no row')
    return { allowed: row.count <= rule.max, retryAfterSeconds: row.retryAfterSeconds }
  },
}
